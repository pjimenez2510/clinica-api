/**
 * ORD-192, ST-002, REQ-041, D-437 §1. Whoever issues an order holds an ACESS
 * registration IN FORCE ON THE ECUADORIAN DAY of the issue: a number on file,
 * an expiry date on file, and that date not passed.
 *
 * The same rule as EN-029, PR-034 and CER-059, repeated because no module
 * imports another. A CALENDAR COMPARISON: `acess_expires_on` is a `date` that
 * round-trips as UTC midnight, so its ISO prefix IS the day it names, and the
 * day of the issue is the clinic's, not the host's.
 */

import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import { OrderIssuerNotLicensedError } from './orders.errors';

/** ORD-192. The two columns of `app_user` that make a registration. */
export interface IssuerLicence {
  acessRegistration: string | null;
  /** A `date`: UTC midnight of the day it names. */
  acessExpiresOn: Date | null;
}

export function assertIssuerLicensed(licence: IssuerLicence, now: Date): void {
  const { acessRegistration, acessExpiresOn } = licence;
  if (
    acessRegistration === null ||
    acessRegistration.trim() === '' ||
    acessExpiresOn === null ||
    acessExpiresOn.toISOString().slice(0, 10) < clinicalDateOf(now)
  ) {
    throw new OrderIssuerNotLicensedError();
  }
}
