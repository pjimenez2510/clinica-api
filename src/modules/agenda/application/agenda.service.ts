import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import { PatientMergedError } from '../../../shared/domain/errors/patient-merged.error';
import {
  AGENDA_REPOSITORY,
  type AgendaEntryStatus,
  type AgendaEntryView,
  type AgendaRepository,
  type OnDutyPractitioner,
  type StatusChange,
  type TransitionRead,
  type TriageAssignment,
} from '../domain/agenda.repository';
import {
  isLowering,
  isWaitingForDoctor,
  type TriageLevel,
} from '../domain/triage';
import {
  EmergencyAssessmentRequiredError,
  TriageNotWaitingError,
  PatientAlreadyWaitingError,
  PatientHasAppointmentTodayError,
  TriageReasonRequiredError,
} from '../domain/agenda.errors';
import { resolveBookingParameters } from '../domain/booking-policy';
import { planEmergencyCorrection } from '../domain/entry-edit-policy';
import {
  type AgendaTransitionTarget,
  planArrivalDay,
  assertNoShowNotBeforeStart,
  assertTransition,
  effectsOf,
  planAttentionEffect,
  planNoShowUndo,
  transitionTouchesNotices,
} from '../domain/status-machine';
import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import {
  type ArrivalReferralInput,
  planArrivalReferral,
} from '../domain/arrival-referral';
import {
  arrivalDelayMinutes,
  lateAdmissionOf,
  lateArrivalWarningsFor,
} from '../domain/late-arrival';
import {
  assertSubjectStatusMayMove,
  subjectStatusOf,
  type SubjectStatusFact,
} from '../domain/subject-status';
import type { Requester } from '../../../shared/kernel/requester';
import { LiveEventBus } from '../../../shared/events/live-event-bus';
import { EmergencyAlertService } from './emergency-alert.service';
import { requirePractitionerAtSite } from './practitioner-at-site';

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

/** AG-199. The colours that tell the site somebody needs to be seen now. */
const PRIORITY_LEVELS: ReadonlySet<TriageLevel> = new Set(['RED', 'ORANGE']);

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

/**
 * Reading the day's agenda and booking into it.
 *
 * THREE USE CASES, ONE AGGREGATE. The authorisation decision is not here — the
 * guard settled it from the route's `@RequirePermission`, including the site
 * (AG-071), which is why nothing below re-reads the caller's grants.
 *
 * WHAT THIS SERVICE DOES NOT DO, and it is the load-bearing part: it never
 * asks whether a slot is free before writing. Two receptionists booking in the
 * same millisecond both read "free" and both write, so the arbitration belongs
 * to the three `EXCLUDE USING gist` constraints (AG-023, AG-024, AG-030) and
 * the adapter translates their rejection. Everything checked here is something
 * that is NOT a race: the booking channel, a merged chart, and whether the
 * interval fits a schedule rule.
 */
@Injectable()
export class AgendaService {
  constructor(
    @Inject(AGENDA_REPOSITORY)
    private readonly agenda: AgendaRepository,
    private readonly logger: PinoLogger,
    /** AG-182. The emergency notice an arrival raised, said to its recipient. */
    private readonly emergencyAlerts: EmergencyAlertService,
    /** AG-199. «Somebody here became red or orange», said to the site. */
    private readonly liveEvents: LiveEventBus,
  ) {
    this.logger.setContext(AgendaService.name);
  }

  /**
   * AG-199. Said AFTER the write committed, to the site of the request, and
   * with nothing about who: the bell reads the board again to know.
   */
  private announcePriority(siteId: string, priorityArrival: boolean): void {
    if (priorityArrival) {
      this.liveEvents.publish({ kind: 'priority-arrival', siteId });
    }
  }

