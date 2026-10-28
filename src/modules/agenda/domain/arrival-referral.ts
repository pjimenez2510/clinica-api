import {
  type ClinicalDate,
  clinicalDateOf,
} from '../../../shared/domain/clinic-time';

import { ReferralDateInFutureError } from './agenda.errors';

/**
 * AG-201 (D-306 §4, D-307 §8). «Viene referido»: the establishment the
 * patient comes from and, optional, the date and the reason of the referral.
 *
 * The origin is free text, with no catalogue of establishments. The reason is
 * health data: stored, read with `record:read` and its audit row, never
 * logged.
 *
 * Pure: the instant of the arrival and its author come in as parameters.
 */

/** What the counter typed, already trimmed by the boundary. */
export interface ArrivalReferralInput {
  origin: string;
  referredOn?: ClinicalDate;
  reason?: string;
}

/** What the arrival's own write records, with who and when. */
export interface ArrivalReferralRecord {
  origin: string;
  referredOn: ClinicalDate | null;
  reason: string | null;
  recordedById: string;
  /** The instant of the arrival: the referral is recorded with it. */
  recordedAt: Date;
}

/**
 * AG-201. The referral recorded with an arrival at `arrivalAt`.
 *
 * The date cannot be after the CLINICAL DAY of the arrival, read in
 * America/Guayaquil: at 23:30 local it is already tomorrow in UTC, and a
 * comparison in UTC would admit tomorrow's date. The base says the same
 * (`arrival_referral_not_after_arrival_day`).
 */
export function planArrivalReferral(
  input: ArrivalReferralInput,
  arrivalAt: Date,
  recordedById: string,
): ArrivalReferralRecord {
  const referredOn = input.referredOn ?? null;
  if (referredOn !== null && referredOn > clinicalDateOf(arrivalAt)) {
    throw new ReferralDateInFutureError();
  }
  const reason = input.reason?.trim();
  return {
    origin: input.origin.trim(),
    referredOn,
    reason: reason ? reason : null,
    recordedById,
    recordedAt: arrivalAt,
  };
}
