import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LateArrivalRow } from '../domain/late-arrival-metric';

import { PatientMergedError } from '../../../shared/domain/errors/patient-merged.error';
import { ConsultationNotFoundError } from '../../../shared/domain/errors/master-data.errors';
import {
  BookingTooSoonError,
  InvalidBookingChannelError,
  InvalidSlotDurationError,
  OutsideScheduleRuleError,
  PractitionerCannotAttendAtSiteError,
  RoomNotInSiteError,
  SlotNotAlignedError,
  ArrivalNotOnAppointmentDayError,
  EmergencyCorrectionNeedsClinicalPermissionError,
  LateArrivalNotAuthorisedError,
  TriageNotWaitingError,
  TriageReasonRequiredError,
  PatientAlreadyWaitingError,
  PatientHasAppointmentTodayError,
  ReferralDateInFutureError,
} from '../domain/agenda.errors';
import {
  WallClockTime,
  addDays,
  clinicalDateOf,
  clinicalDayBounds,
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
import {
  AgendaEntryHasEncounterError,
  AgendaEntryNotFoundError,
  BlockOverlapsAppointmentsError,
  AgendaEntryNotEditableError,
  AppointmentFromWaitlistError,
  EmergencyAssessmentRequiredError,
  InvalidAgendaTransitionError,
  NoShowUndoExpiredError,
  NoShowBeforeStartError,
  SubjectStatusNotDerivableError,
  OverbookingLimitReachedError,
  OverbookingNotAllowedError,
  OverbookingNotAuthorisedError,
  SelfAuthorisationDeniedError,
} from '../domain/agenda.errors';
import type { Holiday } from '../domain/holiday-calendar';
import type {
  AgendaOccupancy,
  ScheduleRule,
} from '../domain/slot-availability';
import type { PresenceEntry } from '../domain/overbooking-policy';
import {
  AVAILABILITY_BATCH_CONCURRENCY,
  AgendaService,
} from './agenda.service';
import { planEntryEdit } from '../domain/entry-edit-policy';
import type { Requester } from '../../../shared/kernel/requester';
import type { LiveEventBus } from '../../../shared/events/live-event-bus';
import type { LiveEvent } from '../../../shared/events/live-event';
import type { EmergencyAlertService } from './emergency-alert.service';

/**
 * The application layer of the agenda, against doubles of its port.
 *
 * WHAT IS NOT TESTED HERE, and it is the important half: nothing about
 * overlapping appointments. That rule is two `EXCLUDE USING gist` constraints,
 * and a double that returns whatever we programmed cannot prove one exists.
 * It is exercised in `test/integration/agenda-overlap.spec.ts` against a real
 * PostgreSQL. What IS here is what the service decides on its own: the day
 * boundaries in Ecuador, the merged chart, the booking channel and who booked.
 */

const SITE = '00000000-0000-4000-8000-000000000001';
const PRACTITIONER = '00000000-0000-4000-8000-000000000002';
const PATIENT = '00000000-0000-4000-8000-000000000003';
const USER = '00000000-0000-4000-8000-000000000004';
const ROOM = '00000000-0000-4000-8000-000000000005';
const OTHER_SITE = '00000000-0000-4000-8000-000000000006';
/** SP-028: an active consultation service (ADR-013). */
const SERVICE = '00000000-0000-4000-8000-000000000007';
/** AG-101, AG-103: quien AUTORIZA el sobrecupo, que nunca es `USER`. */
const DOCTOR_USER = '00000000-0000-4000-8000-000000000008';
/** AG-115: the practitioner an appointment can be MOVED TO. */
const OTHER_PRACTITIONER = '00000000-0000-4000-8000-000000000009';
/** AG-162: the patient an appointment is corrected TO. */
const OTHER_PATIENT = '00000000-0000-4000-8000-00000000000b';

const REQUESTER: Requester = { userId: USER };

/** A Monday. The rule below applies to it. */
const DATE = parseClinicalDate('2026-09-14');

const RULE = {
  id: 'rule-1',
  practitionerId: PRACTITIONER,
  siteId: SITE,
  serviceTypeConceptId: null,
  weekday: 1,
  startTime: WallClockTime.parse('08:00'),
  endTime: WallClockTime.parse('12:00'),
  validFrom: parseClinicalDate('2026-01-01'),
  validTo: null,
  active: true,
};

/** 08:00 in Guayaquil on that Monday: the first slot boundary of the rule. */
const EIGHT = new Date('2026-09-14T13:00:00Z');
const EIGHT_TWENTY = new Date('2026-09-14T13:20:00Z');

/**
 * The service reads "now" with `new Date()` (the domain owns no clock), so a
 * test that depends on it pins that clock instead of the host's real hour:
 * otherwise the result changes with the day of the week or the year it runs.
 */
function pinClock(at: Date): void {
  vi.useFakeTimers({ toFake: ['Date'], now: at });
}

afterEach(() => {
  vi.useRealTimers();
});

function anEntry(overrides: Partial<AgendaEntryView> = {}): AgendaEntryView {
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
function anOccupancy(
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

interface Recorded {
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
function aTransitionRead(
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
function anEditRead(overrides: Partial<EditRead> = {}): EditRead {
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
function aSubjectStatusRead(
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

function repositoryDouble(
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
function loggerDouble(): {
  logger: ConstructorParameters<typeof AgendaService>[1];
  lines: unknown[];
} {
  const lines: unknown[] = [];
  const logger = {
    setContext: () => undefined,
    info: (payload: unknown) => lines.push(payload),
    error: (payload: unknown) => lines.push(payload),
  };
  return {
    logger: logger as unknown as ConstructorParameters<typeof AgendaService>[1],
    lines,
  };
}

/**
 * AG-182, AG-199. What the use case says once a write committed: the entries
 * whose emergency notices it announced, and what it published on the bus.
 */
function effectsDouble() {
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

function serviceWith(overrides: Parameters<typeof repositoryDouble>[0] = {}): {
  service: AgendaService;
  recorded: Recorded;
  lines: unknown[];
  announced: string[];
  published: LiveEvent[];
} {
  const { repository, recorded } = repositoryDouble(overrides);
  const { logger, lines } = loggerDouble();
  const { alerts, bus, announced, published } = effectsDouble();
  return {
    service: new AgendaService(repository, logger, alerts, bus),
    recorded,
    lines,
    announced,
    published,
  };
}

const aBooking = (overrides: Record<string, unknown> = {}) => ({
  siteId: SITE,
  practitionerId: PRACTITIONER,
  patientId: PATIENT,
  startsAt: EIGHT,
  endsAt: EIGHT_TWENTY,
  bookingChannel: 'PHONE',
  ...overrides,
});

describe('the daily agenda', () => {
  it('AG-017 bounds the day in America/Guayaquil, not in the host zone', async () => {
    // 14 September in Ecuador runs from 05:00Z to 05:00Z the next day. Cut in
    // UTC, an appointment at 20:30 local would be filed under the 15th and a
    // receptionist would not find it on the day it happens.
    const { service, recorded } = serviceWith();

    await service.dailyAgenda({ siteId: SITE, date: DATE });

    expect(recorded.daily[0]).toMatchObject({
      siteId: SITE,
      from: new Date('2026-09-14T05:00:00Z'),
      untilExclusive: new Date('2026-09-15T05:00:00Z'),
    });
  });

  it('AG-017 narrows to a practitioner or a room when asked', async () => {
    const { service, recorded } = serviceWith();

    await service.dailyAgenda({
      siteId: SITE,
      date: DATE,
      practitionerId: PRACTITIONER,
      roomId: 'room-1',
    });

    expect(recorded.daily[0]).toMatchObject({
      practitionerId: PRACTITIONER,
      roomId: 'room-1',
    });
  });

  it('AG-018 leaves released entries out unless they are asked for', async () => {
    const { service, recorded } = serviceWith();

    await service.dailyAgenda({ siteId: SITE, date: DATE });
    await service.dailyAgenda({
      siteId: SITE,
      date: DATE,
      includeReleased: true,
    });

    expect(recorded.daily.map((q) => q.includeReleased)).toEqual([false, true]);
  });

  it('AG-178 asks the repository once for a range, cut in America/Guayaquil', async () => {
    // Six days, `to` included: from 05:00Z on the first to 05:00Z the day
    // after the last. One query, not six.
    const { service, recorded } = serviceWith();
    const to = addDays(DATE, 5);

    await service.agendaRange({
      siteId: SITE,
      from: DATE,
      to,
      practitionerId: PRACTITIONER,
      includeReleased: true,
    });

    expect(recorded.daily).toHaveLength(1);
    expect(recorded.daily[0]).toMatchObject({
      siteId: SITE,
      from: clinicalDayBounds(DATE).startsAt,
      untilExclusive: clinicalDayBounds(to).endsAtExclusive,
      practitionerId: PRACTITIONER,
      includeReleased: true,
    });
  });

  it('AG-072 records no chart access for the rows it lists', async () => {
    // SC-004: listing the agenda writes zero audit rows. The service has no
    // audit port at all, which is the strongest form of that guarantee — there
    // is nothing to forget to leave out.
    const { service } = serviceWith({ entries: [anEntry(), anEntry()] });

    const listed = await service.dailyAgenda({ siteId: SITE, date: DATE });

    expect(listed).toHaveLength(2);
    expect(Object.keys(service)).not.toContain('audit');
  });
});

describe('booking an appointment', () => {
  it('AG-029 records the booking channel and the user who booked', async () => {
    const { service, recorded } = serviceWith();

    const { entry } = await service.book(
      { ...aBooking(), bookingChannel: 'WALK_IN' },
      REQUESTER,
    );

    expect(recorded.booked[0]).toMatchObject({
      bookingChannel: 'WALK_IN',
      createdById: USER,
    });
    expect(entry.bookingChannel).toBe('WALK_IN');
  });

  it('AG-034 refuses an unknown booking channel before writing anything', async () => {
    const { service, recorded } = serviceWith();

    await expect(
      service.book({ ...aBooking(), bookingChannel: 'telefono' }, REQUESTER),
    ).rejects.toBeInstanceOf(InvalidBookingChannelError);

    expect(recorded.booked).toEqual([]);
  });

  it('AG-027 refuses to book for a merged patient and says where the chart went', async () => {
    const { service, recorded } = serviceWith({
      patient: { id: PATIENT, mergedIntoMrn: 'HC0000000042' },
    });

    const rejection = await service
      .book(aBooking(), REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(PatientMergedError);
    expect((rejection as PatientMergedError).code).toBe('PATIENT_MERGED');
    expect((rejection as PatientMergedError).params).toMatchObject({
      mrn: 'HC0000000042',
    });
    // NOT a 404 and NOT a write: the chart exists, it just moved.
    expect(recorded.booked).toEqual([]);
  });

  it('AG-094 judges the booking window with the parameters it read from the site', async () => {
    // The value has to come from the SITE and not from a constant in the
    // service: this one is ten hours, which no default in the code states.
    const { service, recorded } = serviceWith({
      siteParameters: {
        minLeadMinutes: 600,
        maxLeadDays: 180,
        allowPastBooking: false,
      },
    });

    // Relative to "now": the requirement is about the distance to it.
    pinClock(EIGHT);
    const soon = new Date(Date.now() + 5 * 60_000);

    const rejection = await service
      .book({ ...aBooking(), startsAt: soon, endsAt: soon }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(BookingTooSoonError);
    expect(recorded.booked).toEqual([]);
  });

  it('AG-095 books on the code defaults when the site has no parameters stored', async () => {
    // With no row the minimum lead is zero, so the window lets this through
    // and the booking is refused further down for a reason that has nothing to
    // do with the window — which is what proves the fallback ran at all.
    // No rules at all, so that reason is "outside every rule": with `RULE` in
    // force, a Monday morning lands inside it and the booking fails on its
    // zero duration instead. The clock is pinned to that Monday morning.
    pinClock(EIGHT);
    const { service } = serviceWith({
      siteParameters: null,
      context: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [],
      },
    });
    const soon = new Date(Date.now() + 5 * 60_000);

    const rejection = await service
      .book({ ...aBooking(), startsAt: soon, endsAt: soon }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).not.toBeInstanceOf(BookingTooSoonError);
    expect(rejection).toBeInstanceOf(OutsideScheduleRuleError);
  });

  it('AG-028 refuses an interval no schedule rule in force covers', async () => {
    const { service } = serviceWith();

    await expect(
      service.book(
        {
          ...aBooking(),
          // 19:00 in Ecuador: the rule ends at noon.
          startsAt: new Date('2026-09-15T00:00:00Z'),
          endsAt: new Date('2026-09-15T00:20:00Z'),
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(OutsideScheduleRuleError);
  });

  it('AG-012 refuses a duration that is not a multiple of the slot', async () => {
    const { service } = serviceWith();

    await expect(
      service.book(
        { ...aBooking(), endsAt: new Date('2026-09-14T13:30:00Z') },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(InvalidSlotDurationError);
  });

  it('AG-104 refuses a start that is not a slot boundary', async () => {
    const { service } = serviceWith();

    await expect(
      service.book(
        {
          ...aBooking(),
          startsAt: new Date('2026-09-14T13:10:00Z'),
          endsAt: new Date('2026-09-14T13:30:00Z'),
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(SlotNotAlignedError);
  });

  it('AG-013 refuses a practitioner who is switched off for scheduling', async () => {
    const { service } = serviceWith({
      context: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: false,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [RULE],
      },
    });

    await expect(service.book(aBooking(), REQUESTER)).rejects.toBeInstanceOf(
      OutsideScheduleRuleError,
    );
  });

  it('AG-020 asks the schedule about the clinical date of the requested start', async () => {
    // The rules are weekly wall-clock rows, so the date they are read for has
    // to be the Ecuadorian one. Read in UTC, a 20:00 appointment would be
    // matched against Tuesday's rules.
    const { service, recorded } = serviceWith();

    await service.book(aBooking(), REQUESTER);

    expect(recorded.context[0]).toEqual({
      practitionerId: PRACTITIONER,
      siteId: SITE,
      date: DATE,
    });
  });

  it('AG-105 refuses a room that belongs to another site, before writing anything', async () => {
    // Nothing ties `agenda_entry.room_id` to `agenda_entry.site_id`, so
    // without this check a receptionist scoped to one site occupies a
    // consulting room of another — and the entry never shows on that site's
    // agenda, which filters by `site_id`.
    const { service, recorded } = serviceWith({ roomSiteId: OTHER_SITE });

    const rejection = await service
      .book({ ...aBooking(), roomId: ROOM }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(RoomNotInSiteError);
    expect((rejection as RoomNotInSiteError).code).toBe('ROOM_NOT_IN_SITE');
    expect(recorded.booked).toEqual([]);
  });

  it('AG-071 books into a room of the site being booked', async () => {
    const { service, recorded } = serviceWith({ roomSiteId: SITE });

    await service.book({ ...aBooking(), roomId: ROOM }, REQUESTER);

    expect(recorded.rooms).toEqual([ROOM]);
    expect(recorded.booked[0]).toMatchObject({ roomId: ROOM });
  });

  it('AG-071 does not ask about a room when the booking has none', async () => {
    const { service, recorded } = serviceWith();

    await service.book(aBooking(), REQUESTER);

    expect(recorded.rooms).toEqual([]);
  });

  it('AG-074 logs no name, document or reason for the visit', async () => {
    const { service, lines } = serviceWith();

    await service.book(
      { ...aBooking(), reason: 'Control de embarazo' },
      REQUESTER,
    );

    const logged = JSON.stringify(lines);
    expect(logged).not.toContain('Control de embarazo');
    expect(logged).not.toContain(PATIENT);
  });

  /**
   * AG-110. A closed day warns; it never refuses.
   *
   * The date under test is the Monday every case in this file books on, so
   * what changes between them is the catalogue and nothing else.
   */
  const christmasOn = (overrides: Partial<Holiday> = {}): Holiday => ({
    id: 'holiday-1',
    date: DATE,
    name: 'Navidad',
    // `null` is the national scope: every site observes it (AG-091).
    siteId: null,
    workedBySiteIds: [],
    ...overrides,
  });

  it('AG-110 accepts a booking on a closed day and warns with the reason', async () => {
    const { service, recorded } = serviceWith({ holidays: [christmasOn()] });

    const { entry, warnings } = await service.book(aBooking(), REQUESTER);

    // The appointment EXISTS: no refusal, no 4xx, nothing undone.
    expect(recorded.booked).toHaveLength(1);
    expect(entry.id).toBe('entry-1');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Navidad');
  });

  it('AG-110 says nothing about a day the calendar does not close', async () => {
    const { service } = serviceWith();

    const { warnings } = await service.book(aBooking(), REQUESTER);

    expect(warnings).toEqual([]);
  });

  it('AG-110 says nothing when the site works that holiday', async () => {
    // AG-092. The exception belongs to the site being booked, and the domain
    // is the one that reads it — the service never resolves the scope.
    const { service } = serviceWith({
      holidays: [christmasOn({ workedBySiteIds: [SITE] })],
    });

    const { warnings } = await service.book(aBooking(), REQUESTER);

    expect(warnings).toEqual([]);
  });

  it('AG-110 asks the calendar about the entry that was stored, after storing it', async () => {
    const { service, recorded } = serviceWith({ holidays: [christmasOn()] });

    await service.book(aBooking(), REQUESTER);

    // The site and the Ecuadorian date of the STORED instant (AG-001) — and
    // `bookedSoFar: 1`, which is the half that matters: read before the
    // insert, the query would look identical and mean the opposite.
    expect(recorded.holidayQueries).toEqual([
      { siteId: SITE, date: DATE, bookedSoFar: 1 },
    ]);
  });

  it('AG-110 does not warn about a booking that was refused', async () => {
    // Nothing was stored, so there is nothing to warn about — and the
    // calendar is not even read: a sentence about an appointment nobody has
    // is worse than silence.
    const { service, recorded } = serviceWith({ holidays: [christmasOn()] });

    await expect(
      service.book({ ...aBooking(), bookingChannel: 'telefono' }, REQUESTER),
    ).rejects.toBeInstanceOf(InvalidBookingChannelError);

    expect(recorded.holidayQueries).toEqual([]);
  });

  it('SP-028 rechaza reservar con un servicio que no es una consulta activa, sin escribir nada', async () => {
    // ADR-013. The FK points at any service — an exam, a retired consultation
    // — so «is it a consultation on offer» is the application's to answer.
    const { service, recorded } = serviceWith({ activeConsultations: [] });

    await expect(
      service.book({ ...aBooking(), serviceId: SERVICE }, REQUESTER),
    ).rejects.toBeInstanceOf(ConsultationNotFoundError);
    expect(recorded.consultationQueries).toEqual([SERVICE]);
    expect(recorded.booked).toEqual([]);
  });

  it('SP-028 deja el servicio de consulta registrado en la cita', async () => {
    const { service, recorded } = serviceWith();

    const { entry } = await service.book(
      { ...aBooking(), serviceId: SERVICE },
      REQUESTER,
    );

    expect(recorded.booked[0]?.serviceId).toBe(SERVICE);
    expect(entry.serviceId).toBe(SERVICE);
  });

  it('SP-028 reserva sin servicio cuando recepción no eligió ninguno', async () => {
    // Not every booking has one: a block, a walk-in squeezed in at the
    // counter. Storing an invented type would report a lie in the statistics.
    const { service, recorded } = serviceWith();

    await service.book(aBooking(), REQUESTER);

    expect(recorded.booked[0]?.serviceId).toBeUndefined();
    expect(recorded.consultationQueries).toEqual([]);
  });
});

/**
 * SP-028, SP-023. The proposal recepción sees when it picks a specialty and a
 * type, resolved through the hierarchy of D-010.
 *
 * THE ORDER OF THE RUNGS IS TESTED PURELY in
 * `shared/domain/duration-resolution.spec.ts`, which is where the `??` chain
 * lives. What these cases add is the half only the service can wire: WHICH
 * rows feed each rung, that the third one is the rule the agenda resolved, and
 * that a type nobody has is refused rather than silently falling through.
 */
describe('proposing the duration of an appointment', () => {
  const aProposal = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    practitionerId: PRACTITIONER,
    startsAt: EIGHT,
    ...overrides,
  });

  it('SP-023 la excepción del médico gana a la duración base del tipo', async () => {
    const { service } = serviceWith({
      durationSources: { exceptionMinutes: 40, serviceMinutes: 30 },
    });

    const proposal = await service.proposeDuration(
      aProposal({ serviceId: SERVICE }),
    );

    expect(proposal.minutes).toBe(40);
  });

  it('SP-023 sin excepción rige la duración base del especialidad·tipo', async () => {
    const { service } = serviceWith({
      durationSources: { exceptionMinutes: null, serviceMinutes: 30 },
    });

    const proposal = await service.proposeDuration(
      aProposal({ serviceId: SERVICE }),
    );

    expect(proposal.minutes).toBe(30);
  });

  it('SP-023 sin tipo elegido rige el turno de la sede', async () => {
    // D-021 moved the third rung from the rule to the site. 20 minutes is
    // what the booking screen books today: the rung is the case, not the
    // omission.
    const { service, recorded } = serviceWith();

    const proposal = await service.proposeDuration(aProposal());

    expect(proposal).toEqual({ minutes: 20 });
    // Storage is not even asked: there is no type to ask about.
    expect(recorded.durationSources).toEqual([]);
  });

  it('SP-023 pregunta por el par profesional·tipo, no por el tipo a secas', async () => {
    // The exception of SP-022 belongs to ONE practitioner: asking without one
    // would hand another doctor's minutes to this booking.
    const { service, recorded } = serviceWith({
      durationSources: { exceptionMinutes: 45, serviceMinutes: 30 },
    });

    await service.proposeDuration(aProposal({ serviceId: SERVICE }));

    expect(recorded.durationSources).toEqual([
      { practitionerId: PRACTITIONER, serviceId: SERVICE },
    ]);
  });

  it('SP-028 no devuelve ya la rejilla: D-021 hizo imposible el desencaje', async () => {
    // The field carried the grid so the screen could warn «no encaja en los
    // turnos de N min» before the click, back when a base duration of 30 over
    // a 20-minute grid was a configuration the clinic could reach. It cannot
    // be saved any more, so the warning can never fire — and a warning that
    // never fires teaches people to skip the ones that do.
    const { service } = serviceWith({
      durationSources: { exceptionMinutes: null, serviceMinutes: 60 },
    });

    const proposal = await service.proposeDuration(
      aProposal({ serviceId: SERVICE }),
    );

    expect(proposal).toEqual({ minutes: 60 });
  });

  it('SP-023 sin regla abierta a esa hora y sin tipo no propone ninguna duración', async () => {
    // 07:00 local, an hour before the rule opens. `null` and not a made-up
    // number: the booking is refused by AG-028 anyway, and a proposal here
    // would be a number nobody can act on.
    const { service } = serviceWith();

    const proposal = await service.proposeDuration(
      aProposal({ startsAt: new Date('2026-09-14T12:00:00Z') }),
    );

    expect(proposal).toEqual({ minutes: null });
  });

  it('SERVICE_NOT_FOUND cuando el tipo elegido no existe', async () => {
    // Falling through to the rule's minutes would propose a length for a type
    // nobody has, and recepción would book it without ever being told.
    const { service } = serviceWith({ durationSources: null });

    await expect(
      service.proposeDuration(aProposal({ serviceId: SERVICE })),
    ).rejects.toBeInstanceOf(ConsultationNotFoundError);
  });
});

/**
 * The status transitions, against the double of the port.
 *
 * WHAT IS NOT TESTED HERE: the atomicity, the conditional update and the
 * history row. Those are the adapter's transaction, and a double that does
 * whatever we programmed cannot prove a transaction exists — they are
 * exercised in `test/integration/agenda-transitions.spec.ts` against a real
 * PostgreSQL. What IS here is the policy the service builds: the table, the
 * no-show clock, the encounter veto, and which effects each target stamps.
 */
describe('transitioning an appointment', () => {
  /**
   * Started long ago: the no-show clock rule cannot interfere.
   *
   * `CONFIRMED` AND NO LONGER `CHECKED_IN`, since AG-116 took
   * `CHECKED_IN → NO_SHOW` out of the table: marking «no vino» on somebody
   * standing in the waiting room is the lie that requirement exists to stop.
   * Its own case is below.
   */
  const STARTED = aTransitionRead({
    status: 'CONFIRMED',
    startsAt: EIGHT,
  });

  /**
   * AG-173. The clock of this block is forty minutes after `EIGHT`, the
   * fixture's appointment: an arrival is only recorded on its own day, so the
   * check-ins below happen on it, and STARTED has begun.
   */
  const AT_THE_COUNTER = new Date(EIGHT.getTime() + 40 * 60_000);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: AT_THE_COUNTER });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** AG-116: arrived, and the patient axis says so (AG-127). */
  const IN_THE_WAITING_ROOM = aTransitionRead({
    status: 'CHECKED_IN',
    startsAt: new Date('2026-01-05T13:00:00Z'),
  });

  const aTransition = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    entryId: 'entry-1',
    to: 'CONFIRMED' as const,
    ...overrides,
  });

  it('AG-041 stamps the arrival instant when the patient checks in', async () => {
    const { service, recorded } = serviceWith();

    const outcome = await service.transition(
      // AG-128: the article-10 call travels with every arrival, and `false`
      // is the ordinary answer.
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    expect(recorded.transitions[0]?.command).toEqual({
      siteId: SITE,
      entryId: 'entry-1',
      changedById: USER,
    });
    const change = recorded.transitions[0]?.change;
    expect(change?.to).toBe('CHECKED_IN');
    expect(change?.effects.checkedInAt).toBeInstanceOf(Date);
    // Arriving occupies the slot MORE, not less: nothing is released.
    expect(change?.effects.releasedAt).toBeUndefined();
    expect(outcome.entry.status).toBe('CHECKED_IN');
  });

  it('AG-042 marks the no-show and releases the slot in one decision', async () => {
    const { service, recorded } = serviceWith({ transitionRead: STARTED });

    await service.transition({ ...aTransition(), to: 'NO_SHOW' }, REQUESTER);

    const change = recorded.transitions[0]?.change;
    expect(change?.effects.noShowAt).toBeInstanceOf(Date);
    expect(change?.effects.releasedAt).toBeInstanceOf(Date);
    // One instant for both stamps: the history must be reconstructible.
    expect(change?.effects.releasedAt).toEqual(change?.effects.noShowAt);
  });

  it('AG-043 refuses a no-show before the appointment starts and writes nothing', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: aTransitionRead({
        startsAt: new Date('2100-01-01T13:00:00Z'),
      }),
    });

    await expect(
      service.transition({ ...aTransition(), to: 'NO_SHOW' }, REQUESTER),
    ).rejects.toBeInstanceOf(NoShowBeforeStartError);

    expect(recorded.transitions).toEqual([]);
  });

  it('AG-173 refuses the arrival of an appointment of another day and writes nothing', async () => {
    const DAY = 24 * 60 * 60_000;
    for (const startsAt of [
      new Date(EIGHT.getTime() + DAY),
      new Date(EIGHT.getTime() - DAY),
    ]) {
      const { service, recorded } = serviceWith({
        transitionRead: aTransitionRead({ status: 'CONFIRMED', startsAt }),
      });

      await expect(
        service.transition(
          { ...aTransition(), to: 'CHECKED_IN', emergency: false },
          REQUESTER,
        ),
      ).rejects.toBeInstanceOf(ArrivalNotOnAppointmentDayError);
      expect(recorded.transitions).toEqual([]);
    }
  });

  it("AG-173 still records the arrival of TODAY's appointment (control)", async () => {
    const { service, recorded } = serviceWith({ transitionRead: STARTED });

    await service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    expect(recorded.transitions[0]?.change.to).toBe('CHECKED_IN');
  });

  /** AG-120. In the waiting room, having arrived 40 minutes after its hour. */
  const LATE_IN_THE_ROOM = aTransitionRead({
    status: 'CHECKED_IN',
    startsAt: EIGHT,
    checkedInAt: AT_THE_COUNTER,
  });

  it('AG-120 the status route refuses a late arrival into care without the site permission, and writes nothing', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: LATE_IN_THE_ROOM,
      siteParameters: {
        lateArrivalGraceMinutes: 15,
        lateArrivalOverridePermission: 'agenda:overbook',
      },
    });

    await expect(
      service.transition(
        { ...aTransition(), to: 'IN_PROGRESS', holds: () => false },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(LateArrivalNotAuthorisedError);
    expect(recorded.transitions).toEqual([]);
  });

  it('AG-120 with the permission the SITE names, it goes in and records who let it in', async () => {
    const asked: string[] = [];
    const { service, recorded } = serviceWith({
      transitionRead: LATE_IN_THE_ROOM,
      siteParameters: {
        lateArrivalGraceMinutes: 15,
        lateArrivalOverridePermission: 'settings:manage',
      },
    });

    await service.transition(
      {
        ...aTransition(),
        to: 'IN_PROGRESS',
        holds: (permission) => {
          asked.push(permission);
          return permission === 'settings:manage';
        },
      },
      REQUESTER,
    );

    // AG-142: the code comes from the site, not from this file.
    expect(asked).toEqual(['settings:manage']);
    const effects = recorded.transitions[0]?.change.effects;
    expect(effects?.lateAdmissionById).toBe(USER);
    expect(effects?.lateAdmissionAt).toBeInstanceOf(Date);
  });

  it('AG-120 inside the threshold nothing is refused nor recorded (control)', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: LATE_IN_THE_ROOM,
      siteParameters: { lateArrivalGraceMinutes: 60 },
    });

    await service.transition(
      { ...aTransition(), to: 'IN_PROGRESS', holds: () => false },
      REQUESTER,
    );

    expect(
      recorded.transitions[0]?.change.effects.lateAdmissionById,
    ).toBeUndefined();
  });

  it('AG-120 an arrival flagged as an emergency is exempt from the threshold', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: { ...LATE_IN_THE_ROOM, emergencyFlagged: true },
      siteParameters: { lateArrivalGraceMinutes: 15 },
    });

    await service.transition(
      { ...aTransition(), to: 'IN_PROGRESS', holds: () => false },
      REQUESTER,
    );

    expect(recorded.transitions[0]?.change.to).toBe('IN_PROGRESS');
    expect(
      recorded.transitions[0]?.change.effects.lateAdmissionById,
    ).toBeUndefined();
  });

  it('AG-129 an arrival called an emergency raises its notice in the same change, and a negative call does not', async () => {
    const yes = serviceWith({ transitionRead: STARTED });
    await yes.service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: true },
      REQUESTER,
    );
    expect(yes.recorded.transitions[0]?.change.emergencyAlert).toEqual({
      raisedById: USER,
      at: AT_THE_COUNTER,
    });

    // Control: «no era una emergencia» is a call too, and notifies nobody.
    const no = serviceWith({ transitionRead: STARTED });
    await no.service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );
    expect(no.recorded.transitions[0]?.change.emergencyAlert).toBeUndefined();
  });

  it('AG-044 sends the reason to the cancellation note and to the history', async () => {
    const { service, recorded } = serviceWith();

    await service.transition(
      { ...aTransition(), to: 'CANCELLED', reason: 'Paciente reagenda' },
      REQUESTER,
    );

    const change = recorded.transitions[0]?.change;
    expect(change?.cancellationNote).toBe('Paciente reagenda');
    expect(change?.historyNote).toBe('Paciente reagenda');
    expect(change?.effects.cancelledAt).toBeInstanceOf(Date);
    expect(change?.effects.releasedAt).toBeInstanceOf(Date);
  });

  it('AG-044 annuls without a reason (D-126) and stores no note', async () => {
    const { service, recorded } = serviceWith();

    await service.transition({ ...aTransition(), to: 'CANCELLED' }, REQUESTER);

    expect(recorded.transitions).toHaveLength(1);
    expect(recorded.transitions[0]?.change.to).toBe('CANCELLED');
    expect(recorded.transitions[0]?.change.cancellationNote).toBeUndefined();
  });

  it('AG-044 keeps the cancellation note for annulments alone', async () => {
    const { service, recorded } = serviceWith();

    await service.transition(
      { ...aTransition(), to: 'CONFIRMED', reason: 'Confirmó por teléfono' },
      REQUESTER,
    );

    const change = recorded.transitions[0]?.change;
    // The history keeps the caller's words (AG-004); the entry's
    // `cancellation_note` means "why it was annulled" and nothing else.
    expect(change?.cancellationNote).toBeUndefined();
    expect(change?.historyNote).toBe('Confirmó por teléfono');
  });

  it('AG-045 refuses to cancel an appointment that already has an encounter', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: aTransitionRead({ hasEncounter: true }),
    });

    await expect(
      service.transition(
        { ...aTransition(), to: 'CANCELLED', reason: 'x' },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(AgendaEntryHasEncounterError);

    expect(recorded.transitions).toEqual([]);
  });

  it('AG-045 refuses a no-show on an appointment that already has an encounter', async () => {
    const { service } = serviceWith({
      transitionRead: aTransitionRead({
        hasEncounter: true,
        startsAt: new Date('2026-01-05T13:00:00Z'),
      }),
    });

    await expect(
      service.transition({ ...aTransition(), to: 'NO_SHOW' }, REQUESTER),
    ).rejects.toBeInstanceOf(AgendaEntryHasEncounterError);
  });

  it('AG-045 still lets an encountered appointment move forward', async () => {
    // The veto is on denying the attention, not on the appointment moving:
    // confirming or fulfilling contradicts nothing the record says.
    const { service, recorded } = serviceWith({
      transitionRead: aTransitionRead({ hasEncounter: true }),
    });

    await service.transition(aTransition(), REQUESTER);

    expect(recorded.transitions[0]?.change.to).toBe('CONFIRMED');
  });

  it('AG-040 refuses a pair outside the table with the current state', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: aTransitionRead({ status: 'FULFILLED' }),
    });

    const rejection = await service
      .transition({ ...aTransition(), to: 'CANCELLED', reason: 'x' }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(InvalidAgendaTransitionError);
    expect((rejection as InvalidAgendaTransitionError).params).toEqual({
      from: 'FULFILLED',
      to: 'CANCELLED',
    });
    expect(recorded.transitions).toEqual([]);
  });

  it('AG-046 refuses appointment transitions on a BLOCK', async () => {
    const { service } = serviceWith({
      transitionRead: aTransitionRead({ kind: 'BLOCK', status: 'BLOCKED' }),
    });

    await expect(
      service.transition(
        { ...aTransition(), to: 'CHECKED_IN', emergency: false },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(InvalidAgendaTransitionError);
  });

  it('AG-074 logs the change without patient, practitioner or reason', async () => {
    const { service, lines } = serviceWith();

    await service.transition(
      { ...aTransition(), to: 'CANCELLED', reason: 'Motivo con dato de salud' },
      REQUESTER,
    );

    const logged = JSON.stringify(lines);
    expect(logged).toContain('AGENDA_STATUS_CHANGED');
    expect(logged).toContain('CANCELLED');
    expect(logged).not.toContain('Motivo con dato de salud');
    expect(logged).not.toContain(PATIENT);
    expect(logged).not.toContain(PRACTITIONER);
  });

  /* ─── E8: los dos desenlaces nuevos ─────────────────────────────────── */

  it('AG-116 releases the slot and takes the patient off the board when they leave without being seen', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: IN_THE_WAITING_ROOM,
    });

    await service.transition(
      { ...aTransition(), to: 'LEFT_WITHOUT_BEING_SEEN' },
      REQUESTER,
    );

    const change = recorded.transitions[0]?.change;
    // The hour is empty in fact, so it goes back — the reasoning of AG-042.
    expect(change?.effects.releasedAt).toBeInstanceOf(Date);
    // AG-127: whoever left never passes the cashier, so nothing of AG-125
    // would ever fire for them. Without this they stay on the board forever.
    expect(change?.effects.subjectStatus).toBe('DEPARTED');
    expect(change?.effects.subjectStatusAt).toEqual(change?.effects.releasedAt);
    // NOT an absence: nothing of the no-show path is stamped.
    expect(change?.effects.noShowAt).toBeUndefined();
    expect(change?.effects.cancelledAt).toBeUndefined();
  });

  it('AG-116 admits leaving without being seen with NO reason at all', async () => {
    // OPTIONAL ON PURPOSE, the opposite of AG-044: whoever walked out does not
    // always say why — that is precisely the case — and a mandatory box nobody
    // can fill truthfully gets filled with anything. Who marked it and when is
    // the history row (AG-004).
    const { service, recorded } = serviceWith({
      transitionRead: IN_THE_WAITING_ROOM,
    });

    await service.transition(
      { ...aTransition(), to: 'LEFT_WITHOUT_BEING_SEEN' },
      REQUESTER,
    );

    expect(recorded.transitions).toHaveLength(1);
    expect(recorded.transitions[0]?.change.historyNote).toBeUndefined();
  });

  it('AG-116 refuses LEFT_WITHOUT_BEING_SEEN from any state other than CHECKED_IN', async () => {
    // «Se fue sin ser atendido» presupposes arriving. Reachable from BOOKED it
    // would be a second synonym for NO_SHOW, and which one got used would
    // depend on who was typing.
    for (const status of ['BOOKED', 'CONFIRMED', 'IN_PROGRESS'] as const) {
      const { service, recorded } = serviceWith({
        transitionRead: aTransitionRead({ status }),
      });

      await expect(
        service.transition(
          { ...aTransition(), to: 'LEFT_WITHOUT_BEING_SEEN' },
          REQUESTER,
        ),
      ).rejects.toBeInstanceOf(InvalidAgendaTransitionError);
      expect(recorded.transitions).toEqual([]);
    }
  });

  it('AG-116 no longer admits NO_SHOW on somebody who checked in', async () => {
    // THE REMOVAL IS THE REQUIREMENT: marking «no vino» on a person standing
    // in the waiting room writes a false fact into an append-only history and
    // poisons the numerator of AG-080.
    const { service, recorded } = serviceWith({
      transitionRead: IN_THE_WAITING_ROOM,
    });

    const rejection = await service
      .transition({ ...aTransition(), to: 'NO_SHOW' }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(InvalidAgendaTransitionError);
    expect((rejection as InvalidAgendaTransitionError).params).toEqual({
      from: 'CHECKED_IN',
      to: 'NO_SHOW',
    });
    expect(recorded.transitions).toEqual([]);
  });

  it('AG-117 retracts an entry without a reason (D-126)', async () => {
    const { service, recorded } = serviceWith();

    await service.transition(
      { ...aTransition(), to: 'ENTERED_IN_ERROR' },
      REQUESTER,
    );

    expect(recorded.transitions[0]?.change.to).toBe('ENTERED_IN_ERROR');
  });

  it('AG-117 releases the slot and keeps the reason out of the cancellation note', async () => {
    const { service, recorded } = serviceWith();

    await service.transition(
      { ...aTransition(), to: 'ENTERED_IN_ERROR', reason: 'Cédula equivocada' },
      REQUESTER,
    );

    const change = recorded.transitions[0]?.change;
    expect(change?.effects.releasedAt).toBeInstanceOf(Date);
    // NOT `cancellation_note`: one column for both acts would make it
    // unprovable from the row which of the two happened, which is exactly what
    // this status came to separate.
    expect(change?.cancellationNote).toBeUndefined();
    expect(change?.effects.cancelledAt).toBeUndefined();
    // The trail is the append-only history row (AG-004, AG-005).
    expect(change?.historyNote).toBe('Cédula equivocada');
  });

  it('AG-117 refuses ENTERED_IN_ERROR once the appointment reached CHECKED_IN', async () => {
    // Once the patient is there the appointment stopped being only a record:
    // there is a person in the room. It is the boundary AG-045 draws with the
    // encounter — what already touched somebody is not erased.
    for (const status of ['CHECKED_IN', 'IN_PROGRESS', 'FULFILLED'] as const) {
      const { service, recorded } = serviceWith({
        transitionRead: aTransitionRead({ status }),
      });

      await expect(
        service.transition(
          { ...aTransition(), to: 'ENTERED_IN_ERROR', reason: 'Error' },
          REQUESTER,
        ),
      ).rejects.toBeInstanceOf(InvalidAgendaTransitionError);
      expect(recorded.transitions).toEqual([]);
    }
  });

  /* ─── E8: la llegada ────────────────────────────────────────────────── */

  it('AG-118 answers the arrival delay computed from the row, with its sign', async () => {
    const { service } = serviceWith({ transitionRead: STARTED });

    const outcome = await service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    // Promised on 5 January 2026 and arrived just now: the delay is a large
    // POSITIVE number, and — the point — it is a number and not a status.
    // `CHECKED_IN` stays true at the same time, which is exactly why a
    // `LATE_ARRIVAL` state would put the machine in two places at once.
    expect(outcome.arrivalDelayMinutes).toBeGreaterThan(0);
    expect(outcome.entry.status).toBe('CHECKED_IN');
  });

  it('AG-118 keeps the sign when the patient arrives EARLY', async () => {
    // Truncating at zero would turn «llegó veinte minutos antes» into «llegó
    // a la hora», which is a different and false statement — and it is useful
    // at the counter and in the median of AG-141.
    const { service } = serviceWith({
      transitionRead: aTransitionRead({
        // Twenty minutes before its hour, the same day.
        startsAt: new Date(AT_THE_COUNTER.getTime() + 20 * 60_000),
      }),
    });

    const outcome = await service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    expect(outcome.arrivalDelayMinutes).toBe(-20);
  });

  it('AG-119 warns about a late arrival and records it anyway', async () => {
    const { service } = serviceWith({
      transitionRead: STARTED,
      // AG-142: the site's threshold, through the chain of AG-095.
      siteParameters: { lateArrivalGraceMinutes: 15 },
    });

    const outcome = await service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    // WARNED, NOT REFUSED: the arrival is the moment Ley 77 art. 10 obliges
    // the emergency call to be made, so a check-in that can be rejected is a
    // check-in that some day does not happen.
    expect(outcome.entry.status).toBe('CHECKED_IN');
    expect(outcome.warnings).toHaveLength(1);
    expect(outcome.warnings[0]).toContain('15');
  });

  it('AG-119 says nothing when the arrival is inside the site threshold', async () => {
    const { service } = serviceWith({
      transitionRead: STARTED,
      // A threshold nothing can exceed: the warning is about the number, not
      // about the transition having happened.
      siteParameters: { lateArrivalGraceMinutes: 10_000_000 },
    });

    const outcome = await service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    expect(outcome.warnings).toEqual([]);
  });

  it('AG-119 warns on no transition other than the arrival', async () => {
    const { service } = serviceWith();

    const outcome = await service.transition(aTransition(), REQUESTER);

    expect(outcome.warnings).toEqual([]);
  });

  /* ─── E8: la calificación del art. 10 ───────────────────────────────── */

  it('AG-128 refuses an arrival with no emergency assessment, and writes nothing', async () => {
    const { service, recorded } = serviceWith();

    await expect(
      service.transition({ ...aTransition(), to: 'CHECKED_IN' }, REQUESTER),
    ).rejects.toBeInstanceOf(EmergencyAssessmentRequiredError);

    expect(recorded.transitions).toEqual([]);
  });

  it('AG-128 records the assessment itself on a NEGATIVE call, and no flag', async () => {
    // THE HALF THE LAW ACTUALLY NEEDS. With only the flag, NULL cannot tell
    // «se calificó y no era una emergencia» from «nadie calificó nada», and it
    // is the second that art. 13 turns into a prison sentence.
    const { service, recorded } = serviceWith();

    await service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    const effects = recorded.transitions[0]?.change.effects;
    expect(effects?.emergencyAssessedAt).toBeInstanceOf(Date);
    expect(effects?.emergencyAssessedById).toBe(USER);
    expect(effects?.emergencyFlaggedAt).toBeUndefined();
    expect(effects?.emergencyFlaggedById).toBeUndefined();
  });

  it('AG-128 records the assessment AND the flag on an affirmative call', async () => {
    const { service, recorded } = serviceWith();

    await service.transition(
      {
        ...aTransition(),
        to: 'CHECKED_IN',
        emergency: true,
        emergencyNote: 'Dolor torácico',
      },
      REQUESTER,
    );

    const effects = recorded.transitions[0]?.change.effects;
    // `agenda_entry_emergency_flag_follows_assessment` refuses a flag with no
    // assessment behind it: the outcome presupposes the act.
    expect(effects?.emergencyAssessedAt).toBeInstanceOf(Date);
    expect(effects?.emergencyFlaggedAt).toEqual(effects?.emergencyAssessedAt);
    expect(effects?.emergencyFlaggedById).toBe(USER);
    expect(effects?.emergencyNote).toBe('Dolor torácico');
  });

  it('AG-128 asks for the call on the arrival and on no other transition', async () => {
    const { service, recorded } = serviceWith();

    await service.transition(aTransition(), REQUESTER);

    const effects = recorded.transitions[0]?.change.effects;
    expect(effects?.emergencyAssessedAt).toBeUndefined();
  });

  it('AG-130 demands no permission beyond the one that registers the arrival', async () => {
    // THE THIRD «no» IS WHAT MAKES ART. 10 ENFORCEABLE: a permission of its
    // own would mean receptionists who cannot make the call, and then the
    // article goes unmet on the days that person is at the counter. The
    // service asks storage for nothing about the caller's grants.
    const { service, recorded } = serviceWith();

    await service.transition(
      { ...aTransition(), to: 'CHECKED_IN', emergency: true },
      REQUESTER,
    );

    expect(recorded.authoriserQueries).toEqual([]);
  });

  it('AG-191 registers the arrival without asking for coverage, and writes no coverage skip reason', async () => {
    // D-306 §3, D-307 §11: the payer is chosen at the cashier. A body that
    // still carries the old field (an outdated client) records nothing of it.
    const { service, recorded } = serviceWith();

    const outcome = await service.transition(
      {
        ...aTransition(),
        to: 'CHECKED_IN',
        emergency: false,
        coverageCheckSkippedReason: 'Paciente sin documentos, se estabiliza',
      } as Parameters<AgendaService['transition']>[0],
      REQUESTER,
    );

    expect(outcome.entry.status).toBe('CHECKED_IN');
    expect(recorded.transitions[0]?.change.effects).not.toHaveProperty(
      'coverageCheckSkippedReason',
    );
  });

  it('AG-131 does not condition IN_PROGRESS on any payment having been registered', async () => {
    const { service, recorded } = serviceWith({
      transitionRead: IN_THE_WAITING_ROOM,
    });

    await service.transition(
      { ...aTransition(), to: 'IN_PROGRESS' },
      REQUESTER,
    );

    expect(recorded.transitions[0]?.change.to).toBe('IN_PROGRESS');
  });
});

