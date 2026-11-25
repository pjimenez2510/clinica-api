import {
  type AttendScope,
  canAttendAt,
} from '../../../shared/authorisation/attendance';

/**
 * AG-220 (D-368 §4). Why an appointment already booked has nobody to attend
 * it at its site. ONE reason per appointment, the first that applies in this
 * order: the account is the widest cause (nothing of that person works), then
 * the clinical profile, then the site, then the clinical role, and last
 * «Toma citas» — the only one where the practitioner could still attend, but
 * took leave of new appointments and somebody has to move these.
 */
export type UnattendedReason =
  | 'ACCOUNT_INACTIVE'
  | 'PRACTITIONER_INACTIVE'
  | 'NOT_AT_SITE'
  | 'CANNOT_ATTEND'
  | 'NOT_BOOKING';

export const UNATTENDED_REASONS: readonly UnattendedReason[] = [
  'ACCOUNT_INACTIVE',
  'PRACTITIONER_INACTIVE',
  'NOT_AT_SITE',
  'CANNOT_ATTEND',
  'NOT_BOOKING',
];

/** What the agenda knows of the practitioner of an appointment. */
export interface AttendanceFacts {
  accountActive: boolean;
  practitionerActive: boolean;
  schedulable: boolean;
  /** The sites the practitioner «atiende» (`practitioner_site`). */
  siteIds: readonly string[];
  /**
   * The scopes of the account's live grants of active roles carrying
   * `ATTEND_PERMISSION` (AG-218): which rows count is the query's job.
   */
  attendScopes: readonly AttendScope[];
}

/** AG-220. `null` when the practitioner can attend at `siteId`. */
export function unattendedReason(
  facts: AttendanceFacts,
  siteId: string,
): UnattendedReason | null {
  if (!facts.accountActive) return 'ACCOUNT_INACTIVE';
  if (!facts.practitionerActive) return 'PRACTITIONER_INACTIVE';
  if (!facts.siteIds.includes(siteId)) return 'NOT_AT_SITE';
  if (!canAttendAt(facts.attendScopes, siteId)) return 'CANNOT_ATTEND';
  if (!facts.schedulable) return 'NOT_BOOKING';
  return null;
}
