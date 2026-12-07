import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import type { DocumentSubject } from '../domain/document-source';
import type { SignatureBox } from '../domain/document-rendering.port';
import {
  ElectronicSignatureLockedError,
  ElectronicSignatureNotAvailableError,
  ElectronicSignaturePasswordInvalidError,
  PractitionerCertificateExpiredError,
  PractitionerCertificateNotFoundError,
  PractitionerCertificateTooLargeError,
} from '../domain/practitioner-signing.errors';
import {
  CERTIFICATE_VAULT,
  PDF_SIGNING_SERVICE,
  PRACTITIONER_CERTIFICATE_REPOSITORY,
  SIGNATURE_LOCKOUT,
  isWithinValidity,
  signatureQrText,
  type CertificateVault,
  type PdfSigningService,
  type PractitionerCertificateRepository,
  type PractitionerCertificateSummary,
  type SignatureLockout,
  type SignedPdf,
  type StoredPractitionerCertificate,
} from '../domain/practitioner-signing';

/** DOC-135. A .p12 from an accredited entity is 4 to 8 KiB. */
export const MAX_PKCS12_BYTES = 64 * 1024;
/** DOC-135. A chain certificate is about 2 KiB; ten of them is already a long chain. */
export const MAX_CHAIN_FILE_BYTES = 16 * 1024;
export const MAX_CHAIN_FILES = 10;

const RESOURCE_TYPE = 'practitioner_signing_certificate';

/** Who is acting, for the trail. */
export interface Actor {
  userId: string;
  ip?: string;
  userAgent?: string;
}

/** DOC-138. Granted before painting: the certificate the document will be signed with. */
export interface SigningGrant {
  certificate: StoredPractitionerCertificate;
}

/**
 * The practitioner's certificate and the signature made with it (DOC-135 to
 * DOC-143, ADR-019).
 *
 * ⚠️ THE PASSWORD PASSES THROUGH AND IS NEVER KEPT (DOC-136). It is not in a
 * field, not in the trail, not in an error, not in a log line: it goes to
 * `clinica-ai` inside the request that needs it, and the request ends.
 *
 * A SERVICE OF ITS OWN, apart from `DocumentService`: the certificate is
 * uploaded and retired for reasons that have nothing to do with composing a
 * document, and shares none of its dependencies (ADR-008 §2).
 */
@Injectable()
export class PractitionerSigningService {
  constructor(
    @Inject(PRACTITIONER_CERTIFICATE_REPOSITORY)
    private readonly certificates: PractitionerCertificateRepository,
    @Inject(CERTIFICATE_VAULT) private readonly vault: CertificateVault,
    @Inject(PDF_SIGNING_SERVICE) private readonly signing: PdfSigningService,
    @Inject(SIGNATURE_LOCKOUT) private readonly lockout: SignatureLockout,
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
  ) {}

  /** DOC-135. */
  async upload(
    pkcs12: Buffer,
    password: string,
    chain: readonly Buffer[],
    actor: Actor,
  ): Promise<PractitionerCertificateSummary> {
    // Before a single byte is parsed.
    if (
      pkcs12.length > MAX_PKCS12_BYTES ||
      chain.length > MAX_CHAIN_FILES ||
      chain.some((file) => file.length > MAX_CHAIN_FILE_BYTES)
    ) {
      throw new PractitionerCertificateTooLargeError();
    }

    const inspected = await this.signing.inspect(pkcs12, password, chain);
    const now = new Date();
    if (!isWithinValidity(inspected, now)) {
      throw new PractitionerCertificateExpiredError();
    }

    const { sealed, salt } = await this.vault.seal(pkcs12);
    const summary = await this.certificates.replaceActive(
      {
        userId: actor.userId,
        holderName: inspected.holderName,
        subject: inspected.subject,
        issuer: inspected.issuer,
        serialNumber: inspected.serialNumber,
        notBefore: inspected.notBefore,
        notAfter: inspected.notAfter,
        chainComplete: inspected.chainComplete,
        chainPem: inspected.chainPem.join(''),
        encryptedPkcs12: sealed,
        kdfSalt: salt,
      },
      now,
    );
    await this.record(actor, summary.id, 'CREATE');
    return summaryOf(summary);
  }

  /** DOC-137. */
  async mine(userId: string): Promise<PractitionerCertificateSummary> {
    const active = await this.certificates.findActive(userId);
    if (active === null) throw new PractitionerCertificateNotFoundError();
    return summaryOf(active);
  }

  /** DOC-137. The row stays: signed PDFs point at it. */
  async retire(actor: Actor): Promise<void> {
    const active = await this.certificates.findActive(actor.userId);
    if (active === null) throw new PractitionerCertificateNotFoundError();
    await this.certificates.retireActive(actor.userId, new Date());
    await this.record(actor, active.id, 'UPDATE');
  }

  /**
   * DOC-139, DOC-143. Whether THIS user may sign THIS document now — asked
   * before anything is painted, so a refusal costs nothing and files nothing.
   */
  async grant(subject: DocumentSubject, userId: string): Promise<SigningGrant> {
    if (
      subject.kind !== 'MEDICAL_CERTIFICATE' ||
      subject.data.issuedByUserId !== userId ||
      subject.data.form.revocation !== null
    ) {
      throw new ElectronicSignatureNotAvailableError();
    }
    const now = new Date();
    if (this.lockout.isLocked(userId, now)) {
      throw new ElectronicSignatureLockedError();
    }
    const certificate = await this.certificates.findActive(userId);
    if (certificate === null || !isWithinValidity(certificate, now)) {
      throw new ElectronicSignatureNotAvailableError();
    }
    return { certificate };
  }

  /**
   * DOC-138, DOC-140. Signs the composed PDF. Throws, and nothing is filed,
   * when the password does not open the .p12 or the signature cannot be made.
   */
  async sign(
    grant: SigningGrant,
    pdf: Buffer,
    box: SignatureBox,
    password: string,
    verificationUrl: string | null,
    userId: string,
  ): Promise<SignedPdf> {
    const { certificate } = grant;
    const pkcs12 = await this.vault.open(
      certificate.encryptedPkcs12,
      certificate.kdfSalt,
    );
    try {
      const signed = await this.signing.sign({
        pdf,
        pkcs12,
        password,
        chainPem: certificate.chainPem,
        box,
        name: certificate.holderName,
        qr: signatureQrText(certificate.holderName, verificationUrl),
      });
      this.lockout.clear(userId);
      return signed;
    } catch (error) {
      if (error instanceof ElectronicSignaturePasswordInvalidError) {
        this.lockout.recordFailure(userId, new Date());
      }
      throw error;
    } finally {
      // SRI-025's rule, here too: the opened .p12 does not outlive the call.
      pkcs12.fill(0);
    }
  }

  private record(
    actor: Actor,
    resourceId: string,
    action: 'CREATE' | 'UPDATE',
  ): Promise<void> {
    return this.audit.record({
      userId: actor.userId,
      resourceType: RESOURCE_TYPE,
      resourceId,
      action,
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
  }
}

/** DOC-137. Field by field: never the sealed file, whatever the row carries. */
function summaryOf(
  certificate: PractitionerCertificateSummary,
): PractitionerCertificateSummary {
  return {
    id: certificate.id,
    holderName: certificate.holderName,
    subject: certificate.subject,
    issuer: certificate.issuer,
    serialNumber: certificate.serialNumber,
    notBefore: certificate.notBefore,
    notAfter: certificate.notAfter,
    chainComplete: certificate.chainComplete,
    createdAt: certificate.createdAt,
  };
}
