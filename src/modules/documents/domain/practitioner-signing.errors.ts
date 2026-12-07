import {
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  QuotaExceededError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';

/**
 * What can go wrong with a practitioner's certificate and the PAdES signature
 * of a document (DOC-135 to DOC-143, ADR-019).
 *
 * ⚠️ NONE OF THESE TELLS A WRONG PASSWORD APART FROM A DAMAGED FILE: that is an
 * oracle for whoever guesses the password of a stolen .p12 (DOC-135). And none
 * carries the password, the file or what `clinica-ai` said (DOC-136).
 */

/** DOC-135. The .p12 does not open with that password, or is not a .p12. */
export class PractitionerCertificateInvalidError extends ValidationError {
  readonly code = 'PRACTITIONER_CERTIFICATE_INVALID';
  override readonly userTitle =
    'No se pudo abrir el certificado con esa clave. Revise la clave y que el archivo sea su .p12 (o .pfx)';

  constructor() {
    super('The .p12 does not open with that password');
  }
}

/**
 * DOC-135. The .p12 opened, and one of the chain files is not a certificate.
 * Not `…_INVALID`: the password was right, and saying so is no oracle.
 */
export class PractitionerCertificateChainInvalidError extends ValidationError {
  readonly code = 'PRACTITIONER_CERTIFICATE_CHAIN_INVALID';
  override readonly userTitle =
    'Uno de los certificados de la cadena no se pudo leer. Revise que sean los certificados (.cer, .crt o .pem) de su entidad';

  constructor() {
    super('A chain file is not a certificate');
  }
}

/**
 * DOC-135, DOC-140. The accredited entity revoked it: nothing may be signed
 * with it, and the screen must not say «firmado» (DOC-100).
 */
export class PractitionerCertificateRevokedError extends ConflictError {
  readonly code = 'PRACTITIONER_CERTIFICATE_REVOKED';
  override readonly userTitle =
    'La entidad que emitió su certificado de firma lo revocó. Cargue uno vigente en Mi cuenta; mientras tanto puede emitir el documento sin firma electrónica';

  constructor() {
    super('The certificate was revoked by its issuer');
  }
}

/** DOC-135. Opens, and is outside its validity. */
export class PractitionerCertificateExpiredError extends ValidationError {
  readonly code = 'PRACTITIONER_CERTIFICATE_EXPIRED';
  override readonly userTitle =
    'Ese certificado no está vigente. Suba el certificado renovado';

  constructor() {
    super('The certificate is outside its validity');
  }
}

/** DOC-135. Before a byte is parsed: a .p12 is 4 to 8 KiB, a chain certificate about 2. */
export class PractitionerCertificateTooLargeError extends ValidationError {
  readonly code = 'PRACTITIONER_CERTIFICATE_TOO_LARGE';
  override readonly userTitle =
    'El archivo es demasiado grande para ser un certificado. Revise que eligió el .p12 y los certificados de su entidad';

  constructor() {
    super('Certificate file over the limit');
  }
}

/** DOC-137. The user has no active certificate. */
export class PractitionerCertificateNotFoundError extends NotFoundError {
  readonly code = 'PRACTITIONER_CERTIFICATE_NOT_FOUND';
  override readonly userTitle =
    'Usted no tiene un certificado de firma electrónica vigente en el sistema';

  constructor() {
    super('No active certificate for this user');
  }
}

/** DOC-135. The master key file is missing or too short (ADR-004). */
export class PractitionerCertificateStoreNotConfiguredError extends ExternalServiceError {
  readonly code = 'PRACTITIONER_CERTIFICATE_STORE_NOT_CONFIGURED';
  readonly service = 'certificate-store';
  readonly isRetryable = false;
  override readonly userTitle =
    'La instalación no tiene configurada la custodia de certificados. Avise a soporte';

  constructor() {
    super('Master key file not configured');
  }
}

/**
 * DOC-139. Not this person, not this document, or no certificate: the screen
 * did not offer it, and the server refuses it all the same.
 */
export class ElectronicSignatureNotAvailableError extends ConflictError {
  readonly code = 'ELECTRONIC_SIGNATURE_NOT_AVAILABLE';
  override readonly userTitle =
    'Este documento no se puede firmar electrónicamente con su certificado. Puede emitirlo sin firma electrónica';

  constructor() {
    super('Electronic signature not available for this document and user');
  }
}

/** DOC-140. The password does not open the stored .p12. Nothing was filed. */
export class ElectronicSignaturePasswordInvalidError extends ValidationError {
  readonly code = 'ELECTRONIC_SIGNATURE_PASSWORD_INVALID';
  override readonly userTitle =
    'La clave no abre su certificado. Escríbala de nuevo; no se emitió nada';

  constructor() {
    super('The password does not open the stored certificate');
  }
}

/**
 * DOC-140. `clinica-ai` or the time-stamping authority did not answer, or the
 * signature produced did not validate. Nothing was filed, and the document can
 * still be emitted without one (D-046).
 */
export class ElectronicSignatureUnavailableError extends ExternalServiceError {
  readonly code = 'ELECTRONIC_SIGNATURE_UNAVAILABLE';
  readonly service = 'clinica-ai';
  readonly isRetryable = true;
  override readonly userTitle =
    'No se pudo firmar en este momento. Inténtelo de nuevo en unos minutos o emita el documento sin firma electrónica';

  constructor(cause?: unknown) {
    super('Signing service or time-stamping authority unavailable');
    this.cause = cause;
  }
}

/** DOC-143. Too many wrong passwords: no signature for a while. */
export class ElectronicSignatureLockedError extends QuotaExceededError {
  readonly code = 'ELECTRONIC_SIGNATURE_LOCKED';
  override readonly userTitle =
    'Demasiados intentos con una clave equivocada. Espere 15 minutos o emita el documento sin firma electrónica';

  constructor() {
    super('Too many wrong certificate passwords');
  }
}