/**
 * AG-121 to AG-127. The PATIENT axis, which no route may type.
 *
 * WHAT THIS FILE CAN PROVE and what it cannot. The rules — not before the
 * arrival, not after the departure, never on a block, and the fact-to-state
 * mapping — are decided here against the double. That NO ROUTE EXISTS is
 * proved in `test/integration/agenda-subject-status.spec.ts`, which walks the
 * routes NestJS actually registered (AG-070's machine), because the absence of
 * something cannot be asserted against a double of it.
 */
describe('deriving the patient subject status', () => {
  const aSubjectStatus = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    entryId: 'entry-1',
    fact: 'CLINICAL_NOTE_OPENED' as const,
    ...overrides,
  });

  it('AG-122 derives each state from the documented fact that produces it', async () => {
    const expected = [
      ['VITALS_STARTED', 'IN_PREPARATION'],
      ['VITALS_RECORDED', 'READY'],
      ['CLINICAL_NOTE_OPENED', 'RECEIVING_CARE'],
      ['TEMPORARY_LEAVE_RECORDED', 'ON_LEAVE'],
      ['ACCOUNT_CLOSED', 'DEPARTED'],
    ] as const;

    for (const [fact, status] of expected) {
      const { service, recorded } = serviceWith();

      const entry = await service.recordSubjectStatus(
        aSubjectStatus({ fact }),
        REQUESTER,
      );

      expect(recorded.subjectStatusChanges[0]?.to).toBe(status);
      expect(recorded.subjectStatusChanges[0]?.command.fact).toBe(fact);
      expect(entry.subjectStatus).toBe(status);
    }
  });

  it('AG-124 puts the patient ON_LEAVE without closing anything', async () => {
    // The real case is the outside laboratory and the imaging place across the
    // street: the patient goes and comes back, and their attention stays open.
    const { service, recorded } = serviceWith();

    await service.recordSubjectStatus(
      aSubjectStatus({ fact: 'TEMPORARY_LEAVE_RECORDED' }),
      REQUESTER,
    );

    expect(recorded.subjectStatusChanges[0]?.to).toBe('ON_LEAVE');
    // The APPOINTMENT axis is untouched: the two are not derived from each
    // other (AG-121), and this port writes only the patient's.
    expect(recorded.transitions).toEqual([]);
  });

  it('AG-125 admits no further movement once the patient departed', async () => {
    const { service, recorded } = serviceWith({
      subjectStatusRead: aSubjectStatusRead({ subjectStatus: 'DEPARTED' }),
    });

    await expect(
      service.recordSubjectStatus(aSubjectStatus(), REQUESTER),
    ).rejects.toBeInstanceOf(SubjectStatusNotDerivableError);
    expect(recorded.subjectStatusChanges).toEqual([]);
  });

  it('AG-127 refuses a subject status before the appointment reached CHECKED_IN', async () => {
    // The patient axis only exists INSIDE an arrival. A BOOKED appointment has
    // nobody anywhere, and putting somebody on the board who has not come is
    // the class of lie AG-122 exists to prevent.
    const { service, recorded } = serviceWith({
      subjectStatusRead: aSubjectStatusRead({
        status: 'BOOKED',
        subjectStatus: null,
      }),
    });

    await expect(
      service.recordSubjectStatus(aSubjectStatus(), REQUESTER),
    ).rejects.toBeInstanceOf(SubjectStatusNotDerivableError);
    expect(recorded.subjectStatusChanges).toEqual([]);
  });

  it('AG-021 refuses a subject status on a block', async () => {
    // A theatre is not in pre-consultation. The database refuses it too
    // (`agenda_entry_subject_status_needs_a_patient`); this refuses it with a
    // sentence instead of a constraint name.
    const { service } = serviceWith({
      subjectStatusRead: aSubjectStatusRead({
        kind: 'BLOCK',
        status: 'BLOCKED',
        subjectStatus: null,
      }),
    });

    await expect(
      service.recordSubjectStatus(aSubjectStatus(), REQUESTER),
    ).rejects.toBeInstanceOf(SubjectStatusNotDerivableError);
  });

  it('AG-074 logs the fact and the derived state, never the patient', async () => {
    const { service, lines } = serviceWith();

    await service.recordSubjectStatus(aSubjectStatus(), REQUESTER);

    const logged = JSON.stringify(lines);
    expect(logged).toContain('AGENDA_SUBJECT_STATUS_CHANGED');
    expect(logged).toContain('RECEIVING_CARE');
    expect(logged).not.toContain(PATIENT);
  });
});

