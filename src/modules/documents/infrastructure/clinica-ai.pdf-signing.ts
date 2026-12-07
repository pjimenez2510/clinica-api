import { z } from 'zod';

import {
  ElectronicSignaturePasswordInvalidError,
  ElectronicSignatureUnavailableError,
  PractitionerCertificateInvalidError,
} from '../domain/practitioner-signing.errors';
import type {
  InspectedCertificate,
  PdfSigningService,
  SignedPdf,
  SigningRequest,
} from '../domain/practitioner-signing';

const inspectedSchema = z.object({
  holder_name: z.string().min(1),
  subject: z.string(),
  issuer: z.string(),
  serial_number: z.string(),
  not_before: z.coerce.date(),
  not_after: z.coerce.date(),
  chain_complete: z.boolean(),
  chain_pem: z.array(z.string()),
});

const signedSchema = z.object({
  pdf: z.base64(),
  level: z.enum(['PAdES-B-T', 'PAdES-B-LT']),
  timestamp: z.coerce.date(),
  tsa: z.string().min(1),
});

const refusalSchema = z.object({ code: z.string() });

/** Signing waits on a TSA over the internet, and B-LT on CRLs/OCSP too. */
const MIN_SIGNING_TIMEOUT_MS = 30_000;

/**
 * DOC-135 to DOC-140 over CAI-073/CAI-074 (ADR-019). `clinica-ai` opens the
 * .p12 and signs with pyHanko; this adapter carries the bytes in base64 with
 * the shared secret and translates its refusals:
 *
 * - `PKCS12_INVALID`/`CERTIFICATE_INVALID` on inspect → the upload is refused
 *   (`PractitionerCertificateInvalidError`);
 * - `PKCS12_INVALID` on sign → the password typed now is wrong
 *   (`ElectronicSignaturePasswordInvalidError`, counted by DOC-143);
 * - anything else, an error status, a timeout, no secret → unavailable
 *   (`ElectronicSignatureUnavailableError`): the document is still emitted
 *   unsigned if the practitioner wants (D-046).
 *
 * ⚠️ NOTHING OF THE REQUEST IS LOGGED OR PUT IN AN ERROR: it carries the
 * password and the .p12 (DOC-136).
 */
export class ClinicaAiPdfSigning implements PdfSigningService {
  /** ECMAScript-private: an `inspect` of the adapter does not print it. */
  readonly #secret: string | undefined;
  private readonly fetcher: typeof fetch;

  constructor(
    private readonly options: {
      baseUrl: string;
      secret: string | undefined;
      timeoutMs: number;
      fetcher?: typeof fetch;
    },
  ) {
    this.#secret = options.secret;
    this.fetcher = options.fetcher ?? fetch;
  }

  async inspect(
    pkcs12: Buffer,
    password: string,
    chain: readonly Buffer[],
  ): Promise<InspectedCertificate> {
    const response = await this.post('v1/signing/inspect', {
      pkcs12: pkcs12.toString('base64'),
      password,
      chain: chain.map((file) => file.toString('base64')),
    });
    if (response.status === 422)
      throw new PractitionerCertificateInvalidError();
    const body = inspectedSchema.safeParse(await this.json(response));
    if (!response.ok || !body.success) {
      throw new ElectronicSignatureUnavailableError();
    }
    const found = body.data;
    return {
      holderName: found.holder_name,
      subject: found.subject,
      issuer: found.issuer,
      serialNumber: found.serial_number,
      notBefore: found.not_before,
      notAfter: found.not_after,
      chainComplete: found.chain_complete,
      chainPem: found.chain_pem,
    };
  }

  async sign(request: SigningRequest): Promise<SignedPdf> {
    const response = await this.post('v1/signing/pades', {
      pdf: request.pdf.toString('base64'),
      pkcs12: request.pkcs12.toString('base64'),
      password: request.password,
      chain: splitPem(request.chainPem).map((pem) =>
        Buffer.from(pem).toString('base64'),
      ),
      box: request.box,
      name: request.name,
      qr: request.qr,
    });
    const body = await this.json(response);
    if (response.status === 422) {
      const refusal = refusalSchema.safeParse(body);
      if (refusal.success && refusal.data.code === 'PKCS12_INVALID') {
        throw new ElectronicSignaturePasswordInvalidError();
      }
      throw new ElectronicSignatureUnavailableError();
    }
    const signed = signedSchema.safeParse(body);
    if (!response.ok || !signed.success) {
      throw new ElectronicSignatureUnavailableError();
    }
    return {
      content: Buffer.from(signed.data.pdf, 'base64'),
      level: signed.data.level,
      timestamp: signed.data.timestamp,
      tsa: signed.data.tsa,
    };
  }

  private async post(path: string, body: unknown): Promise<Response> {
    if (!this.#secret) throw new ElectronicSignatureUnavailableError();
    try {
      return await this.fetcher(this.url(path), {
        method: 'POST',
        redirect: 'manual',
        headers: {
          authorization: `Bearer ${this.#secret}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(
          Math.max(this.options.timeoutMs, MIN_SIGNING_TIMEOUT_MS),
        ),
      });
    } catch {
      throw new ElectronicSignatureUnavailableError();
    }
  }

  private async json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  private url(path: string): string {
    const base = this.options.baseUrl.endsWith('/')
      ? this.options.baseUrl
      : `${this.options.baseUrl}/`;
    return new URL(path, base).toString();
  }
}

/** One certificate per element: `clinica-ai` caps each at 16 KiB. */
export function splitPem(chainPem: string): string[] {
  return chainPem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? []; // prettier-ignore
}
