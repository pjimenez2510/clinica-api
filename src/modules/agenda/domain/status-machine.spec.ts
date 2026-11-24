import { describe, expect, it } from 'vitest';

import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../../shared/domain/clinic-time';
import {
  AgendaEntryHasEncounterError,
  ArrivalNotOnAppointmentDayError,
  AttentionStillInProgressError,
  AgendaEntryNotFoundError,
  InvalidAgendaTransitionError,
  NoShowBeforeStartError,
} from './agenda.errors';
import type { AgendaEntryStatus, TransitionRead } from './agenda.repository';
import {
  type AgendaTransitionTarget,
  assertArrivalOnAppointmentDay,
  planArrivalDay,
  assertNoShowNotBeforeStart,
  assertAttentionStep,
  assertTransition,
  effectsOf,
  planAttentionSteps,
  planAttentionEffect,
  planBlockRelease,
  planBlockRestore,
  transitionTouchesNotices,
} from './status-machine';

/**
 * The status machine of SPEC §5, exhaustively and in both directions: every
 * admitted pair passes, and the whole complement of the table refuses. The
 * table is small enough that sampling it would only be a smaller guarantee
 * for no saving.
 */

const TARGETS: readonly AgendaTransitionTarget[] = [
  'CONFIRMED',
  'CHECKED_IN',
  'IN_PROGRESS',
  'FULFILLED',
  'CANCELLED',
  'NO_SHOW',
  'LEFT_WITHOUT_BEING_SEEN',
  'ENTERED_IN_ERROR',
];

const STATES: readonly AgendaEntryStatus[] = [
  'BOOKED',
  'CONFIRMED',
  'CHECKED_IN',
  'IN_PROGRESS',
  'FULFILLED',
  'CANCELLED',
  'NO_SHOW',
  'BLOCKED',
  'LEFT_WITHOUT_BEING_SEEN',
  'ENTERED_IN_ERROR',
];

/**
 * SPEC §5 verbatim. The test states the table so the code cannot be its own
 * oracle.
 *
 * `['CHECKED_IN', 'NO_SHOW']` IS ABSENT AND ITS ABSENCE IS AG-116. The pair
 * used to be here; taking it out of this list is what makes the exhaustive
 * complement below assert that the machine now REFUSES it.
 */
const ADMITTED: readonly [AgendaEntryStatus, AgendaTransitionTarget][] = [
  ['BOOKED', 'CONFIRMED'],
  ['BOOKED', 'CHECKED_IN'],
  ['BOOKED', 'CANCELLED'],
  ['BOOKED', 'NO_SHOW'],
  ['BOOKED', 'ENTERED_IN_ERROR'],
  ['CONFIRMED', 'CHECKED_IN'],
  ['CONFIRMED', 'CANCELLED'],
  ['CONFIRMED', 'NO_SHOW'],
  ['CONFIRMED', 'ENTERED_IN_ERROR'],
  ['CHECKED_IN', 'IN_PROGRESS'],
  ['CHECKED_IN', 'CANCELLED'],
  ['CHECKED_IN', 'LEFT_WITHOUT_BEING_SEEN'],
  ['IN_PROGRESS', 'FULFILLED'],
];

const isAdmitted = (
  from: AgendaEntryStatus,
  to: AgendaTransitionTarget,
): boolean => ADMITTED.some(([f, t]) => f === from && t === to);