  /**
   * AG-163. Undoes a no-show marked by mistake, the same day, through the
   * transition port: the history row says who undid it and when. The mark
   * «confirmed that they attend it» goes with it (AG-221, D-387 §1), cleared
   * by the base with a trail row of the account, address and instant
   * declared here.
   */
  async undoNoShow(
    request: { siteId: string; entryId: string },
    requester: Requester,
    client: { ip?: string; userAgent?: string } = {},
  ): Promise<AgendaEntryView> {
    const now = new Date();
    const entry = await this.agenda.transition(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        changedById: requester.userId,
        actor: { ip: client.ip, userAgent: client.userAgent, at: now },
      },
      (read) => planNoShowUndo(read, now),
    );

    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_NO_SHOW_UNDONE' },
      'no-show undone',
    );

    return entry;
  }

  /**
   * AG-174. The correction, and the notices it raised or retired (AG-182,
   * AG-175 enmendado), said once it committed.
   */
  async correctEmergency(
    request: EmergencyCorrectionRequest,
    requester: Requester,
  ): Promise<AgendaEntryView> {
    const outcome = await this.writeCorrectEmergency(request, requester);
    // AG-182. Corrected to an emergency it may have raised a notice; to «no»,
    // its pending notices leave the banners (AG-175 enmendado).
    await this.emergencyAlerts.announcePendingOf(request.entryId);
    return outcome;
  }

  /**
   * AG-132, D-128.4. Corrects the emergency call of the arrival. The
   * corrector makes the call again; the original stays in the version.
   */
  private async writeCorrectEmergency(
    request: EmergencyCorrectionRequest,
    requester: Requester,
  ): Promise<AgendaEntryView> {
    const now = new Date();
    const entry = await this.agenda.editEntry(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        editedById: requester.userId,
        at: now,
      },
      (read) =>
        planEmergencyCorrection(read, {
          emergency: request.emergency,
          note: request.emergencyNote,
          correctedById: requester.userId,
          now,
          mayWriteRecord: request.mayWriteRecord,
        }),
    );

    // AG-074. Never the outcome of the call in a log line.
    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_EMERGENCY_CORRECTED' },
      'emergency call corrected',
    );

    return entry;
  }

  /**
   * AG-040 and the rest of SPEC §5: the transition, and what it tells
   * others once it committed — the emergency notices an arrival raised or a
   * departure retired (AG-182, AG-175 enmendado) and the priority bell
   * (AG-199). Here and not in the controller, so every door that goes
   * through this use case says the same (audit M32). The encounter still
   * moves the appointment through its own adapter and announces nothing:
   * that half of M32 is A1's.
   */
  async transition(
    request: TransitionRequest,
    requester: Requester,
  ): Promise<TransitionOutcome> {
    const outcome = await this.writeTransition(request, requester);
    // Said AFTER the write committed, so a refusal says nothing.
    if (transitionTouchesNotices(request.to, request.emergency)) {
      await this.emergencyAlerts.announcePendingOf(request.entryId);
    }
    this.announcePriority(request.siteId, outcome.priorityArrival);
    return outcome;
  }

  /**
   * AG-040 to AG-045. One status transition of one appointment.
   *
   * THE POLICY IS A CLOSURE handed to the port, and the shape is deliberate:
   * the rules live here, but they must judge the row as it is INSIDE the
   * adapter's transaction — a read from a moment earlier is exactly what two
   * receptionists resolving the same appointment would both act on. The
   * adapter still re-arbitrates the write with a conditional update, so even
   * a stale decision loses honestly (AG-025's reasoning, applied to states).
   *
   * `now` is taken ONCE, here, and handed down: the machine is pure (no
   * clock in the domain), and one instant stamping `checked_in_at` and
   * `released_at` alike is what makes the history reconstructible.
   */
  private async writeTransition(
    request: TransitionRequest,
    requester: Requester,
  ): Promise<TransitionOutcome> {
    const now = new Date();
    let from: AgendaEntryStatus | undefined;

    /**
     * THE REFUSAL THAT COSTS NOTHING GOES FIRST, before any read: a refusal
     * that spends a transaction is a worse refusal. It lives HERE and not only
     * in the DTO (adversarial review of E2, P2-3). Annulling and retracting no
     * longer demand a reason (AG-044, AG-117 enmendados, D-126).
     */
    /**
     * AG-128, Ley 77 art. 10. No arrival is recorded without the emergency
     * call having been made, affirmatively or negatively, by somebody.
     *
     * `undefined` AND NOT FALSY: `false` is a legitimate answer and the most
     * common one. Testing truthiness here would refuse every ordinary arrival
     * and, worse, would make «no era una emergencia» unrecordable — which is
     * the half of art. 10 that proves the call happened at all.
     */
    if (request.to === 'CHECKED_IN' && request.emergency === undefined) {
      throw new EmergencyAssessmentRequiredError();
    }
    /**
     * AG-201. The referral rides only with an arrival, recorded at the
     * arrival's instant; its date is judged here, before any read, against
     * the clinical day of `now` — which is the day of the arrival, also when
     * an emergency moves another day's appointment to today (AG-173).
     */
    const referral =
      request.to === 'CHECKED_IN' && request.referral
        ? planArrivalReferral(request.referral, now, requester.userId)
        : undefined;

    /**
     * AG-120. The site's threshold and who may skip it, read BEFORE the
     * transaction and only for the step into care: the closure needs them to
     * judge the row, and a parameter a moment old is as good as one read
     * inside — it is not what two receptionists race on.
     */
    const lateArrivalPolicy =
      request.to === 'IN_PROGRESS'
        ? resolveBookingParameters(
            await this.agenda.siteParametersFor(request.siteId),
          )
        : null;

    const entry = await this.agenda.transition(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        changedById: requester.userId,
      },
      (read) => {
        from = read.status;
        // AG-040, AG-046, AG-116, AG-117: the table of SPEC §5. It is what
        // refuses `CHECKED_IN → NO_SHOW`, `ENTERED_IN_ERROR` after an
        // arrival, and `LEFT_WITHOUT_BEING_SEEN` from anywhere but the
        // waiting room. BLOCKED is blocks-only.
        assertTransition(read.kind, read.status, request.to);
        // AG-043: nobody is a no-show before the appointment starts.
        if (request.to === 'NO_SHOW') {
          assertNoShowNotBeforeStart(read.startsAt, now);
        }
        /**
         * AG-173 (D-153.6): the arrival lands on the appointment's own day —
         * and, called an emergency, moves another day's appointment to
         * today in this same write (D-170 §5): the arrival, the assessment,
         * the move, its version and the notice are one transaction.
         */
        const emergencyMove =
          request.to === 'CHECKED_IN'
            ? planArrivalDay(
                read,
                now,
                request.emergency === true,
                requester.userId,
              )
            : null;
        /**
         * AG-045, AG-148: a documented attention outweighs the agenda. A live
         * attention forbids annulling, the no-show and the retraction; it
         * allows «se fue sin ser atendido» only while no note exists, and then
         * the attention is interrupted in the same transaction (D-081).
         */
        const interruptAttention = planAttentionEffect(
          read,
          request.to,
          request.reason,
          now,
        );
        /**
         * AG-120 (D-170.2). The status route refuses a late arrival into care
         * without the site's permission, and records who let it in with it.
         */
        const admittedLate =
          lateArrivalPolicy !== null &&
          lateAdmissionOf({
            startsAt: read.startsAt,
            checkedInAt: read.checkedInAt,
            emergencyFlagged: read.emergencyFlagged,
            walkIn: read.walkIn,
            graceMinutes: lateArrivalPolicy.lateArrivalGraceMinutes,
            mayAdmitLate:
              request.holds?.(
                lateArrivalPolicy.lateArrivalOverridePermission,
              ) ?? false,
            refuse: true,
          });

        return {
          to: request.to,
          effects: {
            ...effectsOf(request.to, now),
            // AG-128, AG-131. Only an arrival carries them, and the arrival
            // always carries the assessment.
            ...(request.to === 'CHECKED_IN'
              ? this.arrivalRecord(request, requester, now)
              : {}),
            /**
             * AG-116, AG-117. The reason lands in the outcome's OWN column,
             * never in `cancellation_note`.
             *
             * Since `20260820121023_agenda_outcomes_and_board` the database
             * refuses a retraction without one
             * (`agenda_entry_entered_in_error_states_a_reason`), so the check
             * above is no longer the only thing standing between «esta cita
             * nunca ocurrió» and a row nobody can explain.
             */
            ...(request.to === 'LEFT_WITHOUT_BEING_SEEN'
              ? {
                  leftWithoutBeingSeenReason:
                    request.reason?.trim() || undefined,
                }
              : {}),
            ...(request.to === 'ENTERED_IN_ERROR'
              ? { enteredInErrorReason: request.reason?.trim() }
              : {}),
            ...(admittedLate && !read.alreadyAdmittedLate
              ? { lateAdmissionById: requester.userId, lateAdmissionAt: now }
              : {}),
            ...(emergencyMove ?? {}),
          },
          // AG-044: the reason lands on the entry only when it is annulled.
          // AG-117 does NOT borrow this column — see `effectsOf`.
          cancellationNote:
            request.to === 'CANCELLED' ? request.reason : undefined,
          // AG-004: and in the history whenever the caller gave one. It is
          // where the optional reason of AG-116 and the required one of
          // AG-117 both land, with who wrote it and when.
          historyNote: request.reason,
          interruptAttention,
          // AG-129. An arrival called an emergency notifies, in the same
          // transaction: the consequence is fixed and not configurable.
          ...(request.to === 'CHECKED_IN' && request.emergency === true
            ? { emergencyAlert: { raisedById: requester.userId, at: now } }
            : {}),
          // AG-193. The colour rides in the arrival's transaction.
          ...(request.to === 'CHECKED_IN' && request.triageLevel !== undefined
            ? {
                triage: {
                  level: request.triageLevel,
                  assignedById: requester.userId,
                  at: now,
                },
              }
            : {}),
          // AG-201. And so does the referral.
          ...(referral ? { referral } : {}),
        };
      },
    );

    /**
     * AG-074. Site, action and the two states, in stable codes. No patient,
     * no reason: "la cita pasó a otra sala" is operational, who missed which
     * doctor is health data.
     *
     * AND NOT THE EMERGENCY CALL EITHER. Whether this particular person
     * arrived in an emergency is a statement about their condition, which is
     * health data (AG-074); its record is the row, not the log.
     */
    this.logger.info(
      {
        site_id: entry.siteId,
        action: 'AGENDA_STATUS_CHANGED',
        from_status: from,
        to_status: request.to,
      },
      'agenda entry status changed',
    );

    /**
     * AG-118, AG-119. The delay is computed from the row that came back and
     * the threshold the site has stored, and the warning rides in the
     * successful response.
     *
     * THE PARAMETERS ARE READ ONLY ON AN ARRIVAL, and after the write rather
     * than before it: nothing about this decides whether the arrival is
     * recorded — AG-119 says so in as many words, and the reason is AG-128.
     * A check-in that can be refused is a check-in that some day does not
     * happen, and with it goes the assessment art. 13 backs with prison.
     */
    const delay = arrivalDelayMinutes(entry);
    const priorityArrival =
      request.to === 'CHECKED_IN' &&
      request.triageLevel !== undefined &&
      PRIORITY_LEVELS.has(request.triageLevel);
    if (request.to !== 'CHECKED_IN') {
      return {
        entry,
        arrivalDelayMinutes: delay,
        warnings: [],
        priorityArrival,
      };
    }

    const parameters = resolveBookingParameters(
      await this.agenda.siteParametersFor(request.siteId),
    );

    return {
      entry,
      arrivalDelayMinutes: delay,
      warnings: lateArrivalWarningsFor(
        delay,
        parameters.lateArrivalGraceMinutes,
      ),
      priorityArrival,
    };
  }

  /**
   * AG-192 (D-307 §1). Whom a walk-in can be registered with now, and the one
   * to propose: the only practitioner on duty at the site, or nobody when
   * there are none or several — choosing among several is reception's.
   */
  async walkInPractitioners(siteId: string): Promise<WalkInPractitioners> {
    const practitioners = await this.agenda.practitionersOnDuty(
      siteId,
      new Date(),
    );
    return {
      practitioners,
      proposedId:
        practitioners.length === 1 ? (practitioners[0]?.id ?? null) : null,
    };
  }

  /**
   * AG-190. The walk-in, and the notice and bell it raised (AG-182,
   * AG-199), said once it committed.
   */
  async registerWalkIn(
    request: WalkInRequest,
    requester: Requester,
  ): Promise<TriagedOutcome> {
    const outcome = await this.writeRegisterWalkIn(request, requester);
    // AG-182: an emergency walk-in raised its notice, like any arrival.
    if (request.emergency === true) {
      await this.emergencyAlerts.announcePendingOf(outcome.entry.id);
    }
    this.announcePriority(request.siteId, outcome.priorityArrival);
    return outcome;
  }

  /**
   * AG-190. «Llegó sin cita»: the appointment of the counter, written
   * already arrived, in one step (D-306 §2).
   *
   * NO HOUR TO CHOOSE, NO ROOM, NO OVERBOOKING: the patient is here. The row
   * starts at the arrival and lasts the site's slot, off the calendar, so a
   * second walk-in for the same doctor a minute later is not refused by the
   * `EXCLUDE` (D-307 §1). It goes through the SAME arrival as a booked
   * appointment — the art. 10 call, its notice and the colour.
   *
   * NOR A PAYER, nor first time or subsequent (D-306 §3): nothing of the
   * arrival depends on payment (Ley 77 art. 9).
   */
  private async writeRegisterWalkIn(
    request: WalkInRequest,
    requester: Requester,
  ): Promise<TriagedOutcome> {
    const now = new Date();
    // AG-128 first: it costs nothing and it is the one that cannot be skipped.
    if (request.emergency === undefined) {
      throw new EmergencyAssessmentRequiredError();
    }
    // AG-201. The referral's date, judged before anything is read or written.
    const referral = request.referral
      ? planArrivalReferral(request.referral, now, requester.userId)
      : undefined;

    const patient = await this.agenda.findPatientForBooking(request.patientId);
    if (patient?.mergedIntoMrn) {
      throw new PatientMergedError(patient.mergedIntoMrn);
    }

    /**
     * AG-203. Not twice on the day: one already in the room is found on the
     * board, and one still to arrive arrives on its own appointment. The
     * race between two counters is the base's
     * (`agenda_entry_one_waiting_walk_in_per_patient`).
     */
    const { startsAt: dayStart, endsAtExclusive } = clinicalDayBounds(
      clinicalDateOf(now),
    );
    const sameDay = await this.agenda.sameDayAppointments({
      siteId: request.siteId,
      patientId: request.patientId,
      from: dayStart,
      untilExclusive: endsAtExclusive,
    });
    const inTheRoom = sameDay.find(
      (entry) =>
        entry.status === 'CHECKED_IN' || entry.status === 'IN_PROGRESS',
    );
    if (inTheRoom) throw new PatientAlreadyWaitingError(inTheRoom.id);
    const pending = sameDay[0];
    if (pending) {
      throw new PatientHasAppointmentTodayError(pending.id, pending.startsAt);
    }

    const [, stored] = await Promise.all([
      requirePractitionerAtSite(
        this.agenda,
        request.practitionerId,
        request.siteId,
        now,
        // AG-218, pending D-368 §1: an emergency is registered, never turned
        // away at the door — the arrival record, the colour and the alert
        // (AG-182) depend on it. Main's behaviour until the author decides.
        { emergency: request.emergency === true },
      ),
      this.agenda.siteParametersFor(request.siteId),
    ]);
    const { slotAtomMinutes } = resolveBookingParameters(stored);

    const entry = await this.agenda.registerWalkIn(
      {
        siteId: request.siteId,
        practitionerId: request.practitionerId,
        patientId: request.patientId,
        startsAt: now,
        endsAt: new Date(now.getTime() + slotAtomMinutes * 60_000),
        reason: request.reason,
        createdById: requester.userId,
      },
      (read) => ({
        ...this.walkInArrival(read, request, requester, now),
        ...(referral ? { referral } : {}),
      }),
    );

    // AG-074. The site and the fact; nothing about who or why.
    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_WALK_IN_REGISTERED' },
      'walk-in registered',
    );

    return {
      entry,
      priorityArrival:
        request.triageLevel !== undefined &&
        PRIORITY_LEVELS.has(request.triageLevel),
    };
  }

  /**
   * AG-190. The arrival a walk-in goes through: the same effects, the same
   * art. 10 record and notice, and the colour, as `transition` writes for a
   * booked appointment.
   */
  private walkInArrival(
    read: TransitionRead,
    request: WalkInRequest,
    requester: Requester,
    now: Date,
  ): StatusChange {
    assertTransition(read.kind, read.status, 'CHECKED_IN');
    return {
      to: 'CHECKED_IN',
      effects: {
        ...effectsOf('CHECKED_IN', now),
        ...this.arrivalRecord(
          { ...request, entryId: read.id, to: 'CHECKED_IN' },
          requester,
          now,
        ),
      },
      ...(request.emergency === true
        ? { emergencyAlert: { raisedById: requester.userId, at: now } }
        : {}),
      ...(request.triageLevel !== undefined
        ? {
            triage: {
              level: request.triageLevel,
              assignedById: requester.userId,
              at: now,
            },
          }
        : {}),
    };
  }

  /**
   * AG-193, AG-194. The colour, and the bell when it became red or orange
   * (AG-199), said once it committed.
   */
  async assignTriage(
    request: TriageRequest,
    requester: Requester,
  ): Promise<TriagedOutcome> {
    const outcome = await this.writeAssignTriage(request, requester);
    this.announcePriority(request.siteId, outcome.priorityArrival);
    return outcome;
  }

  /**
   * AG-193, AG-194. Gives a waiting patient a Manchester colour, or changes
   * it. Judged on the row locked in the transaction: only who waits or is
   * being prepared takes one, lowering it says why, and the same colour
   * again writes nothing.
   */
  private async writeAssignTriage(
    request: TriageRequest,
    requester: Requester,
  ): Promise<TriagedOutcome> {
    const reason = request.reason?.trim() || undefined;
    let raised = false;

    const entry = await this.agenda.assignTriage(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        changedById: requester.userId,
      },
      (read): TriageAssignment | null => {
        // ONE rule of «waiting», the domain's (review M2): in the room, not
        // released — an appointment cancelled with the patient still marked
        // in the room waits for nobody (review I2).
        if (
          read.kind !== 'APPOINTMENT' ||
          read.releasedAt !== null ||
          !isWaitingForDoctor(read)
        ) {
          throw new TriageNotWaitingError(read.subjectStatus);
        }
        if (read.triageLevel === request.level) return null;
        if (isLowering(read.triageLevel, request.level) && !reason) {
          throw new TriageReasonRequiredError();
        }
        raised =
          PRIORITY_LEVELS.has(request.level) &&
          (read.triageLevel === null || !PRIORITY_LEVELS.has(read.triageLevel));
        return {
          level: request.level,
          reason,
          assignedById: requester.userId,
          // Taken HERE, with the row locked (review I8): two changes at once
          // carry instants in the order they were written, which the base
          // demands (`agenda_triage_assignment_in_order`).
          at: new Date(),
        };
      },
    );

    // AG-074. The site and the fact; the colour is about a patient's
    // condition and stays in its row.
    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_TRIAGE_ASSIGNED' },
      'triage colour assigned',
    );

    return { entry, priorityArrival: raised };
  }

  /**
   * AG-128, AG-130. What an arrival records besides the hour: the
   * article-10 call and its outcome. Not coverage (AG-191).
   *
   * THE ACT AND ITS OUTCOME ARE DIFFERENT COLUMNS, and that is the correction
   * `20260820055257_emergency_assessment_and_names` exists for. Written only
   * on the flag, `NULL` cannot tell «se calificó y no era una emergencia» from
   * «nadie calificó nada», and it is the second that art. 13 turns into a
   * prison sentence — proving it for the flagged patients says nothing about
   * the one who was waved through.
   *
   * NO PERMISSION OF ITS OWN (AG-130). The route's `agenda:write` is the one
   * that registers the arrival and it is the one that registers this: a
   * permission of its own would mean receptionists who cannot make the call,
   * and then art. 10 goes unmet on the days that person is at the counter.
   *
   * THE AUTHOR IS THE SESSION, never a body field, like every author in this
   * module (AG-004): whoever made the call is whoever is logged in.
   */
  private arrivalRecord(
    request: TransitionRequest,
    requester: Requester,
    now: Date,
  ) {
    return {
      // The act, unconditionally. The service already refused an arrival that
      // did not carry it.
      emergencyAssessedAt: now,
      emergencyAssessedById: requester.userId,
      // The outcome, only when it was affirmative —
      // `agenda_entry_emergency_flag_follows_assessment` refuses a flag with
      // no assessment behind it, and the pairing above is what satisfies it.
      ...(request.emergency === true
        ? {
            emergencyFlaggedAt: now,
            emergencyFlaggedById: requester.userId,
            emergencyNote: request.emergencyNote,
          }
        : {}),
      // AG-191 (D-306 §3): nothing about coverage. The payer is chosen at
      // the cashier; `coverage_check_skipped_reason` keeps what was stored
      // before and nothing writes it any more.
    };
  }

  /**
   * AG-122 to AG-127. Moves the PATIENT axis from a documented fact.
   *
   * NO ROUTE REACHES THIS, and that is the requirement rather than an
   * unfinished edge: AG-122 forbids exposing any route that sets
   * `IN_PREPARATION`, `READY`, `RECEIVING_CARE`, `ON_LEAVE` or `DEPARTED`,
   * because a board that can be typed is a board that drifts from the record —
   * the single most replicated finding in the literature on clinical
   * whiteboards. The callers are the documented facts of `encounter`, a module
   * that has no code yet; AG-121 to AG-127 depend on it and not the reverse.
   *
   * `ARRIVED` DOES NOT COME THROUGH HERE. It is written by the check-in effect
   * (`effectsOf`), because the fact it stands for — the person crossed the
   * door — leaves no other trace in the system and therefore has nothing to be
   * derived from.
   */
  async recordSubjectStatus(
    request: SubjectStatusRequest,
    requester: Requester,
  ): Promise<AgendaEntryView> {
    const entry = await this.agenda.recordSubjectStatus(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        changedById: requester.userId,
        fact: request.fact,
        // Taken ONCE here, like every other instant in this service: the
        // domain owns no clock.
        at: new Date(),
      },
      // The policy judges the row as it is INSIDE the transaction, exactly as
      // `transition` does and for the same reason.
      (read) => {
        // AG-125, AG-127, AG-021: not before arrival, not after departure,
        // never on a block.
        assertSubjectStatusMayMove(read);
        return subjectStatusOf(request.fact);
      },
    );

    /**
     * AG-074. The fact and the state it derived, in stable codes. Not the
     * patient: where a named person is standing is health data.
     */
    this.logger.info(
      {
        site_id: entry.siteId,
        action: 'AGENDA_SUBJECT_STATUS_CHANGED',
        fact: request.fact,
        to_status: subjectStatusOf(request.fact),
      },
      'patient subject status derived from a documented fact',
    );

    return entry;
  }
}
