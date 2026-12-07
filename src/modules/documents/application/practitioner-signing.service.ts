import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  writeAudit,
  type AccessAuditRecorder,
  type AuditAction,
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
import type { Requester } from '../../../shared/kernel/requester';

import type { SigningGrant } from './practitioner-signing.types';

/** DOC-135. A .p12 from an accredited entity is 4 to 8 KiB. */
export const MAX_PKCS12_BYTES = 64 * 1024;
/** DOC-135. A chain certificate is about 2 KiB; ten of them is already a long chain. */
export const MAX_CHAIN_FILE_BYTES = 16 * 1024;
export const MAX_CHAIN_FILES = 10;

const RESOURCE_TYPE = 'practitioner_signing_certificate';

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
    actor: Requester,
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
      writeAudit(actor, RESOURCE_TYPE, 'CREATE'),
    );
    return summaryOf(summary);
  }

  /** DOC-137. */
  async mine(userId: string): Promise<PractitionerCertificateSummary> {
    const active = await this.certificates.findActive(userId);
    if (active === null) throw new PractitionerCertificateNotFoundError();
    return summaryOf(active);
  }

  /** DOC-137. The row stays: signed PDFs point at it. */
  async retire(actor: Requester): Promise<void> {
    const retired = await this.certificates.retireActive(
      actor.userId,
      new Date(),
      writeAudit(actor, RESOURCE_TYPE, 'UPDATE'),
    );
    if (retired === null) throw new PractitionerCertificateNotFoundError();
  }

  /**
   * DOC-139, DOC-143. Whether THIS user may sign THIS document now — asked
   * before anything is painted, so a refusal costs nothing and files nothing.
   */
  async grant(
    subject: DocumentSubject,
    actor: Requester,
  ): Promise<SigningGrant> {
    const now = new Date();
    const certificate = await this.signerFor(subject, actor.userId, now);
    if (certificate === null) throw new ElectronicSignatureNotAvailableError();
    if (this.lockout.isLocked(actor.userId, now)) {
      await this.recordAttempt(actor, certificate.id, 'SIGNATURE_LOCKED');
      throw new ElectronicSignatureLockedError();
    }
    return { certificate };
  }

  /**
   * DOC-144. Whether the screen offers «Firmar y emitir»: the same rules as
   * `grant`, decided here and not in the browser, which does not know who
   * issued the document. The lock is left out: a locked user sees the button
   * and is told why it does not sign.
   */
  async canSign(subject: DocumentSubject, userId: string): Promise<boolean> {
    return (await this.signerFor(subject, userId, new Date())) !== null;
  }

  private async signerFor(
    subject: DocumentSubject,
    userId: string,
    now: Date,
  ): Promise<StoredPractitionerCertificate | null> {
    if (
      subject.kind !== 'MEDICAL_CERTIFICATE' ||
      subject.data.issuedByUserId !== userId ||
      subject.data.form.revocation !== null
    ) {
      return null;
    }
    const certificate = await this.certificates.findActive(userId);
    return certificate !== null && isWithinValidity(certificate, now)
      ? certificate
      : null;
  }

  /**
   * DOC-138, DOC-140, DOC-143. Signs the composed PDF. Throws, and nothing is
   * filed, when the password does not open the .p12 or the signature cannot
   * be made. The attempt is reserved BEFORE the password leaves (see
   * `SignatureLockout`) and every outcome lands in the trail.
   */
  async sign(
    grant: SigningGrant,
    pdf: Buffer,
    box: SignatureBox,
    password: string,
    /** DOC-147. Why and where, for the QR: the kind of document and the site's city. */
    place: { reason: string; location: string | null },
    actor: Requester,
  ): Promise<SignedPdf> {
    const { certificate } = grant;
    const at = new Date();
    if (!this.lockout.reserve(actor.userId, at)) {
      await this.recordAttempt(actor, certificate.id, 'SIGNATURE_LOCKED');
      throw new ElectronicSignatureLockedError();
    }
    let outcome: AuditAction = 'SIGNATURE_FAILED';
    // Zeroed below, but only THIS copy: the adapter encodes it for the
    // request, and that string lives until the garbage collector takes it.
    let pkcs12: Buffer | null = null;
    try {
      pkcs12 = await this.vault.open(
        certificate.encryptedPkcs12,
        certificate.kdfSalt,
      );
      const signed = await this.signing.sign({
        pdf,
        pkcs12,
        password,
        chainPem: certificate.chainPem,
        box,
        name: certificate.holderName,
        qr: signatureQrText({
          holderName: certificate.holderName,
          ...place,
          at,
        }),
      });
      this.lockout.clear(actor.userId);
      outcome = 'SIGNATURE';
      return signed;
    } catch (error) {
      if (error instanceof ElectronicSignaturePasswordInvalidError) {
        // The reserved attempt stays counted.
        outcome = 'SIGNATURE_WRONG_PASSWORD';
      } else {
        this.lockout.release(actor.userId, at);
      }
      throw error;
    } finally {
      pkcs12?.fill(0);
      await this.recordAttempt(actor, certificate.id, outcome);
    }
  }

  /** Fail-open: a trail that cannot be written must not cost the signature, and a failure is logged by the adapter. */
  private recordAttempt(
    actor: Requester,
    certificateId: string,
    action: AuditAction,
  ): Promise<void> {
    return this.audit.record({
      userId: actor.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: certificateId,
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