/** An hour after `EIGHT`: the slot an appointment is moved to. */
const NINE = new Date(EIGHT.getTime() + 60 * 60_000);
const NINE_TWENTY = new Date(EIGHT_TWENTY.getTime() + 60 * 60_000);

/** AG-050, AG-162. An edit of the SAME appointment. */
const anEdit = (overrides: Record<string, unknown> = {}) => ({
  siteId: SITE,
  entryId: 'entry-1',
  startsAt: NINE,
  endsAt: NINE_TWENTY,
  ...overrides,
});

describe('editing an appointment in place (D-127)', () => {
  it('AG-050 moves the SAME entry through one edit, never an annulment plus a booking', async () => {
    const { service, recorded } = serviceWith();

    const edited = await service.editEntry(anEdit(), REQUESTER);

    expect(recorded.transitions).toEqual([]);
    expect(recorded.booked).toEqual([]);
    expect(recorded.edits).toHaveLength(1);
    expect(recorded.edits[0]?.command).toMatchObject({
      siteId: SITE,
      entryId: 'entry-1',
      editedById: USER,
    });
    expect(recorded.edits[0]?.edit).toMatchObject({
      startsAt: NINE,
      endsAt: NINE_TWENTY,
    });
    expect(edited.entry.id).toBe('entry-1');
  });

  it('AG-050 keeps the channel it had when none is sent', async () => {
    const { service, recorded } = serviceWith();

    await service.editEntry(anEdit(), REQUESTER);

    expect(recorded.edits[0]?.edit.bookingChannel).toBeUndefined();
  });

  it('AG-115 judges the new interval against the schedule of the NEW practitioner', async () => {
    const { service, recorded } = serviceWith();

    await service.editEntry(
      anEdit({ practitionerId: OTHER_PRACTITIONER }),
      REQUESTER,
    );

    expect(recorded.context.at(-1)?.practitionerId).toBe(OTHER_PRACTITIONER);
    expect(recorded.edits[0]?.edit.practitionerId).toBe(OTHER_PRACTITIONER);
  });

  it('AG-115 refuses to change the appointment to a service that is not an active consultation', async () => {
    const OTHER_SERVICE = '00000000-0000-4000-8000-000000000017';
    const { service, recorded } = serviceWith({ activeConsultations: [SERVICE] }); // prettier-ignore

    await expect(
      service.editEntry(anEdit({ serviceId: OTHER_SERVICE }), REQUESTER),
    ).rejects.toBeInstanceOf(ConsultationNotFoundError);
    expect(recorded.edits).toEqual([]);

    // Positive control: the active one goes through the same path.
    await service.editEntry(anEdit({ serviceId: SERVICE }), REQUESTER);
    expect(recorded.edits[0]?.edit.serviceId).toBe(SERVICE);
  });

  it('AG-115 keeps the consultation the appointment already had, even once it was retired', async () => {
    // Sending back the value it holds is not choosing it again: moving the
    // hour of an appointment must not fail because its consultation was
    // deactivated after it was booked (SP-024: it rules forwards).
    const { service, recorded } = serviceWith({
      activeConsultations: [],
      entry: anEntry({ id: 'entry-1', siteId: SITE, serviceId: SERVICE }),
    });

    await service.editEntry(anEdit({ serviceId: SERVICE }), REQUESTER);

    expect(recorded.consultationQueries).toEqual([]);
    expect(recorded.edits).toHaveLength(1);
  });

  it('AG-162 corrects the motive of the visit without judging any schedule', async () => {
    const { service, recorded } = serviceWith();

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', reason: '  Control de presión  ' },
      REQUESTER,
    );

    expect(recorded.context).toEqual([]);
    expect(recorded.edits[0]?.edit.reason).toBe('Control de presión');
  });

  it('AG-162 refuses to move an appointment whose patient already arrived', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({ status: 'CHECKED_IN' }),
    });

    await expect(service.editEntry(anEdit(), REQUESTER)).rejects.toBeInstanceOf(
      AgendaEntryNotEditableError,
    );
    expect(recorded.edits).toEqual([]);
  });

  it('AG-162 still corrects the room of an appointment in the waiting room', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({ status: 'CHECKED_IN' }),
    });

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', roomId: ROOM },
      REQUESTER,
    );

    expect(recorded.rooms).toEqual([ROOM]);
    expect(recorded.edits[0]?.edit.roomId).toBe(ROOM);
  });

  it('AG-162 corrects the patient of an appointment whose hour already started, without judging it as a booking', async () => {
    // The site refuses bookings in the past by default: if the correction were
    // judged like one, the attention would go to the wrong chart.
    pinClock(EIGHT);
    const { service, recorded } = serviceWith({
      siteParameters: null,
      entry: anEntry({ startsAt: new Date(Date.now() - 10 * 60_000) }),
    });

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', patientId: OTHER_PATIENT },
      REQUESTER,
    );

    expect(recorded.context).toEqual([]);
    expect(recorded.edits[0]?.edit.patientId).toBe(OTHER_PATIENT);
    // The motive was the previous patient's (review, M-2).
    expect(recorded.edits[0]?.edit.reason).toBeNull();
  });

  it('AG-162 an overbooking that keeps its hour keeps its exception', async () => {
    const { service, recorded } = serviceWith({
      entry: anEntry({ blocksCalendar: false }),
    });

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', bookingChannel: 'WALK_IN' },
      REQUESTER,
    );

    expect(recorded.edits[0]?.edit.clearOverbooking).toBeUndefined();
  });

  it('AG-063 refuses to change the patient of an appointment given from the waiting list', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({ fromWaitlist: true }),
    });

    await expect(
      service.editEntry(
        { siteId: SITE, entryId: 'entry-1', patientId: OTHER_PATIENT },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(AppointmentFromWaitlistError);
    expect(recorded.edits).toEqual([]);
  });

  it('AG-162 a moved overbooking becomes an ordinary appointment', async () => {
    const { service, recorded } = serviceWith({
      entry: anEntry({ blocksCalendar: false }),
    });

    await service.editEntry(anEdit(), REQUESTER);

    expect(recorded.edits[0]?.edit.clearOverbooking).toBe(true);
  });

  it('AG-071 answers a missing entry, a foreign one and a block the same way', async () => {
    for (const entry of [null, anEntry({ kind: 'BLOCK', patientId: null })]) {
      const { service, recorded } = serviceWith({ entry });
      await expect(
        service.editEntry(anEdit(), REQUESTER),
      ).rejects.toBeInstanceOf(AgendaEntryNotFoundError);
      expect(recorded.edits).toEqual([]);
    }
  });

  it('AG-045 refuses to move an appointment with a live attention', async () => {
    const { service } = serviceWith({
      editRead: anEditRead({ hasEncounter: true }),
    });

    await expect(service.editEntry(anEdit(), REQUESTER)).rejects.toBeInstanceOf(
      AgendaEntryHasEncounterError,
    );
  });
});

