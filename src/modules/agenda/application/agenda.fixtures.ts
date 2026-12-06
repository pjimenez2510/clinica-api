import { vi } from 'vitest';
import type { PinoLogger } from 'nestjs-pino';

import type { LateArrivalRow } from '../domain/late-arrival-metric';

import {
  WallClockTime,
  parseClinicalDate,
} from '../../../shared/domain/clinic-time';
import type {
  AgendaEntryView,
  AgendaRepository,
  AuthoriserPermissionsQuery,
  BlockingAppointment,
  BlockingAppointmentsQuery,
  NewBlock,
  NoShowCountRow,
  NoShowCountsQuery,
  OverbookingCountQuery,
  PatientSubjectStatus,
  AvailabilityContext,
  AvailabilityContextQuery,
  DailyAgendaQuery,
  DurationSourcesQuery,
  HolidayQuery,
  NewBooking,
  PatientBookingStatus,
  AgendaEntryVersion,
  EditCommand,
  EditRead,
  EntryEdit,
  ScheduleContext,
  ScheduleContextQuery,
  StatusChange,
  StoredDurationSources,
  StoredSiteParameters,
  SubjectStatusCommand,
  SubjectStatusRead,
  TransitionCommand,
  TransitionRead,
  NewWalkIn,
  OnDutyPractitioner,
  SameDayAppointment,
  TriageAssignment,
  TriageRead,
} from '../domain/agenda.repository';
import type { Holiday } from '../domain/holiday-calendar';
import type {
  AgendaOccupancy,
  ScheduleRule,
} from '../domain/slot-availability';
import type { PresenceEntry } from '../domain/overbooking-policy';
import type { Requester } from '../../../shared/kernel/requester';
import type { LiveEventBus } from '../../../shared/events/live-event-bus';
import type { LiveEvent } from '../../../shared/events/live-event';
import type { EmergencyAlertService } from './emergency-alert.service';
/**
 * The doubles every spec of the agenda's application layer shares: one
 * repository double that records what each use case asked of the port, the
 * logger, the post-commit effects, and the fixed Monday every case is pinned
 * to. Split out of `agenda.service.spec.ts` with the service (audit A11).
 *
 * WHAT IS NOT TESTED WITH THEM, and it is the important half: nothing about
 * overlapping appointments. That rule is two `EXCLUDE USING gist` constraints,
 * and a double that returns whatever we programmed cannot prove one exists.
 * It is exercised in `test/integration/agenda-overlap.spec.ts` against a real
 * PostgreSQL. What IS here is what the services decide on their own: the day
 * boundaries in Ecuador, the merged chart, the booking channel and who booked.
 */

export const SITE = '00000000-0000-4000-8000-000000000001';
export const PRACTITIONER = '00000000-0000-4000-8000-000000000002';
export const PATIENT = '00000000-0000-4000-8000-000000000003';
export const USER = '00000000-0000-4000-8000-000000000004';
export const ROOM = '00000000-0000-4000-8000-000000000005';
export const OTHER_SITE = '00000000-0000-4000-8000-000000000006';
/** SP-028: an active consultation service (ADR-013). */
export const SERVICE = '00000000-0000-4000-8000-000000000007';
/** AG-101, AG-103: quien AUTORIZA el sobrecupo, que nunca es `USER`. */
export const DOCTOR_USER = '00000000-0000-4000-8000-000000000008';
/** AG-115: the practitioner an appointment can be MOVED TO. */
export const OTHER_PRACTITIONER = '00000000-0000-4000-8000-000000000009';
/** AG-162: the patient an appointment is corrected TO. */
export const OTHER_PATIENT = '00000000-0000-4000-8000-00000000000b';

export const REQUESTER: Requester = { userId: USER };

/**
 * A Monday. The rule below applies to it. These dates are the frozen clock of
 * the agenda's unit tests (`pinClock`), not a moment the tests depend on
 * being in the future.
 */
export const DATE = parseClinicalDate('2026-09-14'); // fecha-fija: reloj congelado

export const RULE = {
  id: 'rule-1',
  practitionerId: PRACTITIONER,
  siteId: SITE,
  serviceTypeConceptId: null,
  weekday: 1,
  startTime: WallClockTime.parse('08:00'),
  endTime: WallClockTime.parse('12:00'),
  validFrom: parseClinicalDate('2026-01-01'), // fecha-fija: reloj congelado
  validTo: null,
  active: true,
};