describe('the appointment status machine', () => {
  it('AG-040 admits every pair the table of SPEC §5 lists', () => {
    for (const [from, to] of ADMITTED) {
      expect(() => assertTransition('APPOINTMENT', from, to)).not.toThrow();
    }
  });

  it('AG-040 refuses every pair the table does not list, naming both ends', () => {
    for (const from of STATES) {
      for (const to of TARGETS) {
        if (isAdmitted(from, to)) continue;

        const rejection = (() => {
          try {
            assertTransition('APPOINTMENT', from, to);
            return undefined;
          } catch (error) {
            return error;
          }
        })();

        expect(rejection).toBeInstanceOf(InvalidAgendaTransitionError);
        expect((rejection as InvalidAgendaTransitionError).params).toEqual({
          from,
          to,
        });
      }
    }
  });

  it('AG-040 refuses everything out of FULFILLED, CANCELLED, NO_SHOW and BLOCKED: they are terminal', () => {
    for (const from of [
      'FULFILLED',
      'CANCELLED',
      'NO_SHOW',
      'BLOCKED',
    ] as const) {
      for (const to of TARGETS) {
        expect(() => assertTransition('APPOINTMENT', from, to)).toThrow(
          InvalidAgendaTransitionError,
        );
      }
    }
  });

  it('AG-046 refuses every appointment transition on a BLOCK, whatever its status', () => {
    // A block admits BOOKED, BLOCKED and CANCELLED as STORED states (the
    // database CHECK), but the six appointment targets all say something
    // about a patient a block does not have — even the pairs the table
    // would admit for an appointment.
    for (const from of ['BOOKED', 'BLOCKED', 'CANCELLED'] as const) {
      for (const to of TARGETS) {
        expect(() => assertTransition('BLOCK', from, to)).toThrow(
          InvalidAgendaTransitionError,
        );
      }
    }
  });

  it('AG-040 names the current state in Spanish in the refusal', () => {
    const rejection = (() => {
      try {
        assertTransition('APPOINTMENT', 'FULFILLED', 'CANCELLED');
        return undefined;
      } catch (error) {
        return error;
      }
    })();

    expect((rejection as InvalidAgendaTransitionError).userTitle).toContain(
      'Atendida',
    );
  });
});

describe('the no-show clock rule', () => {
  const startsAt = new Date('2026-09-14T13:00:00Z');

  it('AG-043 refuses a no-show before the appointment starts', () => {
    expect(() =>
      assertNoShowNotBeforeStart(startsAt, new Date('2026-09-14T12:59:59Z')),
    ).toThrow(NoShowBeforeStartError);
  });

  it('AG-043 admits a no-show at the exact start instant', () => {
    // At 08:00 the appointment has begun: from here on the absence is real.
    expect(() =>
      assertNoShowNotBeforeStart(startsAt, new Date('2026-09-14T13:00:00Z')),
    ).not.toThrow();
  });

  it('AG-043 admits a no-show after the start', () => {
    expect(() =>
      assertNoShowNotBeforeStart(startsAt, new Date('2026-09-14T13:20:00Z')),
    ).not.toThrow();
  });
});

/**
 * AG-173 (D-153.6). The day is the clinic's, derived from today's clock and
 * never typed: the case that matters is the evening, when Guayaquil is still
 * on the appointment's day and UTC already moved to the next.
 */
describe('AG-173 the arrival belongs to the appointment day', () => {
  const today = clinicalDateOf(new Date());
  const at = (date: typeof today, hhmm: string) =>
    atWallClock(date, WallClockTime.parse(hhmm));

  it('AG-173 admits the arrival on the appointment day, also at 19:30 in Guayaquil (already tomorrow in UTC)', () => {
    const startsAt = at(today, '18:00');
    const now = at(today, '19:30');
    // Control: in UTC the two instants fall on DIFFERENT days (23:00Z and
    // 00:30Z), so a UTC comparison would refuse what Guayaquil admits.
    expect(now.toISOString().slice(0, 10)).not.toBe(
      startsAt.toISOString().slice(0, 10),
    );
    expect(() => assertArrivalOnAppointmentDay(startsAt, now)).not.toThrow();
  });

  it('AG-173 refuses the arrival on an appointment of another day, before or after', () => {
    const now = at(today, '10:00');
    expect(() =>
      assertArrivalOnAppointmentDay(at(addDays(today, 1), '08:00'), now),
    ).toThrow(ArrivalNotOnAppointmentDayError);
    expect(() =>
      assertArrivalOnAppointmentDay(at(addDays(today, -1), '18:00'), now),
    ).toThrow(ArrivalNotOnAppointmentDayError);
  });
});