describe('editing a block (AG-164)', () => {
  const aBlock = () =>
    anEntry({ kind: 'BLOCK', patientId: null, status: 'BLOCKED' });

  it('AG-164 edits the same block and asks first whether appointments stand inside', async () => {
    const { service, recorded } = serviceWith({
      entry: aBlock(),
      editRead: anEditRead({ kind: 'BLOCK', status: 'BLOCKED' }),
    });

    await service.editBlock(
      { siteId: SITE, entryId: 'entry-1', reason: 'Congreso' },
      REQUESTER,
    );

    expect(recorded.blockingQueries).toHaveLength(1);
    expect(recorded.edits[0]?.edit.reason).toBe('Congreso');
  });

  it('AG-164 refuses with the list when the new interval holds appointments', async () => {
    const { service, recorded } = serviceWith({
      entry: aBlock(),
      blockingAppointments: [
        { id: 'entry-9', startsAt: EIGHT, endsAt: EIGHT_TWENTY },
      ],
    });

    await expect(service.editBlock(anEdit(), REQUESTER)).rejects.toBeInstanceOf(
      BlockOverlapsAppointmentsError,
    );
    expect(recorded.edits).toEqual([]);
  });
});

describe('undoing a no-show (AG-163)', () => {
  // "The same day" is the clinical day of the clock: pinned, so that a run
  // across midnight in Guayaquil cannot split it.
  beforeEach(() => {
    pinClock(EIGHT);
  });

  it('AG-163 takes the appointment back to the status it had, the same day', async () => {
    const now = new Date();
    const { service, recorded } = serviceWith({
      transitionRead: aTransitionRead({
        status: 'NO_SHOW',
        noShowAt: now,
        statusBeforeNoShow: 'CONFIRMED',
        releasedAt: now,
      }),
    });

    await service.undoNoShow({ siteId: SITE, entryId: 'entry-1' }, REQUESTER);

    expect(recorded.transitions[0]?.change).toMatchObject({
      to: 'CONFIRMED',
      effects: { noShowAt: null, releasedAt: null },
    });
  });

  it('AG-163 AG-221 declares who undoes it, from where and when, so the base traces the mark it clears (D-387 §1)', async () => {
    const now = new Date();
    const { service, recorded } = serviceWith({
      transitionRead: aTransitionRead({
        status: 'NO_SHOW',
        noShowAt: now,
        statusBeforeNoShow: 'BOOKED',
      }),
    });

    await service.undoNoShow({ siteId: SITE, entryId: 'entry-1' }, REQUESTER, {
      ip: '10.0.0.7',
      userAgent: 'prueba-d387',
    });

    const command = recorded.transitions[0]?.command;
    expect(command).toMatchObject({
      changedById: REQUESTER.userId,
      actor: { ip: '10.0.0.7', userAgent: 'prueba-d387' },
    });
    expect(command?.actor?.at.getTime()).toBeGreaterThanOrEqual(now.getTime());
  });

  it('AG-163 refuses it on a later day', async () => {
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000);
    const { service } = serviceWith({
      transitionRead: aTransitionRead({
        status: 'NO_SHOW',
        noShowAt: yesterday,
        statusBeforeNoShow: 'BOOKED',
        releasedAt: yesterday,
      }),
    });

    await expect(
      service.undoNoShow({ siteId: SITE, entryId: 'entry-1' }, REQUESTER),
    ).rejects.toBeInstanceOf(NoShowUndoExpiredError);
  });

  it('AG-163 refuses it on an appointment that is not a no-show', async () => {
    const { service } = serviceWith();

    await expect(
      service.undoNoShow({ siteId: SITE, entryId: 'entry-1' }, REQUESTER),
    ).rejects.toBeInstanceOf(InvalidAgendaTransitionError);
  });
});