/** 08:00 in Guayaquil on that Monday: the first slot boundary of the rule. */
export const EIGHT = new Date('2026-09-14T13:00:00Z'); // fecha-fija: reloj congelado
export const EIGHT_TWENTY = new Date('2026-09-14T13:20:00Z'); // fecha-fija: reloj congelado

/**
 * The service reads "now" with `new Date()` (the domain owns no clock), so a
 * test that depends on it pins that clock instead of the host's real hour:
 * otherwise the result changes with the day of the week or the year it runs.
 */
export function pinClock(at: Date): void {
  vi.useFakeTimers({ toFake: ['Date'], now: at });
}

export function anEntry(
  overrides: Partial<AgendaEntryView> = {},
): AgendaEntryView {
  return {
    id: 'entry-1',
    kind: 'APPOINTMENT',
    siteId: SITE,
    practitionerId: PRACTITIONER,
    roomId: null,
    patientId: PATIENT,
    patientName: 'Guamán, María',
    startsAt: EIGHT,
    endsAt: EIGHT_TWENTY,
    status: 'BOOKED',
    blocksCalendar: true,
    // AG-035, AG-036: an ordinary appointment carries no exception, and
    // `agenda_entry_overbooking_coherence` guarantees the pairing.
    overbookingReason: null,
    overbookingAuthorisedById: null,
    releasedAt: null,
    // AG-041, AG-118, AG-121, AG-128: an appointment nobody has arrived for
    // has no arrival instant, no patient-axis state and no emergency call.
    checkedInAt: null,
    subjectStatus: null,
    subjectStatusAt: null,
    emergencyAssessedAt: null,
    emergencyFlaggedAt: null,
    bookingChannel: 'PHONE',
    serviceId: null,
    createdById: USER,
    // AG-051: an appointment booked directly and never moved.
    rescheduledFromId: null,
    rescheduledToId: null,
    attention: null,
    lateAdmission: null,
    emergencyMovedAt: null,
    walkInAt: null,
    triageLevel: null,
    triageLevelAt: null,
    emergencyAlerts: [],
    ...overrides,
  };
}

/** The same appointment, reduced to what availability reads of it. */
export function anOccupancy(
  overrides: Partial<AgendaOccupancy> = {},
): AgendaOccupancy {
  return {
    id: 'entry-1',
    practitionerId: PRACTITIONER,
    siteId: SITE,
    startsAt: EIGHT,
    endsAt: EIGHT_TWENTY,
    blocksCalendar: true,
    releasedAt: null,
    ...overrides,
  };
}

export interface Recorded {
  daily: DailyAgendaQuery[];
  /** AG-080, AG-081: the scope and the window the metric asked storage for. */
  noShowQueries: NoShowCountsQuery[];
  lateArrivalQueries: NoShowCountsQuery[];
  context: ScheduleContextQuery[];
  availability: AvailabilityContextQuery[];
  rooms: string[];
  /**
   * AG-110: what the booking path asked the calendar, and HOW MANY BOOKINGS
   * had been written by then.
   *
   * The counter is the requirement's «sobre lo que se guardó»: without it the
   * assertion passes just as well when the calendar is read before the insert,
   * because the query is the same either way. Zero means the warning describes
   * an appointment that does not exist yet.
   */
  holidayQueries: (HolidayQuery & { bookedSoFar: number })[];
  /** SP-023: which practitioner·type the proposal asked storage about. */
  durationSources: DurationSourcesQuery[];
  /** SP-028: which services were asked whether they are active consultations. */
  consultationQueries: string[];
  booked: NewBooking[];
  /** AG-037: the blocks written, and AG-038 what was asked before writing. */
  blocked: NewBlock[];
  blockingQueries: BlockingAppointmentsQuery[];
  /** AG-100, AG-101: the two questions an overbooking asks storage. */
  overbookingCounts: OverbookingCountQuery[];
  authoriserQueries: AuthoriserPermissionsQuery[];
  transitions: { command: TransitionCommand; change: StatusChange }[];
  /**
   * AG-122 to AG-127: the derived movements of the PATIENT axis, and the
   * state the policy decided for each documented fact.
   */
  subjectStatusChanges: {
    command: SubjectStatusCommand;
    to: PatientSubjectStatus;
  }[];
  /**
   * AG-052: what the ONE atomic port call was told, and nothing about the
   * order of two calls — because there must not be two. `transitions` and
   * `booked` staying empty during a reschedule is the assertion.
   */
  edits: { command: EditCommand; edit: EntryEdit }[];
  /** AG-190: the walk-ins written, with the arrival their closure decided. */
  walkIns: { walkIn: NewWalkIn; change: StatusChange }[];
  /** AG-193: what each colour request wrote; `null` is «nothing». */
  triages: (TriageAssignment | null)[];
}