/**
 * AG-173 enmendado (D-170 §5). An arrival called an emergency on another
 * day's appointment moves it to today instead of being refused.
 */
describe('AG-173 the emergency moves the appointment of another day to today', () => {
  const today = clinicalDateOf(new Date());
  const at = (date: typeof today, hhmm: string) =>
    atWallClock(date, WallClockTime.parse(hhmm));
  const userId = 'user-1';

  it("AG-173 moves tomorrow's appointment to the minute of the arrival, keeping its length, off the calendar and stamped", () => {
    const startsAt = at(addDays(today, 1), '09:00');
    const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
    // 10:07:42 — the move starts on the minute, not on the second.
    const now = new Date(at(today, '10:07').getTime() + 42_000);

    const move = planArrivalDay({ startsAt, endsAt }, now, true, userId);

    expect(move).toEqual({
      startsAt: at(today, '10:07'),
      endsAt: at(today, '10:37'),
      blocksCalendar: false,
      overbookingAuthorisedById: null,
      overbookingReason: null,
      emergencyMovedAt: now,
      editedById: userId,
      editedAt: now,
    });
  });

  it("AG-173 moves yesterday's appointment too, and moves nothing on the appointment day", () => {
    const now = at(today, '10:00');
    const yesterday = at(addDays(today, -1), '18:00');
    expect(
      planArrivalDay(
        {
          startsAt: yesterday,
          endsAt: new Date(yesterday.getTime() + 20 * 60_000),
        },
        now,
        true,
        userId,
      )?.startsAt,
    ).toEqual(now);
    // Control: today's appointment, even called an emergency, stays put.
    const sameDay = at(today, '08:00');
    expect(
      planArrivalDay(
        {
          startsAt: sameDay,
          endsAt: new Date(sameDay.getTime() + 20 * 60_000),
        },
        now,
        true,
        userId,
      ),
    ).toBeNull();
  });

  it('AG-173 still refuses an ordinary arrival on another day', () => {
    const startsAt = at(addDays(today, 1), '09:00');
    expect(() =>
      planArrivalDay(
        { startsAt, endsAt: new Date(startsAt.getTime() + 20 * 60_000) },
        at(today, '10:00'),
        false,
        userId,
      ),
    ).toThrow(ArrivalNotOnAppointmentDayError);
  });
});

describe('the effects of each arrival', () => {
  const now = new Date('2026-09-14T13:05:00Z');

  it('AG-041, AG-127 stamp the arrival instant and the only typed subject status', () => {
    // The two are ONE fact — the person crossed the door — and `ARRIVED` is
    // the single value AG-122 lets anybody type, because it is the only one
    // that leaves no other trace in the system.
    expect(effectsOf('CHECKED_IN', now)).toEqual({
      checkedInAt: now,
      subjectStatus: 'ARRIVED',
      subjectStatusAt: now,
    });
  });

  it('AG-116 releases the slot and marks the patient DEPARTED', () => {
    // The hour is empty in fact (AG-042's reasoning), and AG-127 closes the
    // one outcome that would otherwise strand somebody on the board forever:
    // whoever left without being seen never passes the cashier.
    expect(effectsOf('LEFT_WITHOUT_BEING_SEEN', now)).toEqual({
      releasedAt: now,
      // Its OWN instant since `20260820121023_agenda_outcomes_and_board`, and
      // the database now refuses the status without it: AG-140 filters this
      // outcome by date over `agenda_entry`, like its three neighbours, and
      // making it alone join against the trail would have made the metric a
      // different query for an asymmetry that answers nothing.
      leftWithoutBeingSeenAt: now,
      subjectStatus: 'DEPARTED',
      subjectStatusAt: now,
    });
  });

  it('AG-117 releases the slot and stamps nothing that belongs to an annulment', () => {
    // `cancelled_at` is what says «se anuló una cita que existía»; this says
    // the recorded fact never happened, and one column for both acts would
    // make the row unable to answer which of the two occurred. Hence its own
    // instant — and, one layer up, its own reason column too.
    expect(effectsOf('ENTERED_IN_ERROR', now)).toEqual({
      releasedAt: now,
      enteredInErrorAt: now,
    });
  });

  it('AG-042 stamps the no-show and releases the slot in the same stroke', () => {
    // `releasedAt` is the predicate of the EXCLUDE constraints: setting it
    // IS what lets the same slot be booked again.
    expect(effectsOf('NO_SHOW', now)).toEqual({
      noShowAt: now,
      releasedAt: now,
    });
  });

  it('AG-044 stamps the annulment and releases the slot', () => {
    expect(effectsOf('CANCELLED', now)).toEqual({
      cancelledAt: now,
      releasedAt: now,
    });
  });

  it('AG-004 stamps no column for CONFIRMED, IN_PROGRESS or FULFILLED: the history row is their record', () => {
    expect(effectsOf('CONFIRMED', now)).toEqual({});
    expect(effectsOf('IN_PROGRESS', now)).toEqual({});
    expect(effectsOf('FULFILLED', now)).toEqual({});
  });
});