describe('correcting the emergency call (AG-132)', () => {
  it('AG-132 the correction keeps the call of the arrival and flags it now', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({
        status: 'CHECKED_IN',
        emergencyAssessedAt: EIGHT,
        emergencyAssessedById: DOCTOR_USER,
      }),
    });

    await service.correctEmergency(
      { siteId: SITE, entryId: 'entry-1', emergency: true, emergencyNote: 'Dolor torácico', mayWriteRecord: false }, // prettier-ignore
      REQUESTER,
    );

    const emergency = recorded.edits[0]?.edit.emergency;
    // The art. 10 record of the arrival does not move.
    expect(emergency?.assessedAt).toEqual(EIGHT);
    expect(emergency?.assessedById).toBe(DOCTOR_USER);
    expect(emergency?.flaggedById).toBe(USER);
    expect(emergency?.note).toBe('Dolor torácico');
  });

  it('AG-174 after the stay, the correction asks for record:write, and without it refuses', async () => {
    for (const status of [
      'FULFILLED',
      'LEFT_WITHOUT_BEING_SEEN',
      'CANCELLED',
    ] as const) {
      const { service, recorded } = serviceWith({
        editRead: anEditRead({
          status,
          emergencyAssessedAt: EIGHT,
          emergencyAssessedById: DOCTOR_USER,
        }),
      });

      await expect(
        service.correctEmergency(
          { siteId: SITE, entryId: 'entry-1', emergency: true, mayWriteRecord: false }, // prettier-ignore
          REQUESTER,
        ),
      ).rejects.toBeInstanceOf(EmergencyCorrectionNeedsClinicalPermissionError);
      expect(recorded.edits).toEqual([]);
    }
  });

  it('AG-174 after the stay, whoever writes the record corrects it, and the arrival call stays', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({
        status: 'FULFILLED',
        emergencyAssessedAt: EIGHT,
        emergencyAssessedById: DOCTOR_USER,
      }),
    });

    await service.correctEmergency(
      { siteId: SITE, entryId: 'entry-1', emergency: true, mayWriteRecord: true }, // prettier-ignore
      REQUESTER,
    );

    const emergency = recorded.edits[0]?.edit.emergency;
    expect(emergency?.assessedAt).toEqual(EIGHT);
    expect(emergency?.flaggedById).toBe(USER);
  });

  it('AG-174 with the patient in the building, agenda:write is enough (control)', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({
        status: 'IN_PROGRESS',
        emergencyAssessedAt: EIGHT,
        emergencyAssessedById: DOCTOR_USER,
      }),
    });

    await service.correctEmergency(
      { siteId: SITE, entryId: 'entry-1', emergency: false, mayWriteRecord: false }, // prettier-ignore
      REQUESTER,
    );

    expect(recorded.edits).toHaveLength(1);
  });

  it('AG-129 a correction to «sí» with the patient here notifies; again «sí», or after the stay, does not', async () => {
    const present = serviceWith({
      editRead: anEditRead({
        status: 'CHECKED_IN',
        emergencyAssessedAt: EIGHT,
        emergencyAssessedById: DOCTOR_USER,
      }),
    });
    await present.service.correctEmergency(
      { siteId: SITE, entryId: 'entry-1', emergency: true, mayWriteRecord: false }, // prettier-ignore
      REQUESTER,
    );
    expect(present.recorded.edits[0]?.edit.emergencyAlert?.raisedById).toBe(
      USER,
    );

    const already = serviceWith({
      editRead: anEditRead({
        status: 'CHECKED_IN',
        emergencyAssessedAt: EIGHT,
        emergencyAssessedById: DOCTOR_USER,
        emergencyFlaggedAt: EIGHT,
      }),
    });
    await already.service.correctEmergency(
      { siteId: SITE, entryId: 'entry-1', emergency: true, mayWriteRecord: false }, // prettier-ignore
      REQUESTER,
    );
    expect(already.recorded.edits[0]?.edit.emergencyAlert).toBeUndefined();

    const gone = serviceWith({
      editRead: anEditRead({
        status: 'FULFILLED',
        emergencyAssessedAt: EIGHT,
        emergencyAssessedById: DOCTOR_USER,
      }),
    });
    await gone.service.correctEmergency(
      { siteId: SITE, entryId: 'entry-1', emergency: true, mayWriteRecord: true }, // prettier-ignore
      REQUESTER,
    );
    expect(gone.recorded.edits[0]?.edit.emergencyAlert).toBeUndefined();
  });

  it('AG-132 corrects only a call that was made', async () => {
    const { service } = serviceWith();

    await expect(
      service.correctEmergency(
        { siteId: SITE, entryId: 'entry-1', emergency: false, mayWriteRecord: true }, // prettier-ignore
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(AgendaEntryNotEditableError);
  });
});

describe('the versions of an appointment (AG-168)', () => {
  it('AG-168 answers what storage keeps, and nothing for a foreign entry', async () => {
    const version: AgendaEntryVersion = {
      version: 1,
      replacedAt: EIGHT,
      replacedBy: { id: USER, name: 'Rosa Cedeño' },
      startsAt: EIGHT,
      endsAt: EIGHT_TWENTY,
      practitionerId: PRACTITIONER,
      roomId: null,
      serviceId: null,
      bookingChannel: 'PHONE',
      patientId: PATIENT,
      blocksCalendar: true,
      emergencyFlagged: null,
    };
    const { service } = serviceWith({ versions: [version] });
    await expect(
      service.entryVersions({ siteId: SITE, entryId: 'entry-1' }),
    ).resolves.toEqual([version]);

    const foreign = serviceWith({ entry: null });
    await expect(
      foreign.service.entryVersions({ siteId: SITE, entryId: 'entry-1' }),
    ).rejects.toBeInstanceOf(AgendaEntryNotFoundError);
  });
});

/**
 * The availability view, against doubles of the port.
 *
 * WHAT IS BEING VERIFIED HERE is the wiring, not the arithmetic: the grid
 * itself is `deriveAvailability`, already exercised in
 * `domain/slot-availability.spec.ts` without a database. What only this layer
 * can get wrong is which window it asks the port for — and it has to be the
 * Ecuadorian one — and whether it reuses that one derivation instead of
 * growing a second.
 */