/** The row `transition` hands the service's policy, as the adapter would. */
export function aTransitionRead(
  overrides: Partial<TransitionRead> = {},
): TransitionRead {
  return {
    id: 'entry-1',
    kind: 'APPOINTMENT',
    status: 'BOOKED',
    startsAt: EIGHT,
    endsAt: new Date(EIGHT.getTime() + 20 * 60_000),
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
  };
}

/** The row `editEntry` hands the edit policy, as the adapter would. */
export function anEditRead(overrides: Partial<EditRead> = {}): EditRead {
  return {
    id: 'entry-1',
    kind: 'APPOINTMENT',
    status: 'BOOKED',
    releasedAt: null,
    emergencyAssessedAt: null,
    emergencyAssessedById: null,
    emergencyFlaggedAt: null,
    hasEncounter: false,
    fromWaitlist: false,
    walkIn: false,
    ...overrides,
  };
}

/** The row `recordSubjectStatus` hands the policy, as the adapter would. */
export function aSubjectStatusRead(
  overrides: Partial<SubjectStatusRead> = {},
): SubjectStatusRead {
  return {
    id: 'entry-1',
    kind: 'APPOINTMENT',
    status: 'CHECKED_IN',
    // AG-127: the check-in effect wrote it, which is what makes the axis
    // movable at all.
    subjectStatus: 'ARRIVED',
    ...overrides,
  };
}

