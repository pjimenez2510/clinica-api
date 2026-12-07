import type { StoredPractitionerCertificate } from '../domain/practitioner-signing';

/** DOC-138. Granted before painting: the certificate the document will be signed with. */
export interface SigningGrant {
  certificate: StoredPractitionerCertificate;
}

/** DOC-138. The password of the practitioner's .p12, for this one signature (DOC-136). */
export interface ElectronicSignatureRequest {
  password: string;
}