describe('deshacer un bloqueo (AG-114)', () => {
  const now = new Date('2026-09-14T13:05:00Z');

  const readOf = (overrides: Partial<TransitionRead> = {}): TransitionRead => ({
    id: 'entry-1',
    kind: 'BLOCK',
    status: 'BLOCKED',
    startsAt: new Date('2026-09-14T13:00:00Z'),
    endsAt: new Date(now.getTime() + 15 * 60_000),
    releasedAt: null,
    noShowAt: null,
    checkedInAt: null,
    emergencyFlagged: false,
    walkIn: false,
    alreadyAdmittedLate: false,
    statusBeforeNoShow: null,
    hasEncounter: false,
    encounterHasClinicalAct: false,
    encounterInProgress: false,
    ...overrides,
  });

  it('AG-114 releases the interval and never deletes: `releasedAt` is the effect', () => {
    // `blocks_calendar AND released_at IS NULL` is the predicate of both
    // EXCLUDE constraints, so stamping it IS what gives the hour back.
    expect(planBlockRelease(readOf(), now)).toEqual({
      to: 'CANCELLED',
      effects: { cancelledAt: now, releasedAt: now },
    });
  });

  it('AG-114 refuses a block that was already released', () => {
    expect(() =>
      planBlockRelease(
        readOf({ status: 'CANCELLED', releasedAt: new Date() }),
        now,
      ),
    ).toThrow(InvalidAgendaTransitionError);
  });

  it('AG-114 refuses an appointment exactly like a missing entry', () => {
    // The route addresses `blocks/:id`. Telling an appointment apart there
    // would confirm foreign entries to whoever guesses identifiers (AG-071).
    expect(() =>
      planBlockRelease(readOf({ kind: 'APPOINTMENT', status: 'BOOKED' }), now),
    ).toThrow(AgendaEntryNotFoundError);
  });
});

describe('volver a cerrar un bloqueo quitado (AG-154)', () => {
  const readOf = (overrides: Partial<TransitionRead> = {}): TransitionRead => ({
    id: 'entry-1',
    kind: 'BLOCK',
    status: 'CANCELLED',
    startsAt: new Date(),
    endsAt: new Date(),
    releasedAt: new Date(),
    noShowAt: null,
    checkedInAt: null,
    emergencyFlagged: false,
    walkIn: false,
    alreadyAdmittedLate: false,
    statusBeforeNoShow: null,
    hasEncounter: false,
    encounterHasClinicalAct: false,
    encounterInProgress: false,
    ...overrides,
  });

  it('AG-154 deshace la liberación: vuelve a BLOCKED y borra los dos sellos', () => {
    // `released_at IS NULL` is the EXCLUDE predicate again, so the database
    // is who decides whether the hour is still free.
    expect(planBlockRestore(readOf())).toEqual({
      to: 'BLOCKED',
      effects: { cancelledAt: null, releasedAt: null },
    });
  });

  it('AG-154 refuses a block that is still closing the calendar', () => {
    expect(() =>
      planBlockRestore(readOf({ status: 'BLOCKED', releasedAt: null })),
    ).toThrow(InvalidAgendaTransitionError);
  });

  it('AG-154 refuses an appointment exactly like a missing entry', () => {
    expect(() => planBlockRestore(readOf({ kind: 'APPOINTMENT' }))).toThrow(
      AgendaEntryNotFoundError,
    );
  });
});

