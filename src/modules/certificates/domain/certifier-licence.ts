/**
 * CER-059, ST-002, REQ-041. Whoever issues a certificate holds an ACESS
 * registration IN FORCE ON THE ECUADORIAN DAY of the issue: a number on file,
 * an expiry date on file, and that date not passed.
 *
 * The same rule as EN-029 and PR-034, repeated because no module imports
 * another. A CALENDAR COMPARISON: `acess_expires_on` is a `date` that
 * round-trips as UTC midnight, so its ISO prefix IS the day it names.
 */

import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import { CertifierNotLicensedError } from './certificate.errors';

export function assertCertifierLicensed(
  certifier: { acessRegistration: string | null; acessExpiresOn: Date | null },
  issueDate: ClinicalDate,
): void {
  const { acessRegistration, acessExpiresOn } = certifier;
  if (
    acessRegistration === null ||
    acessRegistration.trim() === '' ||
    acessExpiresOn === null ||
    acessExpiresOn.toISOString().slice(0, 10) < issueDate
  ) {
    throw new CertifierNotLicensedError();
  }
}
