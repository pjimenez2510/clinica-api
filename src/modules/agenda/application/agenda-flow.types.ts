import type {
  AgendaEntryView,
  OnDutyPractitioner,
} from '../domain/agenda.repository';
import type { ArrivalReferralInput } from '../domain/arrival-referral';
import type { AgendaTransitionTarget } from '../domain/status-machine';
import type { SubjectStatusFact } from '../domain/subject-status';
import type { TriageLevel } from '../domain/triage';

/** AG-132. The correction of the emergency call. */
export interface EmergencyCorrectionRequest {
  siteId: string;
  entryId: string;
  emergency: boolean;
  emergencyNote?: string;
  /**
   * AG-174 (D-141.5). The caller holds `record:write` at this site, resolved
   * by the controller from the session. After the stay it is what corrects.
   */
  mayWriteRecord: boolean;
}

/**
 * AG-040 to AG-045. One status change of one entry, plus the facts some
 * targets demand and others must not carry — see each field.
 */
export interface TransitionRequest {
  siteId: string;
  entryId: string;
  to: AgendaTransitionTarget;
  /**
   * Free text. Required by the DTO exactly when `to` is CANCELLED (AG-044) or
   * `ENTERED_IN_ERROR` (AG-117), and OPTIONAL on `LEFT_WITHOUT_BEING_SEEN`
   * (AG-116) — whoever walked out does not always say why, and a mandatory box
   * nobody can fill truthfully gets filled with anything. Whenever it comes it
   * lands in the history's `note`, and on a cancellation also in
   * `cancellation_note`. Never in a log (AG-074).
   */
  reason?: string;
  /**
   * AG-128, Ley 77 art. 10. The emergency call, REQUIRED on `CHECKED_IN` and
   * meaningless anywhere else.
   *
   * `boolean` AND NOT AN OPTIONAL FLAG: `false` is an answer — «se calificó y
   * no era una emergencia» — and its absence is the refusal. That distinction
   * is the entire point of the requirement.
   */
  emergency?: boolean;
  /**
   * AG-128. What the person who made the call wrote, when the answer was yes.
   * Health data: stored, never logged, never served back in a listing.
   */
  emergencyNote?: string;
  /**
   * AG-120. Whether the caller holds a permission AT THIS SITE, resolved by
   * the controller from the session. Asked with the code the site stores,
   * which only the service reads. Absent: holds nothing.
   */
  holds?: (permission: string) => boolean;
  /** AG-193. The Manchester colour given with the arrival, if known. */
  triageLevel?: TriageLevel;
  /** AG-201. «Viene referido», only with an arrival. Health data: never logged. */
  referral?: ArrivalReferralInput;
}

/** AG-190. A walk-in, as the counter registers it. */
export interface WalkInRequest {
  siteId: string;
  patientId: string;
  practitionerId: string;
  /** The motive of the visit. Health data: stored, never logged. */
  reason?: string;
  /** AG-128, Ley 77 art. 10: required, `false` is an answer. */
  emergency?: boolean;
  emergencyNote?: string;
  /** AG-193. The colour, if whoever registers it already knows. */
  triageLevel?: TriageLevel;
  /** AG-201. «Viene referido». Health data: never logged. */
  referral?: ArrivalReferralInput;
}

/** AG-193, AG-194. A colour given to a waiting patient. */
export interface TriageRequest {
  siteId: string;
  entryId: string;
  level: TriageLevel;
  /** Required when the colour goes down (AG-194). */
  reason?: string;
}

/** AG-190, AG-193. What a write that may give a colour answers. */
export interface TriagedOutcome {
  entry: AgendaEntryView;
  /**
   * AG-199. Whether this write left the patient red or orange from a colour
   * that was not: the controller says so on the site's live channel.
   */
  priorityArrival: boolean;
}

/** AG-192. Who can take a walk-in now, and the one to propose. */
export interface WalkInPractitioners {
  practitioners: OnDutyPractitioner[];
  /** The only one on duty; `null` with none or several (D-307 §1). */
  proposedId: string | null;
}

/**
 * AG-118, AG-119. What a transition answers with: the entry, the arrival delay
 * it implies, and whatever is worth saying about it.
 *
 * THE SAME SHAPE AS A BOOKING (`BookedAppointment`), and for the same reason:
 * the warnings ride in the successful response and never in a problem
 * document. Present and empty when there is nothing to say — a field that
 * appears only sometimes is a field clients forget to read.
 */
export interface TransitionOutcome {
  entry: AgendaEntryView;
  /** AG-199. See `TriagedOutcome`. */
  priorityArrival: boolean;
  /**
   * AG-118. `checkedInAt − startsAt` in minutes, WITH ITS SIGN, or `null`
   * while nobody has arrived. Computed, never stored and never accepted as
   * input — which is what keeps it from becoming a state.
   */
  arrivalDelayMinutes: number | null;
  /** AG-119. Spanish, read by whoever registered the arrival (ADR-005). */
  warnings: string[];
}

/**
 * AG-122 to AG-127. One derived movement of the patient axis.
 *
 * NO `subjectStatus` FIELD, and that absence IS the requirement: a caller says
 * which documented fact occurred, and what the board shows for it is
 * `subjectStatusOf`'s decision. See `recordSubjectStatus` below.
 */
export interface SubjectStatusRequest {
  siteId: string;
  entryId: string;
  fact: SubjectStatusFact;
}