export function repositoryDouble(
  overrides: {
    entries?: AgendaEntryView[];
    patient?: PatientBookingStatus | null;
    context?: ScheduleContext;
    /**
     * PARTIAL, so a case that is not about holidays says nothing about them
     * and still gets a context that states what was read of the catalogue —
     * which `AvailabilityContext` requires and AG-093 is the reason for.
     */
    availability?: Partial<AvailabilityContext>;
    roomSiteId?: string | null;
    transitionRead?: TransitionRead;
    /** AG-193: the row the colour policy reads; waiting and uncoloured by default. */
    triageRead?: TriageRead;
    /** AG-192: who is on duty at the site now. */
    onDuty?: OnDutyPractitioner[];
    /** AG-203: the patient's live appointments of the day at the site. */
    sameDay?: SameDayAppointment[];
    /** AG-125, AG-127: the row the patient-axis policy judges. */
    subjectStatusRead?: SubjectStatusRead;
    /** AG-050: the entry an edit reads before it decides, or `null`. */
    entry?: AgendaEntryView | null;
    /** AG-162: the row the edit policy judges inside the transaction. */
    editRead?: EditRead;
    /** AG-168: the versions storage answers. */
    versions?: AgendaEntryVersion[];
    /** AG-141: the arrivals storage answers. */
    lateArrivalRows?: LateArrivalRow[];
    /** AG-094, AG-095: what the site has stored, `null` when it has no row. */
    siteParameters?: StoredSiteParameters | null;
    /** AG-110: the rows of `holiday` the booked date could be closed by. */
    holidays?: Holiday[];
    /**
     * SP-023: what storage knows about the duration, or `null` for a service
     * type that does not exist. `undefined` means nothing was programmed and
     * the double answers as an empty catalogue would.
     */
    durationSources?: StoredDurationSources | null;
    /** SP-028: the active consultation services; `[SERVICE]` by default. */
    activeConsultations?: readonly string[];
    /** AG-101: what the NAMED AUTHORISER holds at the site. */
    authoriserPermissions?: readonly string[];
    /** AG-100: how many overbookings that practitioner already has that day. */
    overbookingCount?: number;
    /** AG-038: the appointments standing inside the interval to be blocked. */
    blockingAppointments?: readonly BlockingAppointment[];
    /** AG-151: where the practitioner is during the interval. */
    presence?: { entries: PresenceEntry[]; rulesElsewhere: ScheduleRule[] };
    /** AG-080: the counted cube the metric reduces. */
    noShowCounts?: readonly NoShowCountRow[];
  } = {},
): { repository: AgendaRepository; recorded: Recorded } {
  const recorded: Recorded = {
    daily: [],
    noShowQueries: [],
    lateArrivalQueries: [],
    context: [],
    availability: [],
    rooms: [],
    holidayQueries: [],
    durationSources: [],
    consultationQueries: [],
    booked: [],
    blocked: [],
    blockingQueries: [],
    overbookingCounts: [],
    authoriserQueries: [],
    transitions: [],
    subjectStatusChanges: [],
    edits: [],
    walkIns: [],
    triages: [],
  };

  const repository: AgendaRepository = {
    // Reference lists are pass-through reads with no policy in the service;
    // their behaviour is proven against the real database in integration.
    listSites: () => Promise.resolve([]),
    listSchedulablePractitioners: () => Promise.resolve([]),
    listNotBookingPractitioners: () => Promise.resolve([]),
    listConsultations: () => Promise.resolve([]),
    noShowCubes: (query) => {
      recorded.noShowQueries.push(query);
      return Promise.resolve({ counts: overrides.noShowCounts ?? [], series: [] }); // prettier-ignore
    },
    lateArrivalRows: (query) => {
      recorded.lateArrivalQueries.push(query);
      return Promise.resolve(overrides.lateArrivalRows ?? []);
    },
    dailyAgenda: (query) => {
      recorded.daily.push(query);
      return Promise.resolve(overrides.entries ?? []);
    },
    findPatientForBooking: () =>
      Promise.resolve(
        overrides.patient === undefined
          ? { id: PATIENT, mergedIntoMrn: null }
          : overrides.patient,
      ),
    roomSiteOf: (roomId) => {
      recorded.rooms.push(roomId);
      return Promise.resolve(
        overrides.roomSiteId === undefined ? SITE : overrides.roomSiteId,
      );
    },
    /**
     * AG-094. The default OPENS THE PAST on purpose, and it is not laziness.
     *
     * Every case in this file pins Monday 14 September 2026 so the weekly rule
     * that applies is deterministic, and a pinned date becomes a date in the
     * past the moment the calendar passes it — at which point AG-031 would
     * refuse forty bookings that are about the channel, the merged chart or
     * the log line. The window rule has tests of its own, pure ones with the
     * clock injected (`booking-policy.spec.ts`) and end-to-end ones against a
     * real database (`agenda-parameters.spec.ts`), so nothing is lost by
     * taking it out of the way here.
     */
    siteParametersFor: () =>
      Promise.resolve(
        overrides.siteParameters === undefined
          ? {
              minLeadMinutes: 0,
              maxLeadDays: 180,
              allowPastBooking: true,
              // D-021: the grid is the site's now. Twenty minutes is what
              // every case here used to read off the rule.
              slotAtomMinutes: 20,
              // E4, D-005: the overbooking is on out of the box, with the cap
              // of D-001 and the permission MEDICO and ADMIN carry.
              overbookingEnabled: true,
              overbookingCap: 2,
              overbookingPermission: 'agenda:overbook',
            }
          : overrides.siteParameters,
      ),
    /**
     * THE DEFAULT ANSWERS ABOUT WHOEVER WAS ASKED, which is what the real
     * adapter does and what AG-115 needs: a double hard-wired to `PRACTITIONER`
     * would refuse every move to another doctor with `OUTSIDE_SCHEDULE_RULE`
     * and hide whether the service asked about the right person at all.
     */
    scheduleContextFor: (query) => {
      recorded.context.push(query);
      return Promise.resolve(
        overrides.context ?? {
          practitioner: {
            practitionerId: query.practitionerId,
            schedulable: true,
            siteIds: [SITE],
            attendScopes: [null],
          },
          rules: [{ ...RULE, practitionerId: query.practitionerId }],
        },
      );
    },
    durationSourcesFor: (query) => {
      recorded.durationSources.push(query);
      return Promise.resolve(overrides.durationSources ?? null);
    },
    isActiveConsultation: (serviceId) => {
      recorded.consultationQueries.push(serviceId);
      return Promise.resolve(
        (overrides.activeConsultations ?? [SERVICE]).includes(serviceId),
      );
    },
    availabilityContextFor: (query) => {
      recorded.availability.push(query);
      return Promise.resolve({
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [RULE],
        entries: [],
        // AG-015, AG-093. The default is "no holiday, and the year IS loaded":
        // an empty `calendarYears` would make every case that ignores holidays
        // carry the warning of a catalogue nobody filled in.
        holidays: [],
        calendarYears: [2026],
        ...overrides.availability,
      });
    },
    /**
     * AG-110. Recorded as well as answered: WHEN it was asked is half the
     * requirement, and `recorded.booked` being empty at that moment is what
     * proves the warning describes a row that already exists.
     */
    holidaysFor: (query) => {
      recorded.holidayQueries.push({
        ...query,
        bookedSoFar: recorded.booked.length,
      });
      return Promise.resolve(overrides.holidays ?? []);
    },
    book: (booking) => {
      recorded.booked.push(booking);
      return Promise.resolve(
        anEntry({
          bookingChannel: booking.bookingChannel,
          createdById: booking.createdById,
          serviceId: booking.serviceId ?? null,
        }),
      );
    },
    blockAgenda: (block) => {
      recorded.blocked.push(block);
      return Promise.resolve(
        anEntry({
          id: 'block-1',
          kind: 'BLOCK',
          status: 'BLOCKED',
          patientId: null,
          patientName: null,
          bookingChannel: null,
          startsAt: block.startsAt,
          endsAt: block.endsAt,
          createdById: block.createdById,
        }),
      );
    },
    presenceOf: () =>
      Promise.resolve(
        overrides.presence ?? { entries: [], rulesElsewhere: [] },
      ),
    overbookingCount: (query) => {
      recorded.overbookingCounts.push(query);
      return Promise.resolve(overrides.overbookingCount ?? 0);
    },
    authoriserPermissions: (query) => {
      recorded.authoriserQueries.push(query);
      // The default is «this person may authorise»: the cases that are about
      // the reason, the switch or the cap would otherwise all die on AG-101.
      return Promise.resolve(
        overrides.authoriserPermissions ?? ['agenda:overbook'],
      );
    },
    blockingAppointments: (query) => {
      recorded.blockingQueries.push(query);
      return Promise.resolve(overrides.blockingAppointments ?? []);
    },
    // Like the real adapter: reads (here, the programmed row), hands it to
    // the policy, records what the policy decided, answers the updated row.
    // A policy that throws leaves nothing recorded, which is the assertion
    // half these tests make.
    transition: (command, decide) => {
      const read = overrides.transitionRead ?? aTransitionRead();
      const change = decide(read);
      recorded.transitions.push({ command, change });
      return Promise.resolve(
        anEntry({
          // The hour the entry was PROMISED, so AG-118's subtraction has the
          // same two operands the real row would give it.
          startsAt: read.startsAt,
          status: change.to,
          releasedAt: change.effects.releasedAt ?? null,
          // AG-118: the arrival instant the effects stamped, so the service
          // has something to subtract from `startsAt`.
          checkedInAt: change.effects.checkedInAt ?? null,
          subjectStatus: change.effects.subjectStatus ?? null,
          subjectStatusAt: change.effects.subjectStatusAt ?? null,
        }),
      );
    },
    /**
     * AG-122 to AG-127. Like the real adapter: reads, hands the row to the
     * policy, records the state it derived. A policy that throws records
     * nothing, which is what the AG-125 and AG-127 cases assert.
     */
    recordSubjectStatus: (command, decide) => {
      const to = decide(overrides.subjectStatusRead ?? aSubjectStatusRead());
      recorded.subjectStatusChanges.push({ command, to });
      return Promise.resolve(
        anEntry({ subjectStatus: to, subjectStatusAt: command.at }),
      );
    },
    findEntry: (query) =>
      Promise.resolve(
        overrides.entry === undefined
          ? anEntry({ id: query.entryId, siteId: query.siteId })
          : overrides.entry,
      ),
    editEntry: (command, decide) => {
      const edit = decide(overrides.editRead ?? anEditRead());
      recorded.edits.push({ command, edit });
      return Promise.resolve(
        anEntry({
          id: command.entryId,
          ...(edit.startsAt ? { startsAt: edit.startsAt } : {}),
          ...(edit.endsAt ? { endsAt: edit.endsAt } : {}),
        }),
      );
    },
    entryVersions: () => Promise.resolve(overrides.versions ?? []),
    /**
     * AG-190. Like the adapter: the row is born BOOKED and goes through the
     * arrival closure; what the closure decided is recorded.
     */
    registerWalkIn: (walkIn, arrive) => {
      const change = arrive(
        aTransitionRead({
          status: 'BOOKED',
          startsAt: walkIn.startsAt,
          endsAt: walkIn.endsAt,
          walkIn: true,
        }),
      );
      recorded.walkIns.push({ walkIn, change });
      return Promise.resolve(
        anEntry({
          startsAt: walkIn.startsAt,
          endsAt: walkIn.endsAt,
          status: change.to,
          walkInAt: walkIn.startsAt,
          triageLevel: change.triage?.level ?? null,
          triageLevelAt: change.triage?.at ?? null,
        }),
      );
    },
    assignTriage: (_command, decide) => {
      const read = overrides.triageRead ?? {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'ARRIVED',
        triageLevel: null,
      };
      const assignment = decide(read);
      recorded.triages.push(assignment);
      return Promise.resolve(
        anEntry({
          triageLevel: assignment?.level ?? read.triageLevel,
          triageLevelAt: assignment?.at ?? null,
        }),
      );
    },
    practitionersOnDuty: () => Promise.resolve(overrides.onDuty ?? []),
    sameDayAppointments: () => Promise.resolve(overrides.sameDay ?? []),
  };

  return { repository, recorded };
}