describe('the availability view', () => {
  it('AG-010 asks the port for the rules and the occupancy of the whole range', async () => {
    const { service, recorded } = serviceWith();

    await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: parseClinicalDate('2026-09-14'),
      to: parseClinicalDate('2026-09-16'),
    });

    expect(recorded.availability[0]).toEqual({
      practitionerId: PRACTITIONER,
      siteId: SITE,
      fromDate: '2026-09-14',
      toDate: '2026-09-16',
      // Wednesday the 16th ends at 05:00Z on the 17th in Ecuador.
      from: new Date('2026-09-14T05:00:00Z'),
      untilExclusive: new Date('2026-09-17T05:00:00Z'),
    });
  });

  it('AG-001 bounds the availability range in America/Guayaquil while the host clock is elsewhere', async () => {
    // Node re-reads `process.env.TZ`, so this really moves the host's clock.
    // 12 August 2026 in Tokyo begins nine hours before it begins anywhere, and
    // a range cut with the host's offset would start the day on the 11th in
    // Ecuador and end it fourteen hours early.
    const originalTz = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';

    try {
      const { service, recorded } = serviceWith();

      await service.availability({
        siteId: SITE,
        practitionerId: PRACTITIONER,
        from: parseClinicalDate('2026-08-12'),
        to: parseClinicalDate('2026-08-12'),
      });

      expect(recorded.availability[0]).toMatchObject({
        from: new Date('2026-08-12T05:00:00Z'),
        untilExclusive: new Date('2026-08-13T05:00:00Z'),
      });
    } finally {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    }
  });

  it('AG-003 derives the free slots of the range and writes nothing', async () => {
    const { service, recorded } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [RULE],
        entries: [anOccupancy()],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    // 08:00–12:00 in slots of twenty is twelve; the taken one is subtracted.
    expect(view.slots).toHaveLength(11);
    expect(view.slots.map((slot) => slot.startsAt.toISOString())).not.toContain(
      EIGHT.toISOString(),
    );
    // Nothing is stored: a free slot is a derivation, never a row.
    expect(recorded.booked).toEqual([]);
  });

  it('AG-011 keeps listing an entry booked under a rule that is no longer in force', async () => {
    const { service } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: [null],
        },
        // The rule expired the day before the appointment it produced.
        rules: [{ ...RULE, validTo: parseClinicalDate('2026-09-13') }],
        entries: [anOccupancy()],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
    // The patient will still turn up. Hiding the appointment with the rule
    // would remove it from the screen and from nowhere else.
    expect(view.occupied.map((entry) => entry.id)).toEqual(['entry-1']);
  });

  it('AG-013 offers no slot while the practitioner is not schedulable', async () => {
    const { service } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: false,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [RULE],
        entries: [anOccupancy()],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
    expect(view.occupied).toHaveLength(1);
  });

  it('AG-014 offers no slot at a site the practitioner is not linked to', async () => {
    const { service } = serviceWith({
      availability: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: ['00000000-0000-4000-8000-00000000000f'],
          attendScopes: [null],
        },
        rules: [RULE],
        entries: [],
      },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
  });

  it('offers no slot for a practitioner the register does not know', async () => {
    // `null` is what the port answers for an identifier that matches nobody.
    // Treating it as "schedulable, linked to every site" would offer slots of
    // somebody who does not exist.
    const { service } = serviceWith({
      availability: { practitioner: null, rules: [RULE], entries: [] },
    });

    const view = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(view.slots).toEqual([]);
    expect(view.occupied).toEqual([]);
  });

  it('AG-227 answers several practitioners in one call, each as AG-010 would, in the order asked', async () => {
    const OTHER = '00000000-0000-4000-8000-0000000000a2';
    const { service, recorded } = serviceWith();

    const views = await service.availabilities({
      siteId: SITE,
      practitionerIds: [OTHER, PRACTITIONER],
      from: DATE,
      to: DATE,
    });
    const alone = await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(views.map((view) => view.practitionerId)).toEqual([OTHER, PRACTITIONER]); // prettier-ignore
    expect(views[1]?.view).toEqual(alone);
    expect(recorded.availability.map((asked) => asked.practitionerId)).toEqual([OTHER, PRACTITIONER, PRACTITIONER]); // prettier-ignore
  });

  it('AG-227 reads the site once and derives a bounded number of practitioners at a time', async () => {
    const { repository } = repositoryDouble();
    let siteReads = 0;
    let running = 0;
    let peak = 0;
    const readSite = repository.siteParametersFor.bind(repository);
    repository.siteParametersFor = (siteId) => {
      siteReads += 1;
      return readSite(siteId);
    };
    const readContext = repository.availabilityContextFor.bind(repository);
    repository.availabilityContextFor = async (query) => {
      running += 1;
      peak = Math.max(peak, running);
      await Promise.resolve();
      try {
        return await readContext(query);
      } finally {
        running -= 1;
      }
    };
    const { alerts, bus } = effectsDouble();
    const service = new AgendaService(repository, loggerDouble().logger, alerts, bus); // prettier-ignore
    const ids = Array.from({ length: 10 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`); // prettier-ignore

    const views = await service.availabilities({ siteId: SITE, practitionerIds: ids, from: DATE, to: DATE }); // prettier-ignore

    expect(views.map((view) => view.practitionerId)).toEqual(ids);
    expect(siteReads).toBe(1);
    expect(peak).toBe(AVAILABILITY_BATCH_CONCURRENCY);
  });

  it('AG-072 records no chart access while deriving availability', async () => {
    const { service } = serviceWith();

    await service.availability({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      from: DATE,
      to: DATE,
    });

    expect(Object.keys(service)).not.toContain('audit');
  });
});

describe('las listas de referencia', () => {
  // Pass-throughs a propósito: la política es el ALCANCE que llega como
  // argumento (AG-107) y la consulta filtrada del adaptador (AG-108), probada
  // contra PostgreSQL real en agenda-http.spec.ts. Aquí solo se clava que el
  // servicio no altera ni el filtro ni el resultado por el camino.
  it('AG-107 entrega al repositorio exactamente el alcance recibido', async () => {
    const scopes: unknown[] = [];
    const { service } = serviceWith();
    const spied = new AgendaService(
      {
        ...repositoryDouble().repository,
        listSites: (scope) => {
          scopes.push(scope);
          return Promise.resolve([{ id: 'site-1', name: 'Sede Norte' }]);
        },
      },
      loggerDouble().logger,
      effectsDouble().alerts,
      effectsDouble().bus,
    );

    await expect(spied.sitesFor(['site-1'])).resolves.toEqual([
      { id: 'site-1', name: 'Sede Norte' },
    ]);
    await spied.sitesFor('all');
    expect(scopes).toEqual([['site-1'], 'all']);
    expect(service).toBeDefined();
  });

  it('AG-108 delega la sede sin transformarla', async () => {
    const asked: string[] = [];
    const spied = new AgendaService(
      {
        ...repositoryDouble().repository,
        listSchedulablePractitioners: (siteId) => {
          asked.push(siteId);
          return Promise.resolve([
            {
              id: 'p-1',
              userId: 'u-1',
              fullName: 'Ana Villacís',
              specialties: [],
            },
          ]);
        },
      },
      loggerDouble().logger,
      effectsDouble().alerts,
      effectsDouble().bus,
    );

    await expect(spied.schedulablePractitioners('site-9')).resolves.toEqual([
      { id: 'p-1', userId: 'u-1', fullName: 'Ana Villacís', specialties: [] },
    ]);
    expect(asked).toEqual(['site-9']);
  });

  it('AG-112 pide las consultas por especialidad y no por sede', async () => {
    // La sede de la ruta AUTORIZA (AG-071) y no filtra: un servicio es
    // de la clínica. Si algún día llegara hasta el repositorio sería porque
    // alguien creyó que acota, y acotar por ella daría listas distintas en
    // dos sedes para el mismo catálogo.
    const asked: unknown[] = [];
    const spied = new AgendaService(
      {
        ...repositoryDouble().repository,
        listConsultations: (...args) => {
          asked.push(args);
          return Promise.resolve([
            {
              id: 'st-1',
              name: 'Control',
              durationMinutes: 20,
              visitKind: 'FOLLOW_UP',
            },
          ]);
        },
      },
      loggerDouble().logger,
      effectsDouble().alerts,
      effectsDouble().bus,
    );

    await expect(spied.consultationsOf('sp-1')).resolves.toEqual([
      {
        id: 'st-1',
        name: 'Control',
        durationMinutes: 20,
        visitKind: 'FOLLOW_UP',
      },
    ]);
    expect(asked).toEqual([['sp-1']]);
  });
});

/**
 * E4 — el sobrecupo y el bloqueo, contra dobles del puerto.
 *
 * LO QUE NO SE PRUEBA AQUÍ, y es la mitad importante: que la base cuente los
 * sobrecupos del día correcto, que el `EXCLUDE` arbitre el bloqueo y que
 * `agenda_entry_overbooking_coherence` impida un sobrecupo sin constancia. Un
 * doble que devuelve lo que le pedimos no demuestra ninguna de las tres:
 * viven en `test/integration/agenda-overbooking.spec.ts` contra PostgreSQL de
 * verdad. Aquí está lo que decide el servicio: qué comprueba, en qué orden, y
 * que no escribe nada cuando rechaza.
 */
describe('AG-035 el sobrecupo', () => {
  const OVERBOOKING = {
    overbooking: { reason: '  Urgencia dental  ', authorisedById: DOCTOR_USER },
  };

  it('AG-035 escribe el sobrecupo con su motivo y su autorizador', async () => {
    const { service, recorded } = serviceWith();

    await service.book({ ...aBooking(), ...OVERBOOKING }, REQUESTER);

    expect(recorded.booked[0]).toMatchObject({
      // AG-029: quien reserva sigue siendo quien reserva…
      createdById: USER,
      // …y quien autoriza es otro. Ésa es la separación entera (AG-103).
      overbooking: {
        authorisedById: DOCTOR_USER,
        // Recortado: lo que se comprobó es lo que se guarda, y la base rechaza
        // un motivo en blanco.
        reason: 'Urgencia dental',
      },
    });
  });

  it('AG-036 devuelve el indicador y el motivo del sobrecupo en la respuesta', async () => {
    // Sin esto el listado no puede distinguirlo «sin consultar otra vez», que
    // es literalmente lo que pide el requisito.
    const { service } = serviceWith({
      entries: [
        anEntry({
          blocksCalendar: false,
          overbookingReason: 'Urgencia dental',
          overbookingAuthorisedById: DOCTOR_USER,
        }),
      ],
    });

    const [entry] = await service.dailyAgenda({ siteId: SITE, date: DATE });

    expect(entry).toMatchObject({
      blocksCalendar: false,
      overbookingReason: 'Urgencia dental',
    });
  });

  it('AG-035 admite el sobrecupo sin motivo y guarda solo el autorizador', async () => {
    const { service, recorded } = serviceWith();

    await service.book(
      {
        ...aBooking(),
        overbooking: { reason: '   ', authorisedById: DOCTOR_USER },
      },
      REQUESTER,
    );

    expect(recorded.booked[0]?.overbooking).toEqual({
      reason: null,
      authorisedById: DOCTOR_USER,
    });
  });

  it('AG-028, AG-104 admite el intervalo fuera de la rejilla cuando se declara sobrecupo', async () => {
    // Es la contrapartida de D-007: meter a alguien a las 08:10 sigue siendo
    // posible por la vía que exige motivo y deja constancia.
    const { service, recorded } = serviceWith();
    const eightTen = new Date('2026-09-14T13:10:00Z');
    const eightThirty = new Date('2026-09-14T13:30:00Z');

    await service.book(
      {
        ...aBooking(),
        startsAt: eightTen,
        endsAt: eightThirty,
        ...OVERBOOKING,
      },
      REQUESTER,
    );

    expect(recorded.booked).toHaveLength(1);
  });

  it('AG-039 rechaza el sobrecupo en una sede que no lo admite, sin preguntar nada más', async () => {
    // Y el orden importa: comprobar el motivo o el autorizador antes que el
    // interruptor mandaría a recepción a rellenar un formulario para una
    // excepción que esta sede no hace.
    const { service, recorded } = serviceWith({
      siteParameters: {
        minLeadMinutes: 0,
        maxLeadDays: 180,
        allowPastBooking: true,
        slotAtomMinutes: 20,
        overbookingEnabled: false,
      },
    });

    await expect(
      service.book(
        { ...aBooking(), overbooking: { authorisedById: DOCTOR_USER } },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(OverbookingNotAllowedError);

    expect(recorded.booked).toEqual([]);
    expect(recorded.authoriserQueries).toEqual([]);
    expect(recorded.overbookingCounts).toEqual([]);
  });

  it('AG-103 rechaza que quien reserva se autorice a sí mismo, y no crea la entrada', async () => {
    const { service, recorded } = serviceWith();

    await expect(
      service.book(
        {
          ...aBooking(),
          overbooking: { reason: 'Urgencia', authorisedById: USER },
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(SelfAuthorisationDeniedError);

    expect(recorded.booked).toEqual([]);
  });

  it('AG-101 pregunta por los permisos del AUTORIZADOR en ESA sede, no por los de quien reserva', async () => {
    // Si preguntara por quien reserva, la separación de personas sería
    // decorado: recepción nombraría a un médico y la comprobación miraría sus
    // propios permisos, que ya incluyen `agenda:write`.
    const { service, recorded } = serviceWith();

    await service.book({ ...aBooking(), ...OVERBOOKING }, REQUESTER);

    expect(recorded.authoriserQueries).toEqual([
      { userId: DOCTOR_USER, siteId: SITE },
    ]);
  });

  it('AG-101 rechaza al autorizador sin el permiso que la sede exige, y no crea la entrada', async () => {
    const { service, recorded } = serviceWith({
      authoriserPermissions: ['agenda:read', 'agenda:write'],
    });

    await expect(
      service.book({ ...aBooking(), ...OVERBOOKING }, REQUESTER),
    ).rejects.toBeInstanceOf(OverbookingNotAuthorisedError);

    expect(recorded.booked).toEqual([]);
  });

  it('AG-100 cuenta el tope del día en America/Guayaquil y no en UTC', async () => {
    /**
     * EL BORDE QUE IMPORTA. Un sobrecupo de las 19:30 en Ecuador es
     * `2026-09-15T00:30:00Z`: contado en UTC caería en el día siguiente, y el
     * tope dejaría de limitar las tardes, que es justo cuando se abusa de él.
     */
    const halfSevenPM = new Date('2026-09-15T00:30:00Z');
    const { service, recorded } = serviceWith();

    await service.book(
      {
        ...aBooking(),
        startsAt: halfSevenPM,
        endsAt: new Date('2026-09-15T00:50:00Z'),
        ...OVERBOOKING,
      },
      REQUESTER,
    );

    expect(recorded.overbookingCounts[0]).toMatchObject({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      // El 14 de septiembre en Ecuador, no el 15 en UTC.
      from: new Date('2026-09-14T05:00:00Z'),
      untilExclusive: new Date('2026-09-15T05:00:00Z'),
    });
  });

  it('AG-100 rechaza el sobrecupo que pasaría del tope de la sede, indicándolo', async () => {
    const { service, recorded } = serviceWith({ overbookingCount: 2 });

    const rejection = await service
      .book({ ...aBooking(), ...OVERBOOKING }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(OverbookingLimitReachedError);
    expect((rejection as OverbookingLimitReachedError).params).toEqual({
      cap: 2,
    });
    expect(recorded.booked).toEqual([]);
  });
});

describe('AG-037 el bloqueo de agenda', () => {
  const aBlock = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    practitionerId: PRACTITIONER,
    startsAt: EIGHT,
    endsAt: EIGHT_TWENTY,
    ...overrides,
  });

  it('AG-037 crea el bloqueo sin paciente y sin canal', async () => {
    const { service, recorded } = serviceWith();

    const entry = await service.blockAgenda(
      aBlock({ reason: 'Quirófano' }),
      REQUESTER,
    );

    expect(recorded.blocked[0]).toMatchObject({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      reason: 'Quirófano',
      createdById: USER,
    });
    expect(entry.kind).toBe('BLOCK');
    expect(entry.patientId).toBeNull();
  });

  it('AG-038 rechaza el bloqueo enumerando las citas que lo impiden', async () => {
    const { service, recorded } = serviceWith({
      blockingAppointments: [
        { id: 'entry-a', startsAt: EIGHT, endsAt: EIGHT_TWENTY },
        {
          id: 'entry-b',
          startsAt: new Date('2026-09-14T13:40:00Z'),
          endsAt: new Date('2026-09-14T14:00:00Z'),
        },
      ],
    });

    const rejection = await service
      .blockAgenda(aBlock(), REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(BlockOverlapsAppointmentsError);
    const problem = rejection as BlockOverlapsAppointmentsError;
    // ENUMERARLAS es la mitad útil: sin la lista hay que buscarlas a mano.
    expect(problem.params).toMatchObject({
      blockingCount: 2,
      blockingEntryIds: 'entry-a,entry-b',
    });
    // Y las horas, en hora de pared ecuatoriana (AG-001).
    expect(problem.fieldErrors?.[0]?.message).toContain('08:00');
    expect(problem.fieldErrors?.[0]?.message).toContain('08:40');
    // AG-038: rechazado, no escrito.
    expect(recorded.blocked).toEqual([]);
  });

  it('AG-072, AG-074 no nombra al paciente de ninguna de esas citas', async () => {
    // SC-006. El mensaje llega al registro y a una captura de soporte; AG-109
    // concede el nombre al LISTADO del día, que es otra ruta con su permiso.
    const { service } = serviceWith({
      blockingAppointments: [
        { id: 'entry-a', startsAt: EIGHT, endsAt: EIGHT_TWENTY },
      ],
    });

    const rejection = (await service
      .blockAgenda(aBlock(), REQUESTER)
      .catch((error: unknown) => error)) as BlockOverlapsAppointmentsError;

    const served = JSON.stringify({
      message: rejection.message,
      params: rejection.params,
      fieldErrors: rejection.fieldErrors,
      userTitle: rejection.userTitle,
    });
    expect(served).not.toContain('Guamán');
    expect(served).not.toContain(PATIENT);
  });

  it('AG-105 rechaza el bloqueo de un consultorio de otra sede', async () => {
    const { service, recorded } = serviceWith({ roomSiteId: OTHER_SITE });

    await expect(
      service.blockAgenda(aBlock({ roomId: ROOM }), REQUESTER),
    ).rejects.toBeInstanceOf(RoomNotInSiteError);

    expect(recorded.blocked).toEqual([]);
  });
});

describe('AG-080 la tasa de inasistencia', () => {
  const cell = (overrides: Partial<NoShowCountRow> = {}): NoShowCountRow => ({
    siteId: SITE,
    siteName: 'Sede Norte',
    practitionerId: PRACTITIONER,
    practitionerName: 'Ana Vera',
    bookingChannel: 'PHONE',
    status: 'FULFILLED',
    count: 1,
    ...overrides,
  });

  it('AG-071 entrega al repositorio exactamente el alcance recibido, no una sede pedida', async () => {
    // Lo único que separa a recepción de Norte de las cifras de Sur: la ruta
    // declara `'query'`, así que el guard no puede estrecharla y esto sí.
    const { service, recorded } = serviceWith();

    await service.noShowRate({
      sites: [SITE],
      from: parseClinicalDate('2026-09-01'),
      to: parseClinicalDate('2026-09-30'),
    });

    expect(recorded.noShowQueries).toHaveLength(1);
    expect(recorded.noShowQueries[0]?.sites).toEqual([SITE]);
  });

  it('AG-001 pide la ventana en instantes ecuatorianos y no fechas sueltas', async () => {
    const { service, recorded } = serviceWith();

    await service.noShowRate({
      sites: 'all',
      from: parseClinicalDate('2026-09-01'),
      to: parseClinicalDate('2026-09-29'),
    });

    // 00:00 del 1 y 00:00 del 30, en Ecuador. El adaptador nunca ve una fecha,
    // así que no hay `::date` que pueda resolverse con el huso de la sesión.
    expect(recorded.noShowQueries[0]?.from.toISOString()).toBe(
      '2026-09-01T05:00:00.000Z',
    );
  });

  it('AG-081 cierra la ventana en el instante actual y lo dice en la respuesta', async () => {
    // The clock inside the range: with the real one, the range stops reaching
    // "now" once the year it names is over.
    pinClock(EIGHT);
    const { service, recorded } = serviceWith();

    // Un rango que llega hasta 2027: nada de eso ha podido faltar todavía.
    const report = await service.noShowRate({
      sites: 'all',
      from: parseClinicalDate('2026-01-01'),
      to: parseClinicalDate('2026-12-31'),
    });

    const countedUntil = report.countedUntil.getTime();
    expect(countedUntil).toBe(EIGHT.getTime());
    // Y es EL MISMO instante que se le pidió a la base: una segunda lectura
    // del reloj dejaría la cifra y su etiqueta describiendo periodos distintos.
    expect(recorded.noShowQueries[0]?.untilExclusive.getTime()).toBe(
      countedUntil,
    );
  });

  it('AG-080 reduce el cubo del repositorio sin recontarlo por su cuenta', async () => {
    const { service } = serviceWith({
      noShowCounts: [
        cell({ status: 'NO_SHOW', count: 2 }),
        cell({ status: 'FULFILLED', count: 8 }),
        // AG-081: la base las devuelve y el dominio las descarta.
        cell({ status: 'CANCELLED', count: 5 }),
      ],
    });

    const report = await service.noShowRate({
      sites: 'all',
      from: parseClinicalDate('2026-09-01'),
      to: parseClinicalDate('2026-09-30'),
    });

    expect(report.overall).toMatchObject({ noShow: 2, total: 10, rate: 0.2 });
    expect(report.bySite).toHaveLength(1);
    expect(report.byChannel).toHaveLength(1);
  });
});

describe('AG-141 the late arrival of a range', () => {
  it('AG-141 bounds the range as inclusive Ecuadorian days and does not close it at «now»', async () => {
    const { service, recorded } = serviceWith({
      lateArrivalRows: [
        {
          siteId: SITE,
          siteName: 'Norte',
          practitionerId: PRACTITIONER,
          practitionerName: 'Ana Villacís',
          startsAt: EIGHT,
          checkedInAt: new Date(EIGHT.getTime() + 40 * 60_000),
          graceMinutes: 15,
          admittedLate: false,
        },
      ],
    });

    const report = await service.lateArrival({
      sites: [SITE],
      from: DATE,
      to: DATE,
    });

    const window = recorded.lateArrivalQueries[0];
    expect(window?.sites).toEqual([SITE]);
    // [00:00, 24:00) in Guayaquil: 05:00Z to 05:00Z.
    expect(window?.from.toISOString().slice(11)).toBe('05:00:00.000Z');
    expect(
      (window!.untilExclusive.getTime() - window!.from.getTime()) / 3_600_000,
    ).toBe(24);
    expect(report.overall).toEqual({
      arrivals: 1,
      late: 1,
      medianDelayMinutes: 40,
    });
  });
});

/**
 * E14 (D-306 §1–§2, D-307). The walk-in and the waiting room's colours. The
 * clock is the host's: nothing here depends on the hour, only on the
 * distances the service computes from the same «now».
 */
describe('the walk-in (E14)', () => {
  const aWalkIn = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    patientId: PATIENT,
    practitionerId: PRACTITIONER,
    reason: 'Dolor de garganta',
    emergency: false,
    ...overrides,
  });

  it('AG-190 writes the walk-in arrived now, one slot of the site long, with the art. 10 call', async () => {
    const { service, recorded } = serviceWith();
    const before = Date.now();

    await service.registerWalkIn(aWalkIn(), REQUESTER);

    const [written] = recorded.walkIns;
    expect(written?.walkIn.startsAt.getTime()).toBeGreaterThanOrEqual(before);
    // The site's slot of the double is twenty minutes.
    expect(
      (written?.walkIn.endsAt.getTime() ?? 0) -
        (written?.walkIn.startsAt.getTime() ?? 0),
    ).toBe(20 * 60_000);
    expect(written?.walkIn.createdById).toBe(USER);
    expect(written?.change.to).toBe('CHECKED_IN');
    expect(written?.change.effects.emergencyAssessedById).toBe(USER);
    expect(written?.change.effects.subjectStatus).toBe('ARRIVED');
    expect(written?.change.emergencyAlert).toBeUndefined();
    expect(written?.change.triage).toBeUndefined();
  });

  it('AG-190 refuses a walk-in without the emergency call, before writing anything', async () => {
    const { service, recorded } = serviceWith();

    await expect(
      service.registerWalkIn(aWalkIn({ emergency: undefined }), REQUESTER),
    ).rejects.toBeInstanceOf(EmergencyAssessmentRequiredError);
    expect(recorded.walkIns).toHaveLength(0);
  });

  it('AG-190 raises the emergency notice and gives the colour in the same arrival', async () => {
    const { service, recorded } = serviceWith();

    const outcome = await service.registerWalkIn(
      aWalkIn({ emergency: true, triageLevel: 'RED' }),
      REQUESTER,
    );

    const change = recorded.walkIns[0]?.change;
    expect(change?.emergencyAlert?.raisedById).toBe(USER);
    expect(change?.triage).toMatchObject({ level: 'RED', assignedById: USER });
    // AG-199: a red arrival is said on the site's live channel.
    expect(outcome.priorityArrival).toBe(true);
  });

  it('AG-190 refuses a merged chart with the surviving number', async () => {
    const { service, recorded } = serviceWith({
      patient: { id: PATIENT, mergedIntoMrn: 'HC-000123' },
    });

    await expect(
      service.registerWalkIn(aWalkIn(), REQUESTER),
    ).rejects.toBeInstanceOf(PatientMergedError);
    expect(recorded.walkIns).toHaveLength(0);
  });

  it('AG-190 refuses a practitioner who does not work at the site, saying no more than a booking would', async () => {
    const { service } = serviceWith({
      context: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [],
          attendScopes: [null],
        },
        rules: [],
      },
    });

    await expect(
      service.registerWalkIn(aWalkIn(), REQUESTER),
    ).rejects.toBeInstanceOf(OutsideScheduleRuleError);
  });

  it('AG-218 refuses a walk-in with a practitioner whose account holds no clinical role at the site', async () => {
    const { service, recorded } = serviceWith({
      context: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: ['00000000-0000-4000-8000-00000000000f'],
        },
        rules: [],
      },
    });

    await expect(
      service.registerWalkIn(aWalkIn(), REQUESTER),
    ).rejects.toBeInstanceOf(PractitionerCannotAttendAtSiteError);
    expect(recorded.walkIns).toHaveLength(0);
  });

  it('AG-203 refuses a second walk-in of a patient already in the room, naming the row', async () => {
    const { service, recorded } = serviceWith({
      sameDay: [{ id: 'in-room', status: 'CHECKED_IN', startsAt: new Date() }],
    });

    const refusal = service.registerWalkIn(aWalkIn(), REQUESTER);
    await expect(refusal).rejects.toBeInstanceOf(PatientAlreadyWaitingError);
    await expect(refusal).rejects.toMatchObject({
      params: { entryId: 'in-room' },
    });
    expect(recorded.walkIns).toHaveLength(0);
  });

  it('AG-203 sends a patient with an appointment today to that appointment', async () => {
    const at = new Date(Date.now() + 60 * 60_000);
    const { service, recorded } = serviceWith({
      sameDay: [{ id: 'booked', status: 'BOOKED', startsAt: at }],
    });

    await expect(
      service.registerWalkIn(aWalkIn({ emergency: true }), REQUESTER),
    ).rejects.toBeInstanceOf(PatientHasAppointmentTodayError);
    expect(recorded.walkIns).toHaveLength(0);
  });

  it('AG-190 logs the site and the fact, never the motive', async () => {
    const { service, lines } = serviceWith();

    await service.registerWalkIn(aWalkIn(), REQUESTER);

    expect(JSON.stringify(lines)).toContain('AGENDA_WALK_IN_REGISTERED');
    expect(JSON.stringify(lines)).not.toContain('garganta');
  });

  it('AG-192 proposes the practitioner when only one is on duty', async () => {
    const { service } = serviceWith({
      onDuty: [{ id: PRACTITIONER, name: 'Ana Ruiz' }],
    });

    await expect(service.walkInPractitioners(SITE)).resolves.toEqual({
      practitioners: [{ id: PRACTITIONER, name: 'Ana Ruiz' }],
      proposedId: PRACTITIONER,
    });
  });

  it("AG-192 proposes nobody when several are on duty: choosing is reception's", async () => {
    const { service } = serviceWith({
      onDuty: [
        { id: PRACTITIONER, name: 'Ana Ruiz' },
        { id: OTHER_PRACTITIONER, name: 'Luis Mora' },
      ],
    });

    const answer = await service.walkInPractitioners(SITE);
    expect(answer.proposedId).toBeNull();
    expect(answer.practitioners).toHaveLength(2);
  });
});

describe('the waiting room colours (E14)', () => {
  const aTriage = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    entryId: 'entry-1',
    level: 'YELLOW' as const,
    ...overrides,
  });

  it('AG-193 gives the colour with who and when', async () => {
    const { service, recorded } = serviceWith();

    await service.assignTriage(aTriage(), REQUESTER);

    expect(recorded.triages[0]).toMatchObject({
      level: 'YELLOW',
      assignedById: USER,
    });
    expect(recorded.triages[0]?.at).toBeInstanceOf(Date);
  });

  it('AG-193 refuses a colour to a patient who is already with the doctor', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'RECEIVING_CARE',
        triageLevel: 'GREEN',
      },
    });

    await expect(
      service.assignTriage(aTriage(), REQUESTER),
    ).rejects.toBeInstanceOf(TriageNotWaitingError);
    expect(recorded.triages).toHaveLength(0);
  });

  it('AG-193 refuses a colour to an appointment cancelled with the patient still marked in the room', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CANCELLED',
        releasedAt: new Date(),
        subjectStatus: 'ARRIVED',
        triageLevel: null,
      },
    });

    await expect(
      service.assignTriage(aTriage({ level: 'RED' }), REQUESTER),
    ).rejects.toBeInstanceOf(TriageNotWaitingError);
    expect(recorded.triages).toHaveLength(0);
  });

  it('AG-193 refuses a colour to an appointment whose patient has not arrived', async () => {
    const { service } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: null,
        triageLevel: null,
      },
    });

    await expect(
      service.assignTriage(aTriage(), REQUESTER),
    ).rejects.toBeInstanceOf(TriageNotWaitingError);
  });

  it('AG-193 accepts the colour of a patient ready for the doctor, where AG-198 proposes it', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'READY',
        triageLevel: 'GREEN',
      },
    });

    await service.assignTriage(aTriage({ level: 'ORANGE' }), REQUESTER);
    expect(recorded.triages[0]?.level).toBe('ORANGE');
  });

  it('AG-193 accepts the colour during the preparation, too', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'IN_PREPARATION',
        triageLevel: null,
      },
    });

    await service.assignTriage(aTriage({ level: 'GREEN' }), REQUESTER);
    expect(recorded.triages[0]?.level).toBe('GREEN');
  });

  it('AG-193 writes nothing when the colour is the one in force', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'ARRIVED',
        triageLevel: 'YELLOW',
      },
    });

    const outcome = await service.assignTriage(aTriage(), REQUESTER);
    expect(recorded.triages).toEqual([null]);
    expect(outcome.priorityArrival).toBe(false);
  });

  it('AG-194 refuses to lower the colour without a reason, and a blank one is none', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'ARRIVED',
        triageLevel: 'ORANGE',
      },
    });

    await expect(
      service.assignTriage(
        aTriage({ level: 'GREEN', reason: '   ' }),
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(TriageReasonRequiredError);
    expect(recorded.triages).toHaveLength(0);
  });

  it('AG-194 lowers it with the reason, trimmed', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'ARRIVED',
        triageLevel: 'ORANGE',
      },
    });

    await service.assignTriage(
      aTriage({ level: 'GREEN', reason: '  Signos repetidos normales ' }),
      REQUESTER,
    );
    expect(recorded.triages[0]?.reason).toBe('Signos repetidos normales');
  });

  it('AG-194 raises it without asking why', async () => {
    const { service, recorded } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'ARRIVED',
        triageLevel: 'BLUE',
      },
    });

    await service.assignTriage(aTriage({ level: 'YELLOW' }), REQUESTER);
    expect(recorded.triages[0]?.level).toBe('YELLOW');
    expect(recorded.triages[0]?.reason).toBeUndefined();
  });

  it('AG-199 says a patient became a priority when the colour reaches orange from below', async () => {
    const { service } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'ARRIVED',
        triageLevel: 'GREEN',
      },
    });

    const outcome = await service.assignTriage(
      aTriage({ level: 'ORANGE' }),
      REQUESTER,
    );
    expect(outcome.priorityArrival).toBe(true);
  });

  it('AG-199 does not say it again when a red is only corrected to orange', async () => {
    const { service } = serviceWith({
      triageRead: {
        kind: 'APPOINTMENT',
        status: 'CHECKED_IN',
        releasedAt: null,
        subjectStatus: 'ARRIVED',
        triageLevel: 'RED',
      },
    });

    const outcome = await service.assignTriage(
      aTriage({ level: 'ORANGE', reason: 'Estable tras valoración' }),
      REQUESTER,
    );
    expect(outcome.priorityArrival).toBe(false);
  });

  it("AG-193 gives the colour with a booked appointment's arrival, and AG-199 says an orange one", async () => {
    // Today's appointment: an arrival lands on the appointment's own day.
    const { service, recorded } = serviceWith({
      transitionRead: aTransitionRead({ startsAt: new Date() }),
    });

    const outcome = await service.transition(
      {
        siteId: SITE,
        entryId: 'entry-1',
        to: 'CHECKED_IN',
        emergency: false,
        triageLevel: 'ORANGE',
      },
      REQUESTER,
    );

    expect(recorded.transitions[0]?.change.triage).toMatchObject({
      level: 'ORANGE',
      assignedById: USER,
    });
    expect(outcome.priorityArrival).toBe(true);
  });
});

describe('the walk-in changes hands in the room (E14)', () => {
  const walkInInTheRoom = () =>
    anEntry({
      status: 'CHECKED_IN',
      bookingChannel: 'WALK_IN',
      blocksCalendar: false,
      walkInAt: new Date(),
      startsAt: new Date(),
    });

  it('AG-192 hands a waiting walk-in to another practitioner, keeping it off the calendar', async () => {
    const { service, recorded } = serviceWith({
      entry: walkInInTheRoom(),
      editRead: anEditRead({ status: 'CHECKED_IN', walkIn: true }),
    });

    await service.editEntry(
      {
        siteId: SITE,
        entryId: 'entry-1',
        practitionerId: OTHER_PRACTITIONER,
      },
      REQUESTER,
    );

    const edit = recorded.edits[0]?.edit;
    expect(edit?.practitionerId).toBe(OTHER_PRACTITIONER);
    // Off the calendar it stays: a walk-in is not turned into a booking.
    expect(edit?.clearOverbooking).toBeUndefined();
  });

  it('AG-192 refuses it once somebody opened the attention', async () => {
    const { service } = serviceWith({
      entry: walkInInTheRoom(),
      editRead: anEditRead({
        status: 'CHECKED_IN',
        walkIn: true,
        hasEncounter: true,
      }),
    });

    await expect(
      service.editEntry(
        {
          siteId: SITE,
          entryId: 'entry-1',
          practitionerId: OTHER_PRACTITIONER,
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(AgendaEntryHasEncounterError);
  });

  it('AG-192 does not open the same door to a booked appointment already in the room (AG-162)', () => {
    // The policy itself: the service checks the new hour first, so only the
    // pure rule tells a walk-in from a booking here.
    expect(() =>
      planEntryEdit(anEditRead({ status: 'CHECKED_IN', walkIn: false }), {
        practitionerId: OTHER_PRACTITIONER,
      }),
    ).toThrow(AgendaEntryNotEditableError);
    expect(
      planEntryEdit(anEditRead({ status: 'CHECKED_IN', walkIn: true }), {
        practitionerId: OTHER_PRACTITIONER,
      }).practitionerId,
    ).toBe(OTHER_PRACTITIONER);
  });

  it('AG-192 refuses a practitioner who does not work at the site', async () => {
    const { service } = serviceWith({
      entry: walkInInTheRoom(),
      editRead: anEditRead({ status: 'CHECKED_IN', walkIn: true }),
      context: {
        practitioner: {
          practitionerId: OTHER_PRACTITIONER,
          schedulable: true,
          siteIds: [],
          attendScopes: [null],
        },
        rules: [],
      },
    });

    await expect(
      service.editEntry(
        {
          siteId: SITE,
          entryId: 'entry-1',
          practitionerId: OTHER_PRACTITIONER,
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(OutsideScheduleRuleError);
  });
});

/**
 * E15. «Viene referido» rides in the arrival's own write (AG-201): the same
 * transaction, with who and when from the session and the application's
 * clock, and the date judged against the clinical day of the arrival.
 */
describe('the referral of an arrival (E15)', () => {
  const REFERRAL = {
    origin: 'Centro de Salud Tipo C',
    reason: 'Valoración por cardiología',
  };
  /** An appointment of today, so the arrival lands on its own day (AG-173). */
  const today = () =>
    serviceWith({ transitionRead: aTransitionRead({ startsAt: new Date() }) });

  it('AG-201 writes the referral with the arrival of an appointment, with who and when', async () => {
    const { service, recorded } = today();
    const before = Date.now();

    await service.transition(
      {
        siteId: SITE,
        entryId: 'entry-1',
        to: 'CHECKED_IN',
        emergency: false,
        referral: {
          ...REFERRAL,
          referredOn: addDays(clinicalDateOf(new Date()), -2),
        },
      },
      REQUESTER,
    );

    const change = recorded.transitions[0]?.change;
    expect(change?.referral).toMatchObject({
      origin: 'Centro de Salud Tipo C',
      reason: 'Valoración por cardiología',
      referredOn: addDays(clinicalDateOf(new Date()), -2),
      recordedById: USER,
    });
    // The arrival and the referral carry the same instant: one write.
    expect(change?.referral?.recordedAt).toEqual(change?.effects.checkedInAt);
    expect(change?.referral?.recordedAt.getTime()).toBeGreaterThanOrEqual(
      before,
    );
  });

  it('AG-201 writes no referral when none came', async () => {
    const { service, recorded } = today();

    await service.transition(
      { siteId: SITE, entryId: 'entry-1', to: 'CHECKED_IN', emergency: false },
      REQUESTER,
    );

    expect(recorded.transitions[0]?.change.referral).toBeUndefined();
  });

  it('AG-201 refuses a referral dated after today before writing the arrival', async () => {
    const { service, recorded } = today();

    await expect(
      service.transition(
        {
          siteId: SITE,
          entryId: 'entry-1',
          to: 'CHECKED_IN',
          emergency: false,
          referral: {
            ...REFERRAL,
            referredOn: addDays(clinicalDateOf(new Date()), 1),
          },
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(ReferralDateInFutureError);
    expect(recorded.transitions).toEqual([]);
  });

  it('AG-201 writes the referral with a walk-in, in the same write', async () => {
    const { service, recorded } = serviceWith();

    await service.registerWalkIn(
      {
        siteId: SITE,
        patientId: PATIENT,
        practitionerId: PRACTITIONER,
        emergency: false,
        referral: { origin: 'Hospital del IESS' },
      },
      REQUESTER,
    );

    const change = recorded.walkIns[0]?.change;
    expect(change?.referral).toMatchObject({
      origin: 'Hospital del IESS',
      referredOn: null,
      reason: null,
      recordedById: USER,
    });
    expect(change?.referral?.recordedAt).toEqual(
      recorded.walkIns[0]?.walkIn.startsAt,
    );
  });

  it('AG-201 refuses a walk-in referral dated after today before writing anything', async () => {
    const { service, recorded } = serviceWith();

    await expect(
      service.registerWalkIn(
        {
          siteId: SITE,
          patientId: PATIENT,
          practitionerId: PRACTITIONER,
          emergency: false,
          referral: {
            origin: 'Hospital del IESS',
            referredOn: addDays(clinicalDateOf(new Date()), 1),
          },
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(ReferralDateInFutureError);
    expect(recorded.walkIns).toEqual([]);
  });

  it('AG-201 never logs the origin nor the reason of the referral', async () => {
    const { service, lines } = today();

    await service.transition(
      {
        siteId: SITE,
        entryId: 'entry-1',
        to: 'CHECKED_IN',
        emergency: false,
        referral: REFERRAL,
      },
      REQUESTER,
    );

    const logged = JSON.stringify(lines);
    expect(logged).not.toContain('Centro de Salud');
    expect(logged).not.toContain('cardiología');
  });
});

/**
 * AUDIT M32. What a committed write tells others is the use case's, not the
 * controller's: the emergency notices (AG-182, AG-175 enmendado) and the
 * priority bell (AG-199). Before 23-11-2026 the controller did it, so these
 * are the same conditions it had, now reachable without HTTP.
 */
describe('AG-182, AG-199 what a committed write announces', () => {
  const EIGHT_FORTY = new Date(EIGHT.getTime() + 40 * 60_000);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: EIGHT_FORTY });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const aTransition = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    entryId: 'entry-1',
    to: 'CONFIRMED' as const,
    ...overrides,
  });

  it('AG-182 an arrival called an emergency announces its notice; an ordinary one does not', async () => {
    const emergency = serviceWith();
    await emergency.service.transition(
      aTransition({
        to: 'CHECKED_IN',
        emergency: true,
        emergencyNote: 'Dolor torácico',
      }),
      REQUESTER,
    );
    expect(emergency.announced).toEqual(['entry-1']);

    const ordinary = serviceWith();
    await ordinary.service.transition(
      aTransition({ to: 'CHECKED_IN', emergency: false }),
      REQUESTER,
    );
    expect(ordinary.announced).toEqual([]);
  });

  it('AG-175 cancelling takes the pending notices off the banners; confirming does not', async () => {
    const cancelled = serviceWith();
    await cancelled.service.transition(
      aTransition({ to: 'CANCELLED' }),
      REQUESTER,
    );
    expect(cancelled.announced).toEqual(['entry-1']);

    const confirmed = serviceWith();
    await confirmed.service.transition(aTransition(), REQUESTER);
    expect(confirmed.announced).toEqual([]);
  });

  it('AG-182 a refused transition announces nothing', async () => {
    const { service, announced, published } = serviceWith({
      transitionRead: aTransitionRead({ status: 'CANCELLED' }),
    });

    await expect(
      service.transition(aTransition({ to: 'CANCELLED' }), REQUESTER),
    ).rejects.toBeInstanceOf(InvalidAgendaTransitionError);
    expect(announced).toEqual([]);
    expect(published).toEqual([]);
  });

  it('AG-199 an arrival with a red colour rings the site; one without a colour does not', async () => {
    const red = serviceWith();
    await red.service.transition(
      aTransition({ to: 'CHECKED_IN', emergency: false, triageLevel: 'RED' }),
      REQUESTER,
    );
    expect(red.published).toEqual([{ kind: 'priority-arrival', siteId: SITE }]);

    const plain = serviceWith();
    await plain.service.transition(
      aTransition({ to: 'CHECKED_IN', emergency: false }),
      REQUESTER,
    );
    expect(plain.published).toEqual([]);
  });

  it('AG-182 an emergency walk-in announces the notice of the entry it created; an ordinary one does not', async () => {
    const walkIn = {
      siteId: SITE,
      patientId: PATIENT,
      practitionerId: PRACTITIONER,
      reason: 'Dolor de garganta',
    };
    const emergency = serviceWith();
    const outcome = await emergency.service.registerWalkIn(
      { ...walkIn, emergency: true, emergencyNote: 'Dolor torácico' },
      REQUESTER,
    );
    expect(emergency.announced).toEqual([outcome.entry.id]);

    const ordinary = serviceWith();
    await ordinary.service.registerWalkIn(
      { ...walkIn, emergency: false },
      REQUESTER,
    );
    expect(ordinary.announced).toEqual([]);
    expect(ordinary.published).toEqual([]);
  });

  it('AG-199 raising a colour to red rings the site; a yellow one does not', async () => {
    const red = serviceWith();
    await red.service.assignTriage(
      { siteId: SITE, entryId: 'entry-1', level: 'RED' },
      REQUESTER,
    );
    expect(red.published).toEqual([{ kind: 'priority-arrival', siteId: SITE }]);

    const yellow = serviceWith();
    await yellow.service.assignTriage(
      { siteId: SITE, entryId: 'entry-1', level: 'YELLOW' },
      REQUESTER,
    );
    expect(yellow.published).toEqual([]);
  });

  it('AG-182 correcting the emergency call announces the notices of the entry', async () => {
    const { service, announced } = serviceWith({
      editRead: anEditRead({
        status: 'CHECKED_IN',
        emergencyAssessedAt: EIGHT,
        emergencyAssessedById: DOCTOR_USER,
      }),
    });

    await service.correctEmergency(
      { siteId: SITE, entryId: 'entry-1', emergency: true, emergencyNote: 'Dolor torácico', mayWriteRecord: false }, // prettier-ignore
      REQUESTER,
    );

    expect(announced).toEqual(['entry-1']);
  });
});
