import { describe, expect, it } from 'vitest';

import {
  ElectronicSignaturePasswordInvalidError,
  ElectronicSignatureUnavailableError,
  PractitionerCertificateChainInvalidError,
  PractitionerCertificateInvalidError,
  PractitionerCertificateRevokedError,
} from '../domain/practitioner-signing.errors';
import { ClinicaAiPdfSigning, splitPem } from './clinica-ai.pdf-signing';

const SECRET = 'x'.repeat(32);
const DAY = 24 * 60 * 60 * 1000;
const PEM = (n: string) => `-----BEGIN CERTIFICATE-----\n${n}\n-----END CERTIFICATE-----\n`; // prettier-ignore

function adapter(
  respond: (url: string, init: RequestInit) => Response | Promise<Response>,
  secret: string | undefined = SECRET,
) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(url, init);
  }) as unknown as typeof fetch;
  return {
    calls,
    signing: new ClinicaAiPdfSigning({ baseUrl: 'http://127.0.0.1:8114', secret, timeoutMs: 1000, fetcher }), // prettier-ignore
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); // prettier-ignore

const request = {
  pdf: Buffer.from('%PDF'),
  pkcs12: Buffer.from('p12'),
  password: 'clave',
  chainPem: PEM('A') + PEM('B'),
  box: { page: 0, x1: 1, y1: 2, x2: 3, y2: 4 },
  name: 'PROFESIONAL',
  qr: 'FIRMADO POR: PROFESIONAL',
};

// clinica-ai's side of this contract: its CAI-073 and CAI-074.
describe('DOC-135 DOC-138 DOC-140 el cliente de clinica-ai', () => {
  it('DOC-135 inspect lleva el .p12 en base64 con el secreto y traduce la respuesta', async () => {
    const { signing, calls } = adapter(() =>
      json(200, {
        holder_name: 'PROFESIONAL',
        subject: 'CN=PROFESIONAL',
        issuer: 'CN=AC',
        serial_number: '01',
        not_before: new Date(Date.now() - DAY).toISOString(),
        not_after: new Date(Date.now() + 365 * DAY).toISOString(),
        chain_complete: true,
        chain_pem: [PEM('A')],
      }),
    );

    const found = await signing.inspect(Buffer.from('p12'), 'clave', [Buffer.from('c')]); // prettier-ignore

    expect(found.holderName).toBe('PROFESIONAL');
    expect(found.notAfter).toBeInstanceOf(Date);
    const [call] = calls;
    expect(call!.url).toBe('http://127.0.0.1:8114/v1/signing/inspect');
    expect((call!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`); // prettier-ignore
    expect(JSON.parse(call!.init.body as string)).toMatchObject({
      pkcs12: Buffer.from('p12').toString('base64'),
      chain: [Buffer.from('c').toString('base64')],
    });
  });

  it('DOC-135 un .p12 que no abre se rechaza como certificado inválido', async () => {
    const { signing } = adapter(() => json(422, { code: 'PKCS12_INVALID' }));
    await expect(
      signing.inspect(Buffer.from('p12'), 'mala', []),
    ).rejects.toBeInstanceOf(PractitionerCertificateInvalidError);
  });

  it('DOC-135 una cadena ilegible y un certificado revocado tienen su propio error; un sujeto que no cabe, no se guarda', async () => {
    await expect(
      adapter(() => json(422, { code: 'CERTIFICATE_INVALID' })).signing.inspect(Buffer.from('p12'), 'clave', [Buffer.from('c')]), // prettier-ignore
    ).rejects.toBeInstanceOf(PractitionerCertificateChainInvalidError);
    await expect(
      adapter(() => json(422, { code: 'CERTIFICATE_REVOKED' })).signing.inspect(Buffer.from('p12'), 'clave', []), // prettier-ignore
    ).rejects.toBeInstanceOf(PractitionerCertificateRevokedError);
    await expect(
      adapter(() =>
        json(200, {
          holder_name: 'PROFESIONAL',
          subject: 'CN='.padEnd(501, 'X'),
          issuer: 'CN=AC',
          serial_number: '01',
          not_before: new Date(Date.now() - DAY).toISOString(),
          not_after: new Date(Date.now() + 365 * DAY).toISOString(),
          chain_complete: true,
          chain_pem: [],
        }),
      ).signing.inspect(Buffer.from('p12'), 'clave', []),
    ).rejects.toBeInstanceOf(ElectronicSignatureUnavailableError);
  });

  it('DOC-138 sign manda cada certificado de la cadena por separado y devuelve los bytes firmados', async () => {
    const { signing, calls } = adapter(() =>
      json(200, {
        pdf: Buffer.from('signed').toString('base64'),
        level: 'PAdES-B-T',
        timestamp: new Date().toISOString(),
        tsa: 'http://timestamp.digicert.com',
      }),
    );

    const signed = await signing.sign(request);

    expect(signed.content.toString()).toBe('signed');
    expect(signed.level).toBe('PAdES-B-T');
    const body = JSON.parse(calls[0]!.init.body as string) as {
      chain: string[];
    };
    expect(body.chain.map((c) => Buffer.from(c, 'base64').toString())).toEqual([PEM('A').trim(), PEM('B').trim()]); // prettier-ignore
  });

  it('DOC-140 la clave errada al firmar es su propio error; lo demás, «no disponible»', async () => {
    await expect(
      adapter(() => json(422, { code: 'PKCS12_INVALID' })).signing.sign(
        request,
      ),
    ).rejects.toBeInstanceOf(ElectronicSignaturePasswordInvalidError);
    await expect(
      adapter(() => json(422, { code: 'CERTIFICATE_REVOKED' })).signing.sign(request), // prettier-ignore
    ).rejects.toBeInstanceOf(PractitionerCertificateRevokedError);

    for (const respond of [
      () => json(503, { code: 'TSA_UNAVAILABLE' }),
      () => json(500, { code: 'SIGNATURE_NOT_VALID' }),
      () => json(422, { code: 'CERTIFICATE_INVALID' }),
      () => json(200, { pdf: 'no' }),
      () => Promise.reject(new TypeError('fetch failed')),
    ]) {
      await expect(
        adapter(respond).signing.sign(request),
      ).rejects.toBeInstanceOf(ElectronicSignatureUnavailableError);
    }
  });

  it('DOC-140 sin secreto no se pregunta nada a clinica-ai', async () => {
    const { signing, calls } = adapter(() => json(200, {}), '');
    await expect(signing.sign(request)).rejects.toBeInstanceOf(
      ElectronicSignatureUnavailableError,
    );
    expect(calls).toHaveLength(0);
  });

  it('DOC-136 el error no lleva la clave ni el .p12', async () => {
    const { signing } = adapter(() => json(503, { code: 'TSA_UNAVAILABLE' }));
    const error = await signing.sign(request).catch((e: unknown) => e);
    expect(JSON.stringify(error) + String(error)).not.toContain('clave');
  });

  it('splitPem parte la cadena guardada y una vacía no manda nada', () => {
    expect(splitPem(PEM('A') + PEM('B'))).toHaveLength(2);
    expect(splitPem('')).toEqual([]);
  });
});
