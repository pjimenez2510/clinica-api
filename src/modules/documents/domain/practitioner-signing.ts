import type { WriteAudit } from '../../../shared/audit/access-audit.port';

import type { SignatureBox } from './document-rendering.port';

/**
 * The practitioner's certificate and the PAdES signature (DOC-135 to DOC-143,
 * ADR-019). Ports only: opening a .p12 and signing happen in `clinica-ai`
 * (pyHanko), sealing in the master-key envelope of ADR-004.
 */

/** DOC-137. What anybody may know about a certificate: never the file. */
export interface PractitionerCertificateSummary {
  id: string;
  holderName: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  notBefore: Date;
  notAfter: Date;
  chainComplete: boolean;
  createdAt: Date;
}

/** The active row, with what is needed to sign with it. */
export interface StoredPractitionerCertificate extends PractitionerCertificateSummary {
  encryptedPkcs12: Buffer;
  kdfSalt: Buffer;
  /** The intermediate and root certificates, PEM. */
  chainPem: string;
}

/** What `clinica-ai` says of a .p12 opened with its password (CAI-073). */
export interface InspectedCertificate {
  holderName: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  notBefore: Date;
  notAfter: Date;
  chainComplete: boolean;
  chainPem: readonly string[];
}

export interface NewPractitionerCertificate {
  userId: string;
  holderName: string;
  subject: string;
  issuer: string;
  serialNumber: string;
  notBefore: Date;
  notAfter: Date;
  chainComplete: boolean;
  chainPem: string;
  encryptedPkcs12: Buffer;
  kdfSalt: Buffer;
}

export interface PractitionerCertificateRepository {
  /**
   * DOC-135. Retires the user's active one (if any) and files this, in one
   * transaction — with its trail row inside it: a certificate that can sign
   * is never loaded without a record of who loaded it.
   */
  replaceActive(
    certificate: NewPractitionerCertificate,
    at: Date,
    audit: WriteAudit,
  ): Promise<PractitionerCertificateSummary>;
  findActive(userId: string): Promise<StoredPractitionerCertificate | null>;
  /** DOC-137. The id of the row retired, or null when there was none; the trail row goes in the same transaction. */
  retireActive(
    userId: string,
    at: Date,
    audit: WriteAudit,
  ): Promise<string | null>;
}
export const PRACTITIONER_CERTIFICATE_REPOSITORY = Symbol(
  'PractitionerCertificateRepository',
);

/** DOC-135. The master-key envelope of ADR-004, for a .p12. */
export interface CertificateVault {
  seal(plain: Buffer): Promise<{ sealed: Buffer; salt: Buffer }>;
  open(sealed: Buffer, salt: Buffer): Promise<Buffer>;
}
export const CERTIFICATE_VAULT = Symbol('CertificateVault');

export type SignatureLevel = 'PAdES-B-T' | 'PAdES-B-LT';

export interface SigningRequest {
  pdf: Buffer;
  pkcs12: Buffer;
  /** DOC-136. Handed over and dropped: never stored, never logged. */
  password: string;
  chainPem: string;
  box: SignatureBox;
  /** «Firmado electrónicamente por: NAME». */
  name: string;
  /** What the QR of the visible signature carries. */
  qr: string;
}

export interface SignedPdf {
  content: Buffer;
  level: SignatureLevel;
  /** The time-stamp's `genTime`. */
  timestamp: Date;
  tsa: string;
}

/**
 * `clinica-ai`'s two routes (CAI-073, CAI-074). The adapter turns its refusals
 * into this module's errors: `inspect` a wrong password into
 * `PractitionerCertificateInvalidError`, `sign` one into
 * `ElectronicSignaturePasswordInvalidError`, and anything unreachable into
 * `ElectronicSignatureUnavailableError`.
 */
export interface PdfSigningService {
  inspect(
    pkcs12: Buffer,
    password: string,
    chain: readonly Buffer[],
  ): Promise<InspectedCertificate>;
  sign(request: SigningRequest): Promise<SignedPdf>;
}
export const PDF_SIGNING_SERVICE = Symbol('PdfSigningService');

/**
 * DOC-143. Wrong passwords per user, inside a window.
 *
 * An attempt is RESERVED before the password leaves for `clinica-ai` and
 * counts as a wrong one until it is settled: checking first and counting
 * after the answer let a burst of parallel requests all pass the check
 * before the first failure was counted.
 */
export interface SignatureLockout {
  isLocked(userId: string, now: Date): boolean;
  /** Counts an attempt at `now`; false, and nothing counted, when the user is locked. */
  reserve(userId: string, now: Date): boolean;
  /** Gives back the attempt reserved at `at`: it failed for a reason that is not the password. */
  release(userId: string, at: Date): void;
  /** The password was right: the count starts again. */
  clear(userId: string): void;
}
export const SIGNATURE_LOCKOUT = Symbol('SignatureLockout');

export const MAX_WRONG_PASSWORDS = 5;
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

/** DOC-135. Inside its validity at `instant`. */
export function isWithinValidity(
  certificate: Pick<PractitionerCertificateSummary, 'notBefore' | 'notAfter'>,
  instant: Date,
): boolean {
  return (
    instant.getTime() >= certificate.notBefore.getTime() &&
    instant.getTime() < certificate.notAfter.getTime()
  );
}

/**
 * DOC-138. What the QR of the visible signature carries, in the manner of
 * FirmaEC's: who signed, when, and where the document is checked.
 */
export function signatureQrText(
  holderName: string,
  verificationUrl: string | null,
): string {
  return [
    `FIRMADO POR: ${holderName}`,
    ...(verificationUrl === null ? [] : [`VALIDAR EN: ${verificationUrl}`]),
  ].join('\n');
}