describe('la atención manda sobre la cita (AG-045, AG-148)', () => {
  const now = new Date();

  const readOf = (overrides: Partial<TransitionRead> = {}): TransitionRead => ({
    id: 'entry-1',
    kind: 'APPOINTMENT',
    status: 'CHECKED_IN',
    startsAt: now,
    endsAt: now,
    releasedAt: null,
    noShowAt: null,
    checkedInAt: null,
    emergencyFlagged: false,
    walkIn: false,
    alreadyAdmittedLate: false,
    statusBeforeNoShow: null,
    hasEncounter: true,
    encounterHasClinicalAct: true,
    encounterInProgress: true,
    ...overrides,
  });

  it.each(['CANCELLED', 'NO_SHOW', 'ENTERED_IN_ERROR'] as const)(
    'AG-045 refuses %s on an appointment with a live attention',
    (to) => {
      expect(() =>
        planAttentionEffect(
          readOf({ encounterHasClinicalAct: false }),
          to,
          undefined,
          now,
        ),
      ).toThrow(AgendaEntryHasEncounterError);
    },
  );

  it('AG-045 refuses «se fue sin ser atendido» once the note is open: there was a consultation (D-076)', () => {
    expect(() =>
      planAttentionEffect(readOf(), 'LEFT_WITHOUT_BEING_SEEN', undefined, now),
    ).toThrow(AgendaEntryHasEncounterError);
  });

  it('AG-148 admits «se fue sin ser atendido» with the attention open and no note, and interrupts the attention', () => {
    expect(
      planAttentionEffect(
        readOf({ encounterHasClinicalAct: false }),
        'LEFT_WITHOUT_BEING_SEEN',
        '  Se cansó de esperar ',
        now,
      ),
    ).toEqual({ reason: 'Se cansó de esperar', at: now });
  });

  it('AG-148 writes the fact itself as the reason when reception gave none (EN-129 demands one)', () => {
    expect(
      planAttentionEffect(
        readOf({ encounterHasClinicalAct: false }),
        'LEFT_WITHOUT_BEING_SEEN',
        '   ',
        now,
      ),
    ).toEqual({ reason: 'Se fue sin ser atendido', at: now });
  });

  it('AG-148 does not interrupt again an attention already interrupted: its record stays as written', () => {
    expect(
      planAttentionEffect(
        readOf({ encounterHasClinicalAct: false, encounterInProgress: false }),
        'LEFT_WITHOUT_BEING_SEEN',
        'Se cansó de esperar',
        now,
      ),
    ).toBeUndefined();
  });

  it('AG-045 lets an appointment without a live attention go anywhere the table admits', () => {
    for (const to of ['CANCELLED', 'LEFT_WITHOUT_BEING_SEEN'] as const) {
      expect(
        planAttentionEffect(
          readOf({ hasEncounter: false, encounterHasClinicalAct: false }),
          to,
          undefined,
          now,
        ),
      ).toBeUndefined();
    }
  });

  it('AG-045 still lets an attended appointment move forward once the attention ended', () => {
    expect(
      planAttentionEffect(
        readOf({ encounterInProgress: false }),
        'FULFILLED',
        undefined,
        now,
      ),
    ).toBeUndefined();
  });

  it('AG-153 refuses «Marcar atendida» while the attention is still in progress (D-099 §3)', () => {
    expect(() =>
      planAttentionEffect(
        readOf({ encounterInProgress: true }),
        'FULFILLED',
        undefined,
        now,
      ),
    ).toThrow(AttentionStillInProgressError);
  });
});