/** Enough of PinoLogger for the service, without booting NestJS. */
export function loggerDouble(): {
  logger: PinoLogger;
  lines: unknown[];
} {
  const lines: unknown[] = [];
  const logger = {
    setContext: () => undefined,
    info: (payload: unknown) => lines.push(payload),
    error: (payload: unknown) => lines.push(payload),
  };
  return {
    logger: logger as unknown as PinoLogger,
    lines,
  };
}

/**
 * AG-182, AG-199. What the use case says once a write committed: the entries
 * whose emergency notices it announced, and what it published on the bus.
 */
export function effectsDouble() {
  const announced: string[] = [];
  const published: LiveEvent[] = [];
  const alerts = {
    announcePendingOf: (entryId: string) => {
      announced.push(entryId);
      return Promise.resolve();
    },
  } as unknown as EmergencyAlertService;
  const bus = {
    publish: (event: LiveEvent) => {
      published.push(event);
    },
  } as unknown as LiveEventBus;
  return { alerts, bus, announced, published };
}

/** Every double a service of the agenda takes, built from one set of overrides. */
export function doublesWith(
  overrides: Parameters<typeof repositoryDouble>[0] = {},
) {
  const { repository, recorded } = repositoryDouble(overrides);
  const { logger, lines } = loggerDouble();
  const { alerts, bus, announced, published } = effectsDouble();
  return {
    repository,
    recorded,
    logger,
    lines,
    alerts,
    bus,
    announced,
    published,
  };
}

export const aBooking = (overrides: Record<string, unknown> = {}) => ({
  siteId: SITE,
  practitionerId: PRACTITIONER,
  patientId: PATIENT,
  startsAt: EIGHT,
  endsAt: EIGHT_TWENTY,
  bookingChannel: 'PHONE',
  ...overrides,
});

/** An hour after `EIGHT`: the slot an appointment is moved to. */
export const NINE = new Date(EIGHT.getTime() + 60 * 60_000);
export const NINE_TWENTY = new Date(EIGHT_TWENTY.getTime() + 60 * 60_000);

/** AG-050, AG-162. An edit of the SAME appointment. */
export const anEdit = (overrides: Record<string, unknown> = {}) => ({
  siteId: SITE,
  entryId: 'entry-1',
  startsAt: NINE,
  endsAt: NINE_TWENTY,
  ...overrides,
});
