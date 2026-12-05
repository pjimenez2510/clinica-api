/**
 * EN-029, ST-002, REQ-041. Whoever signs holds an ACESS registration IN FORCE
 * ON THE ECUADORIAN DAY of the signature: a number on file, an expiry date on
 * file, and that date not passed.
 *
 * ONE FUNCTION FOR EVERY SIGNATURE of this module: the note signed one by one,
 * its amendment, the drafts an interruption signs (EN-167), the referral and
 * the corrections after discharge must apply the same rule, and two copies are
 * two answers the day one of them changes.
 *
 * A CALENDAR COMPARISON and never instants: `acess_expires_on` is a `date`,
 * a whole day, and it round-trips as UTC midnight, so its ISO prefix IS the
 * day it names. The day of the signature is the clinic's, not the host's.
 *
 * NO NUMBER OR NO EXPIRY DATE IS REFUSED TOO (ST-002): without both the
 * practitioner is not qualified to sign. `staff` asks the same question when
 * it hires, but no signature passes through `staff`, and a registration with
 * no date can never be shown to be in force.
 */

import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import {
  PractitionerNotLicensedError,
  PractitionerProfileRequiredError,
  VitalsCorrectionRequiresSignatureError,
} from './encounter.errors';

/** EN-029. The two columns of `app_user` that make a registration. */
export interface AcessLicence {
  acessRegistration: string | null;
  /** A `date`: UTC midnight of the day it names. */
  acessExpiresOn: Date | null;
}

export function assertLicensedOn(licence: AcessLicence, now: Date): void {
  const { acessRegistration, acessExpiresOn } = licence;
  if (acessRegistration === null || acessRegistration.trim() === '') {
    throw new PractitionerNotLicensedError();
  }
  if (acessExpiresOn === null) throw new PractitionerNotLicensedError();
  const expiresOn = acessExpiresOn.toISOString().slice(0, 10);
  if (expiresOn < clinicalDateOf(now)) throw new PractitionerNotLicensedError();
}

/**
 * D-117.13, D-140.4. What stops somebody from correcting a discharged
 * attention: not signing at its site, no practitioner profile, or the ACESS
 * registration not in force.
 */
export type AfterDischargeRefusal =
  'NOT_SIGNER' | 'NO_PRACTITIONER_PROFILE' | 'NOT_LICENSED';

/**
 * D-117.13, D-140.4. Why somebody may NOT correct a discharged attention —
 * the coding (EN-212) and the taking of signs (EN-228) alike — or `undefined`
 * when they may: `record:sign` at its site, a practitioner profile, and an
 * ACESS registration in force on the clinical day of `now`.
 *
 * One rule for both corrections, decided whatever the attention's state, so
 * the adapter can ask it again under the lock: the discharge can land between
 * the service's read and the write.
 */
export function afterDischargeRefusalOf(
  signsAtTheSite: boolean,
  practitioner: AcessLicence | null,
  now: Date,
): AfterDischargeRefusal | undefined {
  if (!signsAtTheSite) return 'NOT_SIGNER';
  if (practitioner === null) return 'NO_PRACTITIONER_PROFILE';
  try {
    assertLicensedOn(practitioner, now);
  } catch (error) {
    if (error instanceof PractitionerNotLicensedError) return 'NOT_LICENSED';
    throw error;
  }
  return undefined;
}

/**
 * EN-228, D-140.4. The refusal to correct the taking of a discharged
 * attention, as a sentence: the same from the service and from the adapter
 * that finds the discharge under the lock.
 */
export function vitalsCorrectionRefusal(refusal: AfterDischargeRefusal): Error {
  if (refusal === 'NO_PRACTITIONER_PROFILE') {
    return new PractitionerProfileRequiredError();
  }
  if (refusal === 'NOT_LICENSED') return new PractitionerNotLicensedError();
  return new VitalsCorrectionRequiresSignatureError();
}