describe('AG-175 enmendado, AG-182 the transitions that change the emergency notices', () => {
  it('AG-182 an arrival called an emergency touches them, an ordinary one does not', () => {
    expect(transitionTouchesNotices('CHECKED_IN', true)).toBe(true);
    expect(transitionTouchesNotices('CHECKED_IN', false)).toBe(false);
    expect(transitionTouchesNotices('CHECKED_IN', undefined)).toBe(false);
  });

  it('AG-175 leaving the building touches them, whatever the emergency says', () => {
    for (const to of [
      'FULFILLED',
      'CANCELLED',
      'LEFT_WITHOUT_BEING_SEEN',
    ] as const) {
      expect(transitionTouchesNotices(to, undefined)).toBe(true);
      expect(transitionTouchesNotices(to, false)).toBe(true);
    }
  });

  it('AG-175 the patient still in the building leaves them as they are', () => {
    for (const to of [
      'CONFIRMED',
      'IN_PROGRESS',
      'NO_SHOW',
      'ENTERED_IN_ERROR',
    ] as const) {
      expect(transitionTouchesNotices(to, true)).toBe(false);
    }
  });
});

describe('lo que la atención marca en la cita (AG-215)', () => {
  // Any instant: the planner only stamps it, never compares it.
  const now = new Date();

  it('AG-215 the status route still refuses IN_PROGRESS → CHECKED_IN: only the attention takes the step back', () => {
    expect(() =>
      assertTransition('APPOINTMENT', 'IN_PROGRESS', 'CHECKED_IN'),
    ).toThrow(InvalidAgendaTransitionError);
  });

  it('AG-147, AG-215 an annulled attention sends an appointment in attendance back to the room, ARRIVED', () => {
    expect(planAttentionSteps('ANNULLED', 'IN_PROGRESS', null, now)).toEqual({
      steps: [
        {
          from: 'IN_PROGRESS',
          to: 'CHECKED_IN',
          effects: { subjectStatus: 'ARRIVED', subjectStatusAt: now },
          historyNote: 'Atención anulada',
        },
      ],
      subjectOnly: undefined,
    });
  });

  it('AG-147 an annulled attention of an appointment still CHECKED_IN only puts the patient back to ARRIVED, with no history row', () => {
    expect(
      planAttentionSteps('ANNULLED', 'CHECKED_IN', 'RECEIVING_CARE', now),
    ).toEqual({
      steps: [],
      subjectOnly: { subjectStatus: 'ARRIVED', subjectStatusAt: now },
    });
  });

  it('AG-147 an annulment leaves an appointment already closed alone', () => {
    for (const status of ['FULFILLED', 'BOOKED', 'CONFIRMED'] as const) {
      expect(planAttentionSteps('ANNULLED', status, null, now)).toEqual({
        steps: [],
        subjectOnly: undefined,
      });
    }
  });

  it('AG-146 the opened note moves only a CHECKED_IN appointment into attendance', () => {
    expect(
      planAttentionSteps('STARTED', 'CHECKED_IN', 'ARRIVED', now).steps,
    ).toEqual([
      {
        from: 'CHECKED_IN',
        to: 'IN_PROGRESS',
        effects: {},
        historyNote: undefined,
      },
    ]);
    for (const status of [
      'BOOKED',
      'CONFIRMED',
      'IN_PROGRESS',
      'FULFILLED',
    ] as const) {
      expect(planAttentionSteps('STARTED', status, null, now).steps).toEqual(
        [],
      );
    }
  });

  it('AG-149 an interruption with a clinical act ends attended, through IN_PROGRESS when it was CHECKED_IN', () => {
    const attended = {
      from: 'IN_PROGRESS',
      to: 'FULFILLED',
      effects: { subjectStatus: 'DEPARTED', subjectStatusAt: now },
      historyNote: 'Atención interrumpida',
    };
    expect(
      planAttentionSteps('ENDED_ATTENDED', 'IN_PROGRESS', null, now).steps,
    ).toEqual([attended]);
    expect(
      planAttentionSteps('ENDED_ATTENDED', 'CHECKED_IN', null, now).steps,
    ).toEqual([
      {
        from: 'CHECKED_IN',
        to: 'IN_PROGRESS',
        effects: { subjectStatus: 'RECEIVING_CARE', subjectStatusAt: now },
        historyNote: 'Atención interrumpida',
      },
      attended,
    ]);
  });

  it('AG-149, D-099 §2 an interruption with no clinical act goes back by CHECKED_IN to «se fue sin ser atendido», slot released', () => {
    const left = {
      from: 'CHECKED_IN',
      to: 'LEFT_WITHOUT_BEING_SEEN',
      effects: {
        subjectStatus: 'DEPARTED',
        subjectStatusAt: now,
        releasedAt: now,
        leftWithoutBeingSeenAt: now,
      },
      historyNote: 'Atención interrumpida',
    };
    expect(
      planAttentionSteps('ENDED_UNATTENDED', 'IN_PROGRESS', null, now).steps,
    ).toEqual([
      {
        from: 'IN_PROGRESS',
        to: 'CHECKED_IN',
        effects: { subjectStatus: 'ARRIVED', subjectStatusAt: now },
        historyNote: 'Atención interrumpida',
      },
      left,
    ]);
    expect(
      planAttentionSteps('ENDED_UNATTENDED', 'CHECKED_IN', null, now).steps,
    ).toEqual([left]);
  });

  it("AG-149 an interruption leaves any other status alone: closed is not the agenda's to reopen", () => {
    for (const fact of ['ENDED_ATTENDED', 'ENDED_UNATTENDED'] as const) {
      for (const status of [
        'BOOKED',
        'FULFILLED',
        'LEFT_WITHOUT_BEING_SEEN',
        'CANCELLED',
      ] as const) {
        expect(planAttentionSteps(fact, status, null, now).steps).toEqual([]);
      }
    }
  });

  it('AG-124 suspending and resuming move only the patient axis, and only from the attention itself', () => {
    expect(
      planAttentionSteps('HELD', 'IN_PROGRESS', 'RECEIVING_CARE', now),
    ).toEqual({
      steps: [],
      subjectOnly: { subjectStatus: 'ON_LEAVE', subjectStatusAt: now },
    });
    expect(
      planAttentionSteps('HELD', 'CHECKED_IN', 'ARRIVED', now).subjectOnly,
    ).toBeUndefined();
    expect(
      planAttentionSteps('RESUMED', 'IN_PROGRESS', 'ON_LEAVE', now).subjectOnly,
    ).toEqual({
      subjectStatus: 'RECEIVING_CARE',
      subjectStatusAt: now,
    });
    expect(
      planAttentionSteps('RESUMED', 'IN_PROGRESS', 'DEPARTED', now).subjectOnly,
    ).toBeUndefined();
  });

  it('AG-215 every step the attention plans is a pair of the attention table', () => {
    const facts = [
      'STARTED',
      'ENDED_ATTENDED',
      'ENDED_UNATTENDED',
      'ANNULLED',
      'HELD',
      'RESUMED',
    ] as const;
    for (const fact of facts) {
      for (const status of STATES) {
        for (const step of planAttentionSteps(fact, status, null, now).steps) {
          expect(() => assertAttentionStep(step.from, step.to)).not.toThrow();
        }
      }
    }
    expect(() =>
      assertAttentionStep('IN_PROGRESS', 'CHECKED_IN'),
    ).not.toThrow();
    expect(() => assertAttentionStep('FULFILLED', 'CHECKED_IN')).toThrow(
      InvalidAgendaTransitionError,
    );
    expect(() => assertAttentionStep('CHECKED_IN', 'NO_SHOW')).toThrow(
      InvalidAgendaTransitionError,
    );
  });
});
