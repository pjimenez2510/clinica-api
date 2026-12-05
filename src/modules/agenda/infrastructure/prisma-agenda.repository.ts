import { siteSql } from '../../../shared/infrastructure/prisma/site-sql';
import {
  siteRowsWhere,
  siteWhere,
} from '../../../shared/authorisation/site-scope';
import type { TriageLevel } from '../domain/triage';
import type {
  AgendaEntryKind,
  AgendaEntryStatus,
} from '../domain/agenda-entry';
import type { LateArrivalRow } from '../domain/late-arrival-metric';
import { ATTEND_PERMISSION } from '../../../shared/authorisation/attendance';
import { DEFAULT_LATE_ARRIVAL_GRACE_MINUTES } from '../domain/late-arrival';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PinoLogger } from 'nestjs-pino';

import { declareAuditActorInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { hasClinicalAct } from '../../../shared/infrastructure/prisma/clinical-acts';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { chartScope } from '../../../shared/infrastructure/prisma/patient-chart-scope';
import {
  isSerialisationFailure,
  withSerialisationRetry,
} from '../../../shared/infrastructure/prisma/serialisation-retry';
import {
  AgendaEntryHasEncounterError,
  AgendaEntryNotEditableError,
  AgendaEntryNotFoundError,
  BookingRetryExhaustedError,
  InvalidAgendaTransitionError,
  SubjectStatusNotDerivableError,
} from '../domain/agenda.errors';
import type {
  AgendaEntryVersion,
  AgendaEntryView,
  AgendaRepository,
  EditCommand,
  EditRead,
  EntryEdit,
  AgendaConsultation,
  ConsultationVisitKind,
  AgendaSite,
  AuthoriserPermissionsQuery,
  BlockingAppointment,
  BlockingAppointmentsQuery,
  NotBookingPractitioner,
  SchedulablePractitioner,
  SiteScopeFilter,
  AvailabilityContext,
  AvailabilityContextQuery,
  DailyAgendaQuery,
  DurationSourcesQuery,
  EntryQuery,
  HolidayQuery,
  NewBlock,
  NewBooking,
  NoShowCountRow,
  NoShowCountsQuery,
  NoShowSeriesRow,
  OverbookingCountQuery,
  PresenceQuery,
  PatientBookingStatus,
  PatientSubjectStatus,
  ScheduleContext,
  ScheduleContextQuery,
  StatusChange,
  EmergencyAlertRaise,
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
  type ClinicalDate,
  WallClockTime,
} from '../../../shared/domain/clinic-time';
import { type Holiday, yearOf } from '../domain/holiday-calendar';
import { asEverySite } from '../../../shared/authorisation/database-site-scope';
import { checkBookingChannel } from '../domain/booking-policy';
import type {
  AgendaOccupancy,
  ScheduleRule,
} from '../domain/slot-availability';
import type { PresenceEntry } from '../domain/overbooking-policy';

/**
 * Rows in, domain shapes out.
 *
 * Everything Prisma-shaped stops here: the service above never sees a
 * `Prisma.` type, and it never sees a PostgreSQL error either — the ones that
 * mean something to a user are translated by `database-problem.ts` on the way
 * out, and the transient one is retried here.
 */

/**
 * What a day's list needs, and no clinical content whatsoever (AG-072).
 *
 * NO `reason`, and that is the load-bearing absence. It is free text a
 * receptionist types and it carries the reason for the visit, which is health
 * data: served here it would be read by anyone with `agenda:read` over the
 * site, forty rows at a time, without a single row in `access_audit` — an
 * access to clinical content with no accountable act behind it (AG-072,
 * AG-074, SC-006). Whoever needs it opens the chart, and that route audits.
 * A value that is never loaded cannot leak into a response, a log or a support
 * screenshot, which is the same reason `OCCUPANCY_SELECT` below leaves it out.
 */
export const ENTRY_SELECT = {
  id: true,
  kind: true,
  siteId: true,
  practitionerId: true,
  roomId: true,
  patientId: true,
  // The NAME travels with the listing since the calendar redesign: reception
  // operates by name ("señora Andrade, pase"), and a grid of anonymous ids is
  // unusable. The REASON stays out — that is clinical content (AG-072/074);
  // identification is not, and opening the chart remains the audited act.
  patient: { select: { givenName: true, familyName: true } },
  startsAt: true,
  endsAt: true,
  status: true,
  blocksCalendar: true,
  // AG-035, AG-036. The two columns of the deliberate exception. They ARE
  // served — unlike `reason` — because they are administrative: why the grid
  // was broken and who said it could be. That is the whole point of them being
  // separate columns.
  overbookingReason: true,
  overbookingAuthorisedById: true,
  releasedAt: true,
  // AG-041, AG-118. The arrival instant, so the delay can be COMPUTED by
  // whoever serves the row. Nothing stores the subtraction: a third copy of a
  // fact that two columns already hold is a copy that ages and disagrees.
  checkedInAt: true,
  // AG-121. The patient axis and its instant. The database refuses one
  // without the other, so they are read as the pair they are.
  subjectStatus: true,
  subjectStatusAt: true,
  // AG-128, Ley 77 art. 10. That the call WAS MADE, and separately whether it
  // came out positive. `emergency_note` stays out for the same reason as
  // `reason`: it is free text about a patient's condition.
  emergencyAssessedAt: true,
  emergencyFlaggedAt: true,
  bookingChannel: true,
  serviceId: true,
  createdById: true,
  // AG-051, the two directions of the reschedule chain. `rescheduledTo` is the
  // partial unique index read backwards, so it costs one indexed lookup and
  // never more than one row — the constraint says so.
  rescheduledFromId: true,
  rescheduledTo: { select: { id: true } },
  // AG-150. The live attention's state. `encounter_one_live_per_agenda_entry`
  // makes this list empty or a single row, so reading `[0]` is «the one».
  encounters: {
    where: { status: { not: 'ENTERED_IN_ERROR' } },
    select: { status: true },
  },
  // AG-120. Who let it in past the threshold: the name, never the account.
  lateAdmissionAt: true,
  lateAdmissionBy: { select: { firstName: true, lastName: true } },
  // AG-173. Off the calendar because an emergency moved it, not overbooked.
  emergencyMovedAt: true,
  // AG-190, AG-193. Off the calendar because it walked in; and its colour.
  walkInAt: true,
  triageLevel: true,
  triageLevelAt: true,
  // AG-129. Whom the emergency call notified. A handful of rows at most.
  emergencyAlerts: {
    orderBy: { alertedAt: 'asc' },
    select: {
      alertedAt: true,
      acknowledgedAt: true,
      onDuty: true,
      recipient: { select: { firstName: true, lastName: true } },
    },
  },
} satisfies Prisma.AgendaEntrySelect;

/**
 * What availability reads of an entry: WHEN it is taken, and nothing about
 * WHO takes it (AG-074, SC-006).
 *
 * No `patient_id`, no `reason`, no `service_id`: the availability answer is
 * "where are the holes", and a value that is never loaded cannot leak into a
 * response, a log or a support screenshot. Whoever needs to act on an entry
 * lists the day's agenda, which is a different route with its own scope check.
 */
const OCCUPANCY_SELECT = {
  id: true,
  practitionerId: true,
  siteId: true,
  startsAt: true,
  endsAt: true,
  blocksCalendar: true,
  releasedAt: true,
} satisfies Prisma.AgendaEntrySelect;

/**
 * AG-015, AG-092. The holiday and the sites that work it, and nothing else.
 *
 * `workedBy` travels unfiltered — every site that works the holiday, not only
 * the one being asked about — because that is what the domain field claims to
 * be. It is bounded by the number of sites of one clinic, and a list narrowed
 * to the caller's site under a name that promises all of them is the kind of
 * half-truth the next reader builds a bug on.
 */
const HOLIDAY_SELECT = {
  id: true,
  date: true,
  name: true,
  siteId: true,
  workedBy: { select: { siteId: true } },
} satisfies Prisma.HolidaySelect;

/**
 * How many times a booking is attempted before giving up (AG-026).
 *
 * Three, and the receptionist waits at most a few tens of milliseconds for
 * them. A larger budget holds a connection while the person at the desk waits
 * for an answer she can act on either way.
 */
const BOOKING_ATTEMPTS = 3;

/**
 * The agenda's port over PostgreSQL.
 *
 * Writes that could collide are not checked first: they are inserted and the
 * `EXCLUDE USING gist` constraints arbitrate them, so two receptionists racing
 * for one slot cannot both win on a stale read. A serialization abort
 * (`40001`) is retried up to `BOOKING_ATTEMPTS` times and then answered as
 * exhaustion, never as a taken slot (AG-026).
 */
@Injectable()
export class PrismaAgendaRepository implements AgendaRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(PrismaAgendaRepository.name);
  }

  /** AG-107. Names only; the scope narrowing IS the authorisation here. */
  async listSites(scope: SiteScopeFilter): Promise<AgendaSite[]> {
    const rows = await this.prisma.site.findMany({
      where: {
        active: true,
        ...siteRowsWhere(scope),
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return rows;
  }

  /**
   * AG-108, AG-111. The join to `user` exists only for the display name:
   * nothing else of the account — email, cedula, MFA state — is selected, so
   * nothing else can leak into the dropdown or a screenshot of it.
   *
   * The join to `specialty` is the same shape and the same discipline: the id,
   * the name and the `is_primary` of the link row, and not one column more.
   * `WHERE specialty.active` is SP-004 — a deactivated specialty is not
   * offered for new appointments — and it filters the CATALOGUE row without
   * touching `practitioner_specialty`, so reactivating it brings the
   * assignment back exactly as it was.
   */
  async listNotBookingPractitioners(
    siteId: string,
    from: Date,
    untilExclusive: Date,
  ): Promise<NotBookingPractitioner[]> {
    const rows = await this.prisma.practitioner.findMany({
      where: {
        agendaEntries: {
          some: {
            siteId,
            releasedAt: null,
            startsAt: { lt: untilExclusive },
            endsAt: { gt: from },
          },
        },
        // The complement of `listSchedulablePractitioners`, and nothing else:
        // whoever is bookable here already has a column.
        NOT: {
          active: true,
          schedulable: true,
          sites: { some: { siteId } },
        },
      },
      select: {
        id: true,
        userId: true,
        user: { select: { firstName: true, lastName: true } },
      },
    });
    return rows
      .map((row) => ({
        id: row.id,
        userId: row.userId,
        fullName: `${row.user.firstName} ${row.user.lastName}`.trim(),
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
  }

  async listSchedulablePractitioners(
    siteId: string,
  ): Promise<SchedulablePractitioner[]> {
    const rows = await this.prisma.practitioner.findMany({
      where: {
        active: true,
        schedulable: true,
        sites: { some: { siteId } },
      },
      select: {
        id: true,
        userId: true,
        user: { select: { firstName: true, lastName: true } },
        specialties: {
          where: { specialty: { active: true } },
          select: {
            isPrimary: true,
            specialty: { select: { id: true, name: true } },
          },
        },
      },
    });
    return rows
      .map((row) => ({
        id: row.id,
        // For "my agenda": the session knows the USER, the column is the
        // PRACTITIONER, and this is the only place the two ids meet.
        userId: row.userId,
        fullName: `${row.user.firstName} ${row.user.lastName}`.trim(),
        /**
         * PRIMARY FIRST, then by name. The order is the server's because the
         * dialog preselects the primary one (SP-005, SP-008), and a screen
         * that had to re-sort what the server already knows would eventually
         * sort it differently from the next screen.
         */
        specialties: row.specialties
          .map((link) => ({
            id: link.specialty.id,
            name: link.specialty.name,
            isPrimary: link.isPrimary,
          }))
          .sort(
            (a, b) =>
              Number(b.isPrimary) - Number(a.isPrimary) ||
              a.name.localeCompare(b.name, 'es'),
          ),
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
  }

  /**
   * AG-112 (ADR-013). The consultation services the booking dialog offers,
   * once a specialty is chosen: first visit, follow-up, then the ones that
   * name neither, each group by name.
   *
   * ACTIVE ONLY, and no existence check on the specialty: an unknown id and a
   * specialty with no active consultations are the same answer to this
   * question — an empty dropdown — and a 404 here would make the screen
   * distinguish a case it cannot act on either way. The ids it can send come
   * from AG-111.
   */
  async listConsultations(specialtyId: string): Promise<AgendaConsultation[]> {
    const rows = await this.prisma.service.findMany({
      where: { kind: 'CONSULTATION', specialtyId, active: true },
      select: { id: true, name: true, durationMinutes: true, visitKind: true },
      orderBy: { name: 'asc' },
    });
    return rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        // `service_consultation_shape`: a consultation always has one.
        durationMinutes: row.durationMinutes ?? 0,
        visitKind: toVisitKind(row.visitKind),
      }))
      .sort((a, b) => VISIT_ORDER(a.visitKind) - VISIT_ORDER(b.visitKind));
  }

  /** SP-028. An active service of kind CONSULTATION, and nothing else. */
  async isActiveConsultation(serviceId: string): Promise<boolean> {
    const row = await this.prisma.service.findFirst({
      where: { id: serviceId, kind: 'CONSULTATION', active: true },
      select: { id: true },
    });
    return row !== null;
  }

  /**
   * AG-080. The cube: how many appointments of each site · practitioner ·
   * channel · status started inside the window.
   *
   * COUNTED HERE AND DECIDED THERE. There is no status filter in this query
   * and there must not be one: AG-081 says which statuses count, it says it in
   * `summariseNoShow`, and a `WHERE status <> 'CANCELLED'` added here would
   * silently become the real rule while the test that names the requirement
   * kept passing over a cube that no longer contained anything to exclude.
   *
   * THE WINDOW IS ALREADY INSTANTS (AG-001): `starts_at` is `timestamptz` and
   * the two bounds were resolved in Ecuador by the domain, so nothing in this
   * file casts a date and nothing depends on the session's `TimeZone`.
   *
   * `groupBy` AND NOT A `findMany`: what comes back is bounded by the clinic's
   * shape — sites × practitioners × 4 channels × 8 statuses — and not by how
   * many appointments it has taken. A year of them and an afternoon of them
   * cross the wire identically.
   */
  /**
   * AG-080, AG-208. The two cubes of one window, read in ONE snapshot: a
   * status changing between two reads would make the weeks or the
   * specialties stop adding up to the overall figure (AG-208 «the same
   * totals»), exactly what Recaudación avoids the same way (BI-339).
   */
  async noShowCubes(query: NoShowCountsQuery): Promise<{
    counts: readonly NoShowCountRow[];
    series: readonly NoShowSeriesRow[];
  }> {
    if (query.untilExclusive.getTime() <= query.from.getTime()) {
      return { counts: [], series: [] };
    }
    return this.prisma.$transaction(
      async (tx) => ({
        counts: await this.noShowCountsIn(tx, query),
        series: await this.noShowSeriesIn(tx, query),
      }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async noShowCountsIn(
    db: Prisma.TransactionClient,
    query: NoShowCountsQuery,
  ): Promise<readonly NoShowCountRow[]> {
    // An empty window is what `noShowWindow` answers for a range entirely in
    // the future (AG-081). Asking anyway would be a round trip for a set the
    // half-open bounds already prove is empty.
    if (query.untilExclusive.getTime() <= query.from.getTime()) return [];

    const cells = await db.agendaEntry.groupBy({
      by: ['siteId', 'practitionerId', 'bookingChannel', 'status'],
      where: {
        // A block is neither attended nor missed: it has no patient and no
        // channel, so it has no cell here (AG-021, AG-034).
        kind: 'APPOINTMENT',
        startsAt: { gte: query.from, lt: query.untilExclusive },
        ...siteWhere(query.sites),
      },
      _count: { _all: true },
    });

    // The labels the report is read by, for the ids that actually appeared.
    // Two small lookups rather than a join, because `groupBy` cannot carry a
    // relation — and resolving them on the client would be a second answer
    // that can disagree with the first.
    const [sites, practitioners] = await Promise.all([
      db.site.findMany({
        where: { id: { in: [...new Set(cells.map((cell) => cell.siteId))] } },
        select: { id: true, name: true },
      }),
      db.practitioner.findMany({
        where: {
          id: { in: [...new Set(cells.map((cell) => cell.practitionerId))] },
        },
        // The display name and NOTHING else of the account: not the email, not
        // the cedula, exactly like the booking selector (AG-108).
        select: { id: true, user: { select: { firstName: true, lastName: true } } }, // prettier-ignore
      }),
    ]);

    const siteName = new Map(sites.map((site) => [site.id, site.name]));
    const practitionerName = new Map(
      practitioners.map((row) => [
        row.id,
        `${row.user.firstName} ${row.user.lastName}`.trim(),
      ]),
    );

    return cells.map((cell) => ({
      siteId: cell.siteId,
      siteName: siteName.get(cell.siteId) ?? '',
      practitionerId: cell.practitionerId,
      practitionerName: practitionerName.get(cell.practitionerId) ?? '',
      /**
       * `checkBookingChannel` AND NOT A SILENT `filter`, and the difference is
       * the whole reason this line reads like this.
       *
       * `booking_channel` is NOT NULL for an appointment —
       * `agenda_entry_booking_channel_coherence` — so reaching the refusal
       * means that CHECK is gone or the `kind` filter above stopped working.
       * Dropping such a row instead would UNDER-COUNT the metric with no
       * signal anywhere: the clinic would read a rate computed over fewer
       * appointments than it had, and nothing would say so. It also makes the
       * `kind` filter load-bearing rather than a second, untested copy of the
       * same exclusion — a block reaching here now fails loudly, which is what
       * lets a test prove blocks are excluded on purpose.
       */
      bookingChannel: checkBookingChannel(cell.bookingChannel),
      status: cell.status,
      count: cell._count._all,
    }));
  }

  /**
   * AG-208. Week · specialty · status, counted.
   *
   * THE WEEK IS CUT IN GUAYAQUIL: `date_trunc('week', …)` on the wall-clock
   * time of Ecuador gives its Monday (ISO weeks), so an appointment at 21:00
   * on a Sunday is that Sunday's week and not the next one's.
   *
   * THE SPECIALTY is the service's (ADR-013); an appointment booked without
   * one —those before the single catalogue— takes its practitioner's when
   * they have exactly one, or their primary one when they have several (D-364
   * §3). Otherwise it is «sin especialidad», never a guess.
   */
  private async noShowSeriesIn(
    db: Prisma.TransactionClient,
    query: NoShowCountsQuery,
  ): Promise<readonly NoShowSeriesRow[]> {
    if (query.untilExclusive.getTime() <= query.from.getTime()) return [];
    const sites = siteSql(Prisma.sql`e.site_id`, query.sites);
    const rows = await db.$queryRaw<
      {
        week_start: string;
        specialty_id: string | null;
        specialty_name: string | null;
        status: AgendaEntryStatus;
        count: number;
      }[]
    >`
      WITH sole AS (
        -- AG-208 (D-364 §3). Per practitioner, once and not per row: the only
        -- specialty, or with several the primary one (SP-005: at most one).
        SELECT ps.practitioner_id,
               CASE WHEN count(*) = 1 THEN min(ps.specialty_id::text)::uuid
                    ELSE min(ps.specialty_id::text) FILTER (WHERE ps.is_primary)::uuid
               END AS specialty_id
          FROM practitioner_specialty ps
         GROUP BY ps.practitioner_id
      ),
      entry AS (
        SELECT date_trunc('week', e.starts_at AT TIME ZONE 'America/Guayaquil')::date AS week_start,
               COALESCE(sv.specialty_id, sole.specialty_id) AS specialty_id,
               e.status
          FROM agenda_entry e
          LEFT JOIN service sv ON sv.id = e.service_id
          LEFT JOIN sole ON sole.practitioner_id = e.practitioner_id
         WHERE e.kind = 'APPOINTMENT'
           AND e.starts_at >= ${query.from} AND e.starts_at < ${query.untilExclusive}
           AND ${sites}
      )
      SELECT entry.week_start::text AS week_start, entry.specialty_id,
             sp.name AS specialty_name, entry.status::text AS status,
             count(*)::int AS count
        FROM entry
        LEFT JOIN specialty sp ON sp.id = entry.specialty_id
       GROUP BY entry.week_start, entry.specialty_id, sp.name, entry.status`;
    return rows.map((row) => ({
      weekStart: row.week_start as ClinicalDate,
      specialtyId: row.specialty_id,
      specialtyName: row.specialty_name,
      status: row.status,
      count: row.count,
    }));
  }

  /**
   * AG-141. One row per arrival, read by the index on `starts_at`. The site's
   * threshold comes with it: the CURRENT one, which is the question asked
   * («¿cuántos llegarían tarde con la política de hoy?»).
   */
  async lateArrivalRows(query: NoShowCountsQuery): Promise<LateArrivalRow[]> {
    if (query.untilExclusive.getTime() <= query.from.getTime()) return [];

    const rows = await this.prisma.agendaEntry.findMany({
      where: {
        kind: 'APPOINTMENT',
        startsAt: { gte: query.from, lt: query.untilExclusive },
        checkedInAt: { not: null },
        // Who came without an appointment had no hour to be late for: their
        // «delay» is how long reception took to type it.
        bookingChannel: { not: 'WALK_IN' },
        ...siteWhere(query.sites),
      },
      select: {
        siteId: true,
        practitionerId: true,
        startsAt: true,
        checkedInAt: true,
        lateAdmissionAt: true,
        site: {
          select: {
            name: true,
            parameters: { select: { lateArrivalGraceMinutes: true } },
          },
        },
        // The display name and nothing else of the account (AG-108).
        practitioner: { select: { user: { select: { firstName: true, lastName: true } } } }, // prettier-ignore
      },
    });

    return rows.map((row) => ({
      siteId: row.siteId,
      siteName: row.site.name,
      practitionerId: row.practitionerId,
      practitionerName:
        `${row.practitioner.user.firstName} ${row.practitioner.user.lastName}`.trim(),
      startsAt: row.startsAt,
      // The `where` above is what makes this non-null.
      checkedInAt: row.checkedInAt!,
      admittedLate: row.lateAdmissionAt !== null,
      graceMinutes:
        row.site.parameters?.lateArrivalGraceMinutes ??
        DEFAULT_LATE_ARRIVAL_GRACE_MINUTES,
    }));
  }

  /**
   * AG-017, AG-018.
   *
   * The default path — released entries excluded — is exactly the predicate of
   * the partial index `agenda_entry_daily_agenda … WHERE released_at IS NULL`.
   * Filtering them out in JavaScript afterwards would return the same rows and
   * lose the index, which is what SC-003 is about.
   *
   * The bounds arrive as instants already resolved in Ecuador. NO `::date`
   * anywhere: that cast uses the session's time zone, and at 21:00 it lands on
   * the following day.
   *
   * THE DAY IS A TRUE OVERLAP, `starts_at < until AND ends_at > from`, exactly
   * like the availability query below and for the same reason: a `BLOCK` of a
   * week's leave is ONE row whose `starts_at` is the first day, so asking for
   * the rows that START inside the day loses it on every day but the first.
   * The two routes then contradicted each other over the same date — the
   * availability said the Wednesday was taken and the list recepción reads
   * showed it empty (AG-011, AG-017).
   *
   * The partial index `agenda_entry_daily_agenda … WHERE released_at IS NULL`
   * still serves the default path: `ends_at` is one of its INCLUDEd columns,
   * so the second bound is applied without leaving the index.
   */
  async dailyAgenda(query: DailyAgendaQuery): Promise<AgendaEntryView[]> {
    const rows = await this.prisma.agendaEntry.findMany({
      where: {
        siteId: query.siteId,
        startsAt: { lt: query.untilExclusive },
        endsAt: { gt: query.from },
        ...(query.practitionerId
          ? { practitionerId: query.practitionerId }
          : {}),
        ...(query.roomId ? { roomId: query.roomId } : {}),
        ...(query.includeReleased ? {} : { releasedAt: null }),
      },
      // AG-017. `id` breaks the tie so two entries at the same minute keep a
      // stable order between two requests.
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: ENTRY_SELECT,
    });

    return rows.map(toEntryView);
  }

  /**
   * AG-027. The merge status of a chart, and nothing else.
   *
   * NO NAME AND NO DOCUMENT are selected — not because they would be hard to
   * read, but because a value that is never loaded cannot leak into a log or a
   * response. The agenda has no business knowing who the patient is.
   */
  async findPatientForBooking(
    patientId: string,
  ): Promise<PatientBookingStatus | null> {
    const row = await this.prisma.patient.findUnique({
      where: { id: patientId },
      select: { id: true, mergedInto: { select: { mrn: true } } },
    });
    if (!row) return null;

    return { id: row.id, mergedIntoMrn: row.mergedInto?.mrn ?? null };
  }

  /**
   * AG-071. Which site a consulting room belongs to, and nothing else about it.
   *
   * The room is a physical resource of ONE site and nothing in `agenda_entry`
   * ties `room_id` to `site_id`, so this is what the application has to ask
   * until a composite foreign key against `site_room(id, site_id)` makes the
   * question unnecessary.
   */
  async roomSiteOf(roomId: string): Promise<string | null> {
    const row = await this.prisma.siteRoom.findUnique({
      where: { id: roomId },
      select: { siteId: true },
    });
    return row?.siteId ?? null;
  }

  /**
   * AG-010, AG-013, AG-014: the rules that could apply that day, plus whether
   * the practitioner takes appointments at all.
   *
   * The weekday and the validity window are filtered HERE so the query returns
   * a handful of rows, but which of them applies is decided by
   * `ruleAppliesOn` in the domain — the same function the availability view
   * uses. Two implementations of "is this rule in force" is how the booking
   * screen and the booking endpoint end up disagreeing.
   */
  async scheduleContextFor(
    query: ScheduleContextQuery,
  ): Promise<ScheduleContext> {
    const day = new Date(`${query.date}T00:00:00Z`);
    const [practitioner, rules] = await Promise.all([
      this.loadPractitioner(query.practitionerId),
      this.loadRules(query.practitionerId, query.siteId, {
        notAfter: day,
        notBefore: day,
      }),
    ]);

    return { practitioner, rules };
  }

  /**
   * SP-023, SP-028. The two STORED rungs of the duration hierarchy.
   *
   * IT READS TWO TABLES THAT BELONG TO OTHER MODULES, and that is the same
   * decision `findPatientForBooking` took for AG-027 and `loadHolidays` for
   * AG-090: no module imports another, so the agenda declares what it needs in
   * its port and its OWN adapter answers it. Importing `specialties` or
   * `staff` for «just one lookup» is what stops modules being modules.
   *
   * IT RESOLVES NOTHING. The ORDER of the rungs is `resolveDuration` in
   * `shared/domain`, where SP-023 is written once and tested without a
   * database. An adapter that returned «the duration» would be a second,
   * silent copy of the hierarchy — and the one that no test names.
   *
   * `active` IS NOT FILTERED; the KIND is. A retired consultation is not
   * offered by the selection listing, but an appointment that already names
   * one still has to resolve its minutes; refusing here would turn retiring
   * it into breaking every screen that shows a booked one. An exam or a
   * procedure has no duration at all (`service_consultation_shape`), so it is
   * answered as absent.
   */
  async durationSourcesFor(
    query: DurationSourcesQuery,
  ): Promise<StoredDurationSources | null> {
    const [consultation, exception] = await Promise.all([
      this.prisma.service.findFirst({
        where: { id: query.serviceId, kind: 'CONSULTATION' },
        select: { durationMinutes: true },
      }),
      this.prisma.durationException.findUnique({
        where: {
          practitionerId_serviceId: {
            practitionerId: query.practitionerId,
            serviceId: query.serviceId,
          },
        },
        select: { durationMinutes: true },
      }),
    ]);
    if (consultation?.durationMinutes == null) return null;

    return {
      exceptionMinutes: exception?.durationMinutes ?? null,
      serviceMinutes: consultation.durationMinutes,
    };
  }

  /**
   * AG-094, AG-095. The operating parameters of the site as they are STORED.
   *
   * SEVEN COLUMNS AND NOT THE WHOLE ROW. The three of the overbooking joined
   * on 14-08-2026 with E4, which is the delivery that reads them (D-018).
   * `cancelled_retention` stays out: the listing filter of AG-102 does not
   * exist yet, and a value nobody consumes is a value nobody notices has gone
   * wrong.
   *
   * `null` when the site has no row. A trigger writes one for every site
   * (CF-062), so in a healthy database this never happens — which is exactly
   * why the case is answered honestly instead of assumed away: a restored
   * dump, a data import or a site created before the trigger existed would
   * otherwise book with `undefined` minutes of lead.
   */
  async siteParametersFor(
    siteId: string,
  ): Promise<StoredSiteParameters | null> {
    return this.prisma.siteParameter.findUnique({
      where: { siteId },
      select: {
        minLeadMinutes: true,
        maxLeadDays: true,
        allowPastBooking: true,
        // D-021. The grid, read on the same trip: both availability and
        // booking need it, and it is a site parameter like the other three.
        slotAtomMinutes: true,
        // E4 (AG-039, AG-100, AG-101). Read on the SAME trip as the window,
        // even though only a declared overbooking uses them: they are three
        // columns of a row that is already being fetched by primary key, and a
        // second round trip on the path of an urgency would be paying latency
        // for nothing.
        overbookingEnabled: true,
        overbookingCap: true,
        overbookingPermission: true,
        // AG-142. The late-arrival threshold, on the SAME trip as the window
        // and for the same reason as the three above: it is one more column
        // of a row already being fetched by primary key, and AG-095 resolves
        // it through the same chain.
        lateArrivalGraceMinutes: true,
        // AG-120. Who may let a late appointment into care.
        lateArrivalOverridePermission: true,
      },
    });
  }

  /**
   * AG-003, AG-010, AG-011, AG-013, AG-014: everything the derivation of a
   * range needs, read in one round trip and subtracted afterwards.
   *
   * THE ENTRIES ARE NOT FILTERED BY THE RULES (AG-011). An appointment booked
   * under a rule that has since expired is still an appointment; joining the
   * two would erase it from the screen and from nowhere else.
   *
   * WHY THE OCCUPANCY IS A TRUE OVERLAP and not `starts_at` inside the window.
   * A `BLOCK` for a week of leave starts before the window and occupies every
   * day of it. Asking only for rows that START inside the range would offer
   * slots on days the practitioner is away — the one mistake this query cannot
   * afford, because the answer is what a receptionist books against.
   *
   * `blocks_calendar = true AND released_at IS NULL` is the predicate of the
   * `EXCLUDE` constraints and of the partial index. It is applied in SQL for
   * the index and re-applied by `occupiesCalendar` in the domain, which is
   * cheap and keeps the meaning of "occupies the calendar" in one place.
   */
  async availabilityContextFor(
    query: AvailabilityContextQuery,
  ): Promise<AvailabilityContext> {
    const [practitioner, rules, entries, holidays, calendarYears] =
      await Promise.all([
        this.loadPractitioner(query.practitionerId),
        this.loadRules(query.practitionerId, query.siteId, {
          // The window of the rule has to touch the window asked for; which
          // dates it actually covers is `ruleAppliesOn` in the domain.
          notAfter: new Date(`${query.toDate}T00:00:00Z`),
          notBefore: new Date(`${query.fromDate}T00:00:00Z`),
        }),
        // AG-144: NO `siteId` here, and every site for the database too
        // (D-361 §8): the practitioner's time elsewhere is subtracted; only
        // its hours leave this query, and the domain keeps the rest of
        // another site's entry out of what is shown.
        asEverySite('practitioner-occupancy', async () =>
          this.prisma.agendaEntry.findMany({
            where: {
              practitionerId: query.practitionerId,
              blocksCalendar: true,
              releasedAt: null,
              startsAt: { lt: query.untilExclusive },
              endsAt: { gt: query.from },
            },
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
            select: OCCUPANCY_SELECT,
          }),
        ),
        this.loadHolidays(query.siteId, query.fromDate, query.toDate),
        this.loadCalendarYears(query.siteId, query.fromDate, query.toDate),
      ]);

    return {
      practitioner,
      rules,
      // `satisfies` and not a mapping function: the select above IS the domain
      // shape, and this fails to compile the day one of the two moves.
      entries: entries satisfies AgendaOccupancy[],
      holidays,
      calendarYears,
    };
  }

  /**
   * AG-110. The holidays of ONE date, through the very same reader the
   * availability range uses.
   *
   * A RANGE OF ONE DAY AND NOT A SECOND QUERY: `loadHolidays` already narrows
   * to «this site's rows plus the national ones» and already attaches the
   * AG-092 exceptions, and a query written again here would be the second
   * answer to «is that day closed?» that AG-110 exists to prevent.
   *
   * The calendar years are NOT read: AG-093 is about offering slots for a year
   * nobody loaded, and here the appointment is already stored — a doubt about
   * the catalogue changes nothing that can still be decided.
   */
  async holidaysFor(query: HolidayQuery): Promise<readonly Holiday[]> {
    return this.loadHolidays(query.siteId, query.date, query.date);
  }

  /**
   * AG-015, AG-016, AG-090, AG-092: the holidays of the range this site could
   * observe, with the sites that work each of them.
   *
   * NOTHING IS COMPUTED. There is no arithmetic here about Easter or about
   * which Monday a holiday moves to: the rows of `holiday` are the entire
   * calendar (AG-090), because the Executive moves those dates by decree and
   * a formula in code is wrong the year it does, silently.
   *
   * THE SCOPE IS READ, NOT RESOLVED. The `WHERE` narrows to «this site's rows
   * plus the national ones», which is the widest set that can matter and is
   * what the index over `date` can serve; deciding which of them actually
   * closes the site — including the AG-092 exception — is `holiday-calendar.ts`.
   * Resolving it here would be a second copy of AG-091 living in a query, with
   * no test naming it.
   */
  private async loadHolidays(
    siteId: string,
    fromDate: ClinicalDate,
    toDate: ClinicalDate,
  ): Promise<Holiday[]> {
    const rows = await this.prisma.holiday.findMany({
      where: {
        // A CIVIL DAY, NOT AN INSTANT. `date` columns round-trip as UTC
        // midnight, so the bounds are built with an explicit `Z` and read back
        // by slicing the ISO prefix. Letting the host's zone anywhere near
        // this would move «1 de enero» to the 31st of December for everybody
        // west of Greenwich, which is everybody here.
        date: { gte: civilDay(fromDate), lte: civilDay(toDate) },
        OR: [{ siteId }, { siteId: null }],
      },
      select: HOLIDAY_SELECT,
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });

    return rows.map(toHoliday);
  }

  /**
   * AG-093: which of the years the range touches have a calendar at all.
   *
   * ONE PROBE PER YEAR, and at most two of them: `MAX_RANGE_DAYS` is 366, so a
   * range spans one year or straddles one New Year. Each probe is an indexed
   * `LIMIT 1` over `holiday_by_date`, which is cheaper than reading the year
   * to count it.
   *
   * THE PROBE IS SITE-SCOPED, like the listing above, and that is the
   * conservative reading on purpose: a year whose only rows belong to another
   * site tells this site nothing about its own calendar, and AG-093 forbids
   * assuming there are no holidays. Warning once too often costs a notice on
   * a screen; staying silent costs an appointment booked on a closed day.
   */
  private async loadCalendarYears(
    siteId: string,
    fromDate: ClinicalDate,
    toDate: ClinicalDate,
  ): Promise<number[]> {
    const years = yearsBetween(fromDate, toDate);

    const probes = await Promise.all(
      years.map((year) =>
        this.prisma.holiday.findFirst({
          where: {
            // `lte` on the 31st of December instead of `lt` on the next New
            // Year: the year after 9999 is not a date any column can hold.
            date: {
              gte: civilDay(`${year}-01-01`),
              lte: civilDay(`${year}-12-31`),
            },
            OR: [{ siteId }, { siteId: null }],
          },
          select: { id: true },
        }),
      ),
    );

    return years.filter((_, index) => probes[index] !== null);
  }

  /**
   * The practitioner as the domain sees them, in ONE place.
   *
   * `scheduleContextFor` and `availabilityContextFor` used to repeat this
   * query and the mapping literally, comment included — so the day "bookable"
   * changes (say, vacations), one copy gets the change and the booking path
   * and the availability screen disagree about who can be booked
   * (maintainability review, finding 5).
   */
  private async loadPractitioner(practitionerId: string) {
    const row = await this.prisma.practitioner.findUnique({
      where: { id: practitionerId },
      select: {
        id: true,
        schedulable: true,
        active: true,
        sites: { select: { siteId: true } },
        // AG-218 (D-367). The live grants of the account that carry the
        // permission to attend: not revoked, of an active role, on an active
        // account. Read here, once, so the grid and the booking cannot
        // disagree about where this practitioner can be booked.
        user: {
          select: {
            active: true,
            roleGrants: {
              where: {
                revokedAt: null,
                role: {
                  active: true,
                  permissions: {
                    some: { permissionCode: ATTEND_PERMISSION },
                  },
                },
              },
              select: { siteId: true },
            },
          },
        },
      },
    });
    if (!row) return null;

    return {
      practitionerId: row.id,
      // An inactive practitioner is unbookable for the same reason as an
      // unschedulable one, and the domain only knows the one flag.
      schedulable: row.schedulable && row.active,
      siteIds: row.sites.map((site) => site.siteId),
      attendScopes: row.user.active
        ? row.user.roleGrants.map((grant) => grant.siteId)
        : [],
    };
  }

  /**
   * The active rules whose validity window touches `[notBefore, notAfter]`.
   *
   * AG-012, AG-028. THE ORDER IS EXPLICIT AND DETERMINISTIC: nothing forbids
   * two rules in force over the same hours, and without an order the row
   * PostgreSQL happens to return first decided whether a booking was accepted
   * — an answer that can change on its own after a `VACUUM`. The order is the
   * one `mostRecentlyInForce` states in the domain, which is where the
   * criterion is written and tested; this is the adapter refusing to hand
   * over an arbitrary sequence in the first place.
   */
  private async loadRules(
    practitionerId: string,
    siteId: string,
    window: { notBefore: Date; notAfter: Date },
  ): Promise<ScheduleRule[]> {
    const rows = await this.prisma.practitionerScheduleRule.findMany({
      where: {
        practitionerId,
        siteId,
        active: true,
        validFrom: { lte: window.notAfter },
        OR: [{ validTo: null }, { validTo: { gte: window.notBefore } }],
      },
      orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
    });
    return rows.map(toScheduleRule);
  }

  /**
   * AG-020, AG-029, and AG-026 around them.
   *
   * ONE INSERT AND NO PRIOR READ. The three `EXCLUDE USING gist` constraints
   * decide who gets the slot, so this method's job is to let them decide and
   * to survive the one failure that means nothing to the user: a transaction
   * PostgreSQL aborted for serialisation.
   *
   * `40001` is retried because it is not an answer — the transaction was
   * killed before it could produce one. On the retry the winner's row is
   * committed, so the loser now gets the honest `23P01`, which reaches the
   * client as `PRACTITIONER_SLOT_TAKEN`. Without this the same race answers
   * "that slot is taken" or "try again" depending on the millisecond.
   */
  async book(booking: NewBooking): Promise<AgendaEntryView> {
    try {
      const row = await withSerialisationRetry(
        () =>
          this.prisma.agendaEntry.create({
            data: {
              kind: 'APPOINTMENT',
              siteId: booking.siteId,
              practitionerId: booking.practitionerId,
              patientId: booking.patientId,
              roomId: booking.roomId,
              startsAt: booking.startsAt,
              endsAt: booking.endsAt,
              bookingChannel: booking.bookingChannel,
              serviceId: booking.serviceId,
              reason: booking.reason,
              createdById: booking.createdById,
              /**
               * AG-035, AG-036, D-005. The three fields of an overbooking move
               * TOGETHER: `blocks_calendar = false` is what takes the row out
               * of the `EXCLUDE` predicate, and the reason and the authoriser
               * are what stop that from being an exception with no record.
               * `agenda_entry_overbooking_coherence` refuses any other
               * combination, so this is the only place that can compose one.
               */
              ...(booking.overbooking === undefined
                ? {}
                : {
                    blocksCalendar: false,
                    overbookingReason: booking.overbooking.reason,
                    overbookingAuthorisedById:
                      booking.overbooking.authorisedById,
                  }),
            },
            select: ENTRY_SELECT,
          }),
        {
          attempts: BOOKING_ATTEMPTS,
          onRetry: (attempt) =>
            // No interpolation: the logger prunes by allowlist and a template
            // string walks straight past it.
            this.logger.warn(
              { retries: attempt, error_code: 'SERIALISATION_RETRY' },
              'booking retried after a serialisation failure',
            ),
        },
      );

      return toEntryView(row);
    } catch (error) {
      if (!isSerialisationFailure(error)) throw error;

      /**
       * AG-026: at `error` level, because this one IS ours.
       *
       * A slot conflict is the system working and logs at `warn` through the
       * filter. Exhausting the retries means the database could not commit a
       * booking three times running, and nobody finds that out unless it is
       * loud.
       */
      this.logger.error(
        { error_code: 'BOOKING_RETRY_EXHAUSTED', retries: BOOKING_ATTEMPTS },
        'booking abandoned after exhausting serialisation retries',
      );
      throw new BookingRetryExhaustedError(BOOKING_ATTEMPTS);
    }
  }

  /**
   * AG-037. A block of agenda, arbitrated by the very same constraints.
   *
   * THERE IS NO OVERLAP CHECK HERE EITHER, and that is the requirement rather
   * than an omission: the predicate of the three `EXCLUDE USING gist` is
   * `released_at IS NULL AND blocks_calendar` and says nothing about `kind`,
   * so a block competes with appointments and with other blocks exactly as an
   * appointment does — since `20260806022956`, before this method existed. The
   * enumeration AG-038 asks for is a READ the service does first; this write
   * is what makes the guarantee real when that read goes stale.
   *
   * `status: 'BLOCKED'` is the one state AG-046 reserves for blocks. It is set
   * at creation because nothing can move a block afterwards — `assertTransition`
   * refuses every target for `kind = BLOCK`, since all six of them state
   * something about a patient a block does not have.
   *
   * THE REASON GOES INTO `reason` AND IS NOT SERVED BACK. It is the same
   * column the day's listing deliberately never reads (AG-072, AG-074): the
   * line this module draws is by COLUMN and not by row, because a serialiser
   * that decided per row would be one condition away from serving a patient's
   * motive. What a block needs on screen is its interval, and that travels.
   */
  async blockAgenda(block: NewBlock): Promise<AgendaEntryView> {
    try {
      const row = await withSerialisationRetry(
        () =>
          this.prisma.agendaEntry.create({
            data: {
              kind: 'BLOCK',
              status: 'BLOCKED',
              siteId: block.siteId,
              practitionerId: block.practitionerId,
              roomId: block.roomId,
              startsAt: block.startsAt,
              endsAt: block.endsAt,
              reason: block.reason,
              createdById: block.createdById,
            },
            select: ENTRY_SELECT,
          }),
        {
          attempts: BOOKING_ATTEMPTS,
          onRetry: (attempt) =>
            this.logger.warn(
              { retries: attempt, error_code: 'SERIALISATION_RETRY' },
              'block retried after a serialisation failure',
            ),
        },
      );

      return toEntryView(row);
    } catch (error) {
      if (!isSerialisationFailure(error)) throw error;

      this.logger.error(
        { error_code: 'BOOKING_RETRY_EXHAUSTED', retries: BOOKING_ATTEMPTS },
        'block abandoned after exhausting serialisation retries',
      );
      throw new BookingRetryExhaustedError(BOOKING_ATTEMPTS);
    }
  }

  /**
   * AG-100. How many overbookings this practitioner already holds that day.
   *
   * BY THE INSTANT IT STARTS, and not by overlap — which is the opposite
   * choice to the daily agenda two methods above, and deliberate. The cap is
   * about how many exceptions were made ON a date; an overbooking belongs to
   * the date it begins, and matching by overlap would count one appointment
   * against two days when it happens to straddle a midnight nobody works.
   *
   * The bounds are instants the service resolved in `America/Guayaquil`
   * (AG-001). No `::date` cast anywhere: that one uses the session's zone, and
   * a 19:30 overbooking would count against the following day — at which point
   * the cap stops limiting the evenings, which is exactly when it is abused.
   *
   * RELEASED ONES DO NOT COUNT. A cancelled or no-show overbooking gave its
   * exception back; spending a cap on it would refuse a real urgency because
   * of an appointment nobody is attending.
   */
  /**
   * AG-151. The practitioner's entries in force touching the interval, at any
   * site, and their rules in force that day at the OTHER sites.
   *
   * THE SAME PREDICATE AS `agenda_entry_no_practitioner_overlap` for «in
   * force» —`released_at IS NULL`, `[)`— but WITHOUT `blocks_calendar`: an
   * overbooking elsewhere occupies nothing and is exactly one of the cases.
   * The two reads are independent and go together.
   */
  async presenceOf(query: PresenceQuery): Promise<{
    entries: PresenceEntry[];
    rulesElsewhere: ScheduleRule[];
  }> {
    const day = new Date(`${query.date}T00:00:00Z`);
    const [entries, rules] = await Promise.all([
      asEverySite('practitioner-occupancy', async () =>
        this.prisma.agendaEntry.findMany({
          where: {
            practitionerId: query.practitionerId,
            releasedAt: null,
            startsAt: { lt: query.endsAt },
            endsAt: { gt: query.startsAt },
          },
          select: {
            kind: true,
            siteId: true,
            blocksCalendar: true,
            startsAt: true,
            endsAt: true,
          },
        }),
      ),
      this.prisma.practitionerScheduleRule.findMany({
        where: {
          practitionerId: query.practitionerId,
          siteId: { not: query.siteId },
          active: true,
          validFrom: { lte: day },
          OR: [{ validTo: null }, { validTo: { gte: day } }],
        },
      }),
    ]);
    return { entries, rulesElsewhere: rules.map(toScheduleRule) };
  }

  async overbookingCount(query: OverbookingCountQuery): Promise<number> {
    return this.prisma.agendaEntry.count({
      where: {
        siteId: query.siteId,
        practitionerId: query.practitionerId,
        blocksCalendar: false,
        // AG-190: neither is a walk-in, which is off the calendar because the
        // patient is here and asked for no hour (C1 of the review).
        walkInAt: null,
        // AG-173: an emergency moved to today is off the calendar and is
        // not an overbooking; it does not spend the site's cap (AG-100).
        emergencyMovedAt: null,
        releasedAt: null,
        startsAt: { gte: query.from, lt: query.untilExclusive },
      },
    });
  }

  /**
   * AG-101. What the NAMED AUTHORISER may do at this site.
   *
   * IT ASKS THE SAME TABLES THE REQUEST GUARD ASKS, and it asks them of
   * SOMEBODY ELSE — which is why it cannot reuse the principal in CLS: that
   * one is whoever is calling, and the whole point of AG-103 is that the two
   * are different people. No module imports another, so the agenda declares
   * the question in its port and answers it here, the same route AG-027 took
   * for the patient's merge state.
   *
   * REVOKED GRANTS AND INACTIVE ROLES ARE FILTERED IN THE QUERY, never
   * afterwards: a filter in application code is one somebody can forget, and
   * the consequence here is a revoked role still authorising exceptions to the
   * strongest guarantee of the module. An INACTIVE ACCOUNT holds nothing
   * either — a doctor who left the clinic cannot be named as the authoriser of
   * today's urgency.
   *
   * `siteId: null` IS A GRANT EVERYWHERE (AU-011). The clinic director is not
   * hired at one site, and dropping those grants here would refuse the very
   * person D-005 names as the third case.
   */
  async authoriserPermissions(
    query: AuthoriserPermissionsQuery,
  ): Promise<readonly string[]> {
    const grants = await this.prisma.userRoleGrant.findMany({
      where: {
        userId: query.userId,
        revokedAt: null,
        user: { active: true },
        role: { active: true },
        OR: [{ siteId: query.siteId }, { siteId: null }],
      },
      select: { role: { select: { permissions: { select: { permissionCode: true } } } } }, // prettier-ignore
    });

    return [
      ...new Set(
        grants.flatMap((grant) =>
          grant.role.permissions.map((held) => held.permissionCode),
        ),
      ),
    ];
  }

  /**
   * AG-038. The appointments standing inside the interval about to be blocked.
   *
   * APPOINTMENTS ONLY (`kind = APPOINTMENT`), because that is what the
   * requirement enumerates. A block that lands on another block is refused by
   * `agenda_entry_no_practitioner_overlap` with its own message; listing it
   * here would answer «hay 1 cita» about a row that is not one.
   *
   * A TRUE OVERLAP, `starts_at < until AND ends_at > from`: an appointment that
   * began before the interval and runs into it is just as much in the way as
   * one that starts inside it.
   *
   * THE SELECT IS THREE COLUMNS. The name AG-109 grants to the day's listing
   * has no business in an error that reaches logs (AG-074, SC-006), and a
   * value that is never loaded cannot leak into one.
   */
  async blockingAppointments(
    query: BlockingAppointmentsQuery,
  ): Promise<readonly BlockingAppointment[]> {
    return asEverySite('practitioner-occupancy', async () =>
      this.prisma.agendaEntry.findMany({
        where: {
          practitionerId: query.practitionerId,
          kind: 'APPOINTMENT',
          releasedAt: null,
          startsAt: { lt: query.endsAt },
          endsAt: { gt: query.startsAt },
          // AT ANY SITE, on the calendar or off it, and the site is never named
          // (AG-107). AG-038 enmendado (D-207 §8): the practitioner `EXCLUDE`
          // ignores the site, so a week of leave is refused by the
          // appointments of every site, and without them here those came back
          // as a bare `PRACTITIONER_SLOT_TAKEN`. AG-152 (D-085 §7): an
          // overbooking occupies no calendar and the EXCLUDE never sees it;
          // without it the holidays land on a patient who comes anyway.
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        select: { id: true, startsAt: true, endsAt: true },
      }),
    );
  }

  /**
   * AG-004, AG-040 to AG-045: one transition, one transaction.
   *
   * READ, DECIDE, WRITE CONDITIONALLY. The read is by id AND site, so an
   * entry of another site answers exactly like a missing one — telling them
   * apart would confirm foreign entries to whoever guesses identifiers. The
   * policy is the `decide` closure the service built; whatever it throws
   * aborts the transaction with nothing written.
   *
   * THE UPDATE DOES NOT TRUST THE READ. Two receptionists resolve the same
   * BOOKED at the same moment; both closures approve. The `updateMany` is
   * conditioned on the status that was read, so the loser matches zero rows,
   * re-reads, and is refused with the status the WINNER left — the honest
   * 409, not a stale acceptance (AG-040 is what closes AG-025's race here).
   *
   * The history row rides in the same transaction (AG-004): a transition
   * that could commit without its history would make `agenda_status_history`
   * a best-effort diary. And this module only ever INSERTS into it (AG-005).
   */
  async transition(
    command: TransitionCommand,
    decide: (entry: TransitionRead) => StatusChange,
  ): Promise<AgendaEntryView> {
    return this.prisma.$transaction(async (tx) => {
      if (command.actor) {
        await declareAuditActorInTransaction(
          tx,
          {
            userId: command.changedById,
            ip: command.actor.ip,
            userAgent: command.actor.userAgent,
          },
          command.actor.at,
        );
      }
      await applyStatusChange(tx, command, decide);

      const entry = await tx.agendaEntry.findUniqueOrThrow({
        where: { id: command.entryId },
        select: ENTRY_SELECT,
      });
      return toEntryView(entry);
    });
  }

  /**
   * AG-122 to AG-127. Moves the PATIENT axis from a documented fact.
   *
   * NO ROUTE REACHES THIS METHOD, and that is AG-122 rather than an unfinished
   * edge: the five derived statuses have no endpoint that sets them, and the
   * callers are the facts of `encounter`, which has no code yet.
   *
   * THE UPDATE DOES NOT TRUST THE READ, exactly like `applyStatusChange`: it
   * is conditioned on the subject status that was read, so two facts arriving
   * at once produce one winner and the loser is refused with the state the
   * winner left, never with a stale one.
   *
   * WHAT THIS DOES NOT YET WRITE, and it has to be said out loud: the trail of
   * AG-126. `subject_status_at` is the instant of the LAST change — a cache of
   * the last row, which is what makes AG-135 computable without a join — and
   * at the third change nothing can answer when the first two happened or who
   * caused them. `agenda_subject_status_history` is the «Falta esquema» of
   * AG-126 and lands with the encounter facts that will call this.
   */
  async recordSubjectStatus(
    command: SubjectStatusCommand,
    decide: (entry: SubjectStatusRead) => PatientSubjectStatus,
  ): Promise<AgendaEntryView> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.agendaEntry.findFirst({
        where: { id: command.entryId, siteId: command.siteId },
        select: { id: true, kind: true, status: true, subjectStatus: true },
      });
      // AG-071: an entry of another site answers exactly like a missing one.
      if (!row) throw new AgendaEntryNotFoundError();

      const to = decide({
        id: row.id,
        kind: row.kind,
        status: row.status,
        subjectStatus: row.subjectStatus,
      });

      const updated = await tx.agendaEntry.updateMany({
        where: {
          id: command.entryId,
          siteId: command.siteId,
          subjectStatus: row.subjectStatus,
        },
        // The two columns move together or the CHECK
        // `agenda_entry_subject_status_carries_its_instant` refuses the row.
        data: { subjectStatus: to, subjectStatusAt: command.at },
      });
      if (updated.count === 0) {
        // Somebody else moved the patient axis between our read and our
        // write. The refusal names what IS there now, not what we read.
        const current = await tx.agendaEntry.findUniqueOrThrow({
          where: { id: command.entryId },
          select: { subjectStatus: true },
        });
        throw new SubjectStatusNotDerivableError(current.subjectStatus);
      }

      const entry = await tx.agendaEntry.findUniqueOrThrow({
        where: { id: command.entryId },
        select: ENTRY_SELECT,
      });
      return toEntryView(entry);
    });
  }

  /**
   * AG-071. One entry of one site, or `null` for anything else.
   *
   * A READ AND NOT A LOCK. Rescheduling needs the practitioner and the patient
   * of the appointment in order to judge the new interval before it opens a
   * transaction, and neither column is written by any path of this system. The
   * things that DO move under us — the status, the release, an encounter — are
   * re-read and re-arbitrated inside `reschedule`, so a stale read here can
   * only cost a refusal, never a wrong write.
   */
  async findEntry(query: EntryQuery): Promise<AgendaEntryView | null> {
    const row = await this.prisma.agendaEntry.findFirst({
      where: { id: query.entryId, siteId: query.siteId },
      select: ENTRY_SELECT,
    });
    return row === null ? null : toEntryView(row);
  }

  /**
   * AG-190. The walk-in and its arrival, one transaction. The row is born
   * `BOOKED` off the calendar (`walk_in_at`, the third reason of
   * `agenda_entry_overbooking_coherence`), and then goes through the SAME
   * status change as any arrival — history, emergency call, colour — so a
   * walk-in is never a second kind of arrival with rules of its own.
   */
  async registerWalkIn(
    walkIn: NewWalkIn,
    arrive: (entry: TransitionRead) => StatusChange,
  ): Promise<AgendaEntryView> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId: walkIn.siteId,
          practitionerId: walkIn.practitionerId,
          patientId: walkIn.patientId,
          startsAt: walkIn.startsAt,
          endsAt: walkIn.endsAt,
          bookingChannel: 'WALK_IN',
          reason: walkIn.reason,
          createdById: walkIn.createdById,
          blocksCalendar: false,
          walkInAt: walkIn.startsAt,
        },
        select: { id: true },
      });

      await applyStatusChange(
        tx,
        {
          siteId: walkIn.siteId,
          entryId: created.id,
          changedById: walkIn.createdById,
        },
        arrive,
      );

      const entry = await tx.agendaEntry.findUniqueOrThrow({
        where: { id: created.id },
        select: ENTRY_SELECT,
      });
      return toEntryView(entry);
    });
  }

  /**
   * AG-193, AG-194. The row is LOCKED before `decide` reads it, so two
   * colours given at once are judged one after the other: the second sees the
   * first as its predecessor, and its «baja» is judged against it.
   */
  async assignTriage(
    command: TransitionCommand,
    decide: (entry: TriageRead) => TriageAssignment | null,
  ): Promise<AgendaEntryView> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        {
          kind: AgendaEntryKind;
          status: AgendaEntryStatus;
          released_at: Date | null;
          subject_status: PatientSubjectStatus | null;
          triage_level: TriageLevel | null;
        }[]
      >`
        SELECT "kind", "status", "released_at", "subject_status", "triage_level"
          FROM "agenda_entry"
         WHERE "id" = ${command.entryId}::uuid
           AND "site_id" = ${command.siteId}::uuid
         FOR UPDATE`;
      const row = locked[0];
      if (!row) throw new AgendaEntryNotFoundError();

      const assignment = decide({
        kind: row.kind,
        status: row.status,
        releasedAt: row.released_at,
        subjectStatus: row.subject_status,
        triageLevel: row.triage_level,
      });
      if (assignment !== null) {
        await insertTriageAssignment(tx, command.entryId, assignment);
      }

      const entry = await tx.agendaEntry.findUniqueOrThrow({
        where: { id: command.entryId },
        select: ENTRY_SELECT,
      });
      return toEntryView(entry);
    });
  }

  /** AG-203. See the port. */
  async sameDayAppointments(query: {
    siteId: string;
    patientId: string;
    from: Date;
    untilExclusive: Date;
  }): Promise<SameDayAppointment[]> {
    return this.prisma.agendaEntry.findMany({
      where: {
        siteId: query.siteId,
        // PA-055: the chart and those it absorbed — an appointment booked on
        // a duplicate merged into this one is the same person's day.
        ...chartScope(query.patientId),
        kind: 'APPOINTMENT',
        releasedAt: null,
        status: { in: ['BOOKED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] },
        startsAt: { gte: query.from, lt: query.untilExclusive },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: { id: true, status: true, startsAt: true },
    });
  }

  /** AG-192. See `onScheduleAt`. */
  async practitionersOnDuty(
    siteId: string,
    at: Date,
  ): Promise<OnDutyPractitioner[]> {
    const rows = await onScheduleAt(this.prisma, siteId, at);
    return rows.map((row) => ({ id: row.practitioner_id, name: row.name }));
  }

  /**
   * AG-050 to AG-052, AG-162, AG-164, AG-132. One edit of the SAME row.
   *
   * READ, DECIDE, WRITE CONDITIONALLY, as `transition`: the policy judges the
   * row inside the transaction, and the `updateMany` is conditioned on the
   * status and the release that were read, so a concurrent transition makes
   * the edit lose honestly. The stamp is what `trg_agenda_entry_record_version`
   * demands; it archives the previous row in the same statement.
   *
   * AG-052 IS THE STATEMENT. A moved interval that a constraint refuses
   * (`23P01`) aborts the one `UPDATE`, and the appointment stays where it was.
   */
  async editEntry(
    command: EditCommand,
    decide: (entry: EditRead) => EntryEdit,
  ): Promise<AgendaEntryView> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.agendaEntry.findFirst({
        where: { id: command.entryId, siteId: command.siteId },
        select: {
          id: true,
          kind: true,
          status: true,
          releasedAt: true,
          emergencyAssessedAt: true,
          emergencyAssessedById: true,
          emergencyFlaggedAt: true,
          // AG-176: whose board note it is, to clear it on a change of patient.
          patientId: true,
          // AG-192: a walk-in in the room may change hands.
          walkInAt: true,
          _count: { select: { waitlistOrigin: true } },
        },
      });
      if (!row) throw new AgendaEntryNotFoundError();

      const attention = await lockLiveAttention(tx, command.entryId);
      const { _count, walkInAt, ...read } = row;
      const edit = decide({
        ...read,
        walkIn: walkInAt !== null,
        hasEncounter: attention !== null,
        fromWaitlist: _count.waitlistOrigin > 0,
      });

      const updated = await tx.agendaEntry.updateMany({
        where: {
          id: command.entryId,
          siteId: command.siteId,
          status: row.status,
          releasedAt: row.releasedAt,
          // AG-129: two corrections racing to «sí» notify once.
          ...(edit.emergency
            ? { emergencyFlaggedAt: row.emergencyFlaggedAt }
            : {}),
        },
        data: {
          startsAt: edit.startsAt,
          endsAt: edit.endsAt,
          practitionerId: edit.practitionerId,
          serviceId: edit.serviceId,
          roomId: edit.roomId,
          reason: edit.reason,
          bookingChannel: edit.bookingChannel,
          patientId: edit.patientId,
          // AG-162, AG-176. The board note was written about the patient who
          // WAS here: corrected to another person, it would label them with
          // somebody else's note. Cleared like the reason, stamped by who
          // corrected the appointment.
          ...(edit.patientId !== undefined && edit.patientId !== row.patientId
            ? {
                boardNote: null,
                boardNoteById: command.editedById,
                boardNoteAt: command.at,
              }
            : {}),
          ...(edit.clearOverbooking
            ? {
                blocksCalendar: true,
                overbookingAuthorisedById: null,
                overbookingReason: null,
              }
            : {}),
          ...(edit.emergency
            ? {
                emergencyAssessedAt: edit.emergency.assessedAt,
                emergencyAssessedById: edit.emergency.assessedById,
                emergencyFlaggedAt: edit.emergency.flaggedAt,
                emergencyFlaggedById: edit.emergency.flaggedById,
                emergencyNote: edit.emergency.note,
              }
            : {}),
          editedById: command.editedById,
          editedAt: command.at,
        },
      });
      if (updated.count === 0) {
        // Somebody changed its status between our read and our write: the
        // refusal names what IS there now.
        const current = await tx.agendaEntry.findUniqueOrThrow({
          where: { id: command.entryId },
          select: { status: true },
        });
        throw new AgendaEntryNotEditableError(current.status);
      }

      // AG-185. Correcting the patient cleared the board note above: that is
      // a write of the note too, and it leaves its trail row, without the
      // content, in this same transaction.
      if (edit.patientId !== undefined && edit.patientId !== row.patientId) {
        await tx.accessAudit.create({
          data: {
            occurredAt: command.at,
            userId: command.editedById,
            resourceType: 'agenda_entry_board_note',
            resourceId: command.entryId,
            action: 'UPDATE',
          },
        });
      }

      if (edit.emergencyAlert) {
        await raiseEmergencyAlert(tx, command.entryId, edit.emergencyAlert);
      }

      const entry = await tx.agendaEntry.findUniqueOrThrow({
        where: { id: command.entryId },
        select: ENTRY_SELECT,
      });
      return toEntryView(entry);
    });
  }

  /**
   * AG-168. The replaced versions, newest first. The motive of the visit and
   * the notes are in the archived row and are NOT served (AG-072, AG-074).
   */
  async entryVersions(query: EntryQuery): Promise<AgendaEntryVersion[]> {
    // AU-071 (BA-12). The port promises the site; an entry of another site
    // has no history to show, whoever calls this without `findEntry` first.
    const own = await this.prisma.agendaEntry.findFirst({
      where: { id: query.entryId, siteId: query.siteId },
      select: { id: true },
    });
    if (own === null) return [];
    const versions = await this.prisma.recordVersion.findMany({
      where: { resourceType: 'agenda_entry', resourceId: query.entryId },
      orderBy: { version: 'desc' },
      select: {
        version: true,
        data: true,
        changedAt: true,
        changedBy: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    // ADR-013. A version archived before 11-10-2026 names `service_type_id`,
    // a row that no longer exists; only an id that IS a service is served,
    // and the rest is unknown rather than an id pointing at nothing.
    const archived = versions.map(
      (version) => version.data as unknown as ArchivedEntry,
    );
    const named = archived
      .map((data) => data.service_id ?? data.service_type_id ?? null)
      .filter((id): id is string => id !== null);
    const known = new Set(
      named.length === 0
        ? []
        : (
            await this.prisma.service.findMany({
              where: { id: { in: [...new Set(named)] } },
              select: { id: true },
            })
          ).map((row) => row.id),
    );
    return versions.map((version, index) => {
      const data = archived[index]!;
      const serviceId = data.service_id ?? data.service_type_id ?? null;
      return {
        version: version.version,
        replacedAt: version.changedAt,
        replacedBy: {
          id: version.changedBy.id,
          name: `${version.changedBy.firstName} ${version.changedBy.lastName}`,
        },
        startsAt: new Date(data.starts_at),
        endsAt: new Date(data.ends_at),
        practitionerId: data.practitioner_id,
        roomId: data.room_id,
        serviceId:
          serviceId !== null && known.has(serviceId) ? serviceId : null,
        bookingChannel: data.booking_channel,
        patientId: data.patient_id,
        blocksCalendar: data.blocks_calendar,
        emergencyFlagged:
          data.emergency_assessed_at === null
            ? null
            : data.emergency_flagged_at !== null,
      };
    });
  }
}

/**
 * READ, DECIDE, WRITE CONDITIONALLY — the half `transition` and `reschedule`
 * share (AG-004, AG-040 to AG-045).
 *
 * The read is by id AND site, so an entry of another site answers exactly like
 * a missing one — telling them apart would confirm foreign entries to whoever
 * guesses identifiers. The policy is the `decide` closure the service built;
 * whatever it throws aborts the caller's transaction with nothing written.
 *
 * THE UPDATE DOES NOT TRUST THE READ. Two receptionists resolve the same
 * BOOKED at the same moment; both closures approve. The `updateMany` is
 * conditioned on the status that was read, so the loser matches zero rows,
 * re-reads, and is refused with the status the WINNER left — the honest 409,
 * not a stale acceptance (AG-040 is what closes AG-025's race here).
 *
 * The history row rides in the same transaction (AG-004): a change that could
 * commit without its history would make `agenda_status_history` a best-effort
 * diary. And this module only ever INSERTS into it (AG-005).
 *
 * A FUNCTION AND NOT A METHOD: it needs the transaction client and nothing of
 * `this`, and taking `tx` as a parameter is what makes it impossible to call
 * outside one.
 */
async function applyStatusChange(
  tx: Prisma.TransactionClient,
  command: TransitionCommand,
  decide: (entry: TransitionRead) => StatusChange,
): Promise<void> {
  const row = await tx.agendaEntry.findFirst({
    where: { id: command.entryId, siteId: command.siteId },
    select: {
      id: true,
      kind: true,
      status: true,
      startsAt: true,
      endsAt: true,
      releasedAt: true,
      noShowAt: true,
      // AG-120. The delay and the emergency that exempts it.
      checkedInAt: true,
      emergencyFlaggedAt: true,
      bookingChannel: true,
      lateAdmissionById: true,
    },
  });
  if (!row) throw new AgendaEntryNotFoundError();

  const attention = await lockLiveAttention(tx, command.entryId);

  // AG-163. Where a no-show goes back to: the status its history says it
  // left. Read only for a no-show; nothing else needs it.
  const noShowRow =
    row.status === 'NO_SHOW'
      ? await tx.agendaStatusHistory.findFirst({
          where: { agendaEntryId: command.entryId, toStatus: 'NO_SHOW' },
          orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
          select: { fromStatus: true },
        })
      : null;

  const fromStatus = row.status;
  const change = decide({
    id: row.id,
    kind: row.kind,
    status: fromStatus,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    releasedAt: row.releasedAt,
    noShowAt: row.noShowAt,
    checkedInAt: row.checkedInAt,
    emergencyFlagged: row.emergencyFlaggedAt !== null,
    walkIn: row.bookingChannel === 'WALK_IN',
    alreadyAdmittedLate: row.lateAdmissionById !== null,
    statusBeforeNoShow: noShowRow?.fromStatus ?? null,
    hasEncounter: attention !== null,
    encounterHasClinicalAct: attention?.hasClinicalAct ?? false,
    encounterInProgress: attention?.inProgress ?? false,
  });

  /**
   * EVERYTHING THE CLOSURE DECIDED ON is re-arbitrated by the WRITE, not
   * only `status` (adversarial review of E2, P1 and P2-1):
   *
   *  - no live encounter when the move releases the slot. The decide saw
   *    none, but one can be committed between our read and our write, and
   *    cancelling an attended appointment is exactly what AG-045 prohibits.
   *    An encounter that already existed is LOCKED above, so the only one
   *    that can appear is a new one, and the predicate catches it.
   *    AG-148 is the one release that keeps its live attention — the one it
   *    is about to interrupt, locked above — so it does not ask for none.
   *  - `releasedAt: null` when the effects stamp a release. It is what stops
   *    a second reschedule of an entry that was already released from
   *    overwriting the first release instant.
   */
  // A Date stamps a release; `null` is AG-154 taking one back, which must
  // NOT demand an unreleased row — it demands the released one it read.
  const releasing = change.effects.releasedAt instanceof Date;
  // A live attention that EXISTED is locked above and no second one can be
  // created while it lives (EN-168): only an appointment read WITHOUT one
  // needs the write to re-check that none appeared.
  const guardsAttention = releasing && attention === null;
  const updated = await tx.agendaEntry.updateMany({
    where: {
      id: command.entryId,
      siteId: command.siteId,
      status: fromStatus,
      ...(releasing ? { releasedAt: null } : {}),
      ...(guardsAttention ? { encounters: { none: LIVE_ENCOUNTER } } : {}),
    },
    data: {
      status: change.to,
      ...change.effects,
      ...(change.cancellationNote === undefined
        ? {}
        : { cancellationNote: change.cancellationNote }),
    },
  });
  if (updated.count === 0) {
    // Somebody else changed what we decided on, between our read and our
    // write. WHICH dimension changed decides the refusal: blaming the
    // status when an encounter appeared would tell the receptionist to
    // retry an action AG-045 forbids.
    const current = await tx.agendaEntry.findUniqueOrThrow({
      where: { id: command.entryId },
      select: {
        status: true,
        encounters: { where: LIVE_ENCOUNTER, select: { id: true } },
      },
    });
    if (guardsAttention && current.encounters.length > 0) {
      throw new AgendaEntryHasEncounterError();
    }
    throw new InvalidAgendaTransitionError(current.status, change.to);
  }

  /**
   * AG-148 (D-081 §2). The attention was opened and nobody wrote a note:
   * the patient left before the doctor. It is interrupted with origin
   * `PATIENT`, by whoever recorded the departure, at the same instant —
   * otherwise it would stay `OPEN` on nobody's desk for ever.
   */
  if (change.interruptAttention !== undefined && attention !== null) {
    const { reason, at } = change.interruptAttention;
    // Conditioned on the attention still being in progress: it is locked, so
    // this cannot lose a race, and if it ever did the refusal is the honest
    // answer rather than overwriting somebody else's interruption.
    const interrupted = await tx.encounter.updateMany({
      where: { id: attention.id, status: { in: ['OPEN', 'ON_HOLD'] } },
      data: {
        status: 'DISCONTINUED',
        endedAt: at,
        discontinuedReason: reason,
        discontinuedOrigin: 'PATIENT',
        discontinuedById: command.changedById,
        discontinuedAt: at,
      },
    });
    if (interrupted.count === 0) throw new AgendaEntryHasEncounterError();
  }

  await tx.agendaStatusHistory.create({
    data: {
      agendaEntryId: command.entryId,
      fromStatus,
      toStatus: change.to,
      changedById: command.changedById,
      note: change.historyNote,
    },
  });

  if (change.emergencyAlert) {
    await raiseEmergencyAlert(tx, command.entryId, change.emergencyAlert);
  }

  // AG-193. The colour given with the arrival, AFTER the arrival: the base
  // gives one only to a patient who is waiting, and that is what the update
  // above just made true.
  if (change.triage) {
    await insertTriageAssignment(tx, command.entryId, change.triage);
  }

  // AG-201. «Viene referido», in the arrival's own transaction: if the
  // referral is refused, the arrival is not recorded either, and the other
  // way round.
  if (change.referral) {
    await tx.arrivalReferral.create({
      data: {
        agendaEntryId: command.entryId,
        origin: change.referral.origin,
        // `@db.Date`: midnight UTC of the clinical date, which PostgreSQL
        // stores as that date whatever the session's zone.
        referredOn:
          change.referral.referredOn === null
            ? null
            : new Date(`${change.referral.referredOn}T00:00:00.000Z`),
        reason: change.referral.reason,
        recordedById: change.referral.recordedById,
        recordedAt: change.referral.recordedAt,
      },
    });
  }
}

/**
 * AG-193, AG-194. One colour. `previous_level` is the base's to fill
 * (`trg_agenda_triage_assignment_before_insert`), and the base copies the new
 * one to the entry; nothing here writes `agenda_entry.triage_level`.
 */
async function insertTriageAssignment(
  tx: Prisma.TransactionClient,
  agendaEntryId: string,
  triage: TriageAssignment,
): Promise<void> {
  await tx.agendaTriageAssignment.create({
    data: {
      agendaEntryId,
      level: triage.level,
      reason: triage.reason,
      assignedById: triage.assignedById,
      assignedAt: triage.at,
    },
  });
}

/**
 * AG-129 (D-170 §1). The notice of an emergency arrival, in the transaction of
 * the call: no row, no notice; no notice, no row.
 *
 * WHOM IT REACHES: the practitioner of the appointment AND everyone with a
 * schedule at the site at the instant of the notice — an active rule of this
 * site, in force that Guayaquil day, of that weekday, whose span holds the
 * Guayaquil time, with no live block of theirs covering the instant. One row
 * per recipient, none repeated. A deactivated account gets no row: a row
 * addressed to it would make the detail say «Se avisó a…» to nobody.
 *
 * THE INSTANT IS THE APPLICATION'S (`raise.at`, the arrival's clock), turned
 * into Guayaquil wall time here; never PostgreSQL's `now()`, which the walks
 * cannot move. Holidays are not discounted: telling someone who has a rule on
 * a holiday is telling too many, which is the safe side.
 */
async function raiseEmergencyAlert(
  tx: Prisma.TransactionClient,
  agendaEntryId: string,
  raise: EmergencyAlertRaise,
): Promise<void> {
  const entry = await tx.agendaEntry.findUniqueOrThrow({
    where: { id: agendaEntryId },
    select: {
      siteId: true,
      practitioner: { select: { userId: true, user: { select: { active: true } } } }, // prettier-ignore
    },
  });
  const onSchedule = await onScheduleAt(tx, entry.siteId, raise.at);

  // AG-183 (G1): who was on duty is kept on each row; the practitioner of
  // the appointment is told even when not at the site, but their «Enterado»
  // is not the in-person handover.
  const onDuty = new Set(onSchedule.map((row) => row.user_id));
  const recipients = new Set(onDuty);
  if (entry.practitioner.user.active) recipients.add(entry.practitioner.userId);
  if (recipients.size === 0) return;

  await tx.agendaEmergencyAlert.createMany({
    data: [...recipients].map((recipientId) => ({
      agendaEntryId,
      siteId: entry.siteId,
      recipientId,
      raisedById: raise.raisedById,
      alertedAt: raise.at,
      onDuty: onDuty.has(recipientId),
    })),
  });
}

/**
 * AG-129, AG-192. Who has a schedule at the site at the instant — an active
 * rule of the site, in force that Guayaquil day, of that weekday, whose span
 * holds the Guayaquil time, with no live block of theirs covering it. The
 * instant is the APPLICATION's, never PostgreSQL's `now()`.
 *
 * AG-218 (D-367). AND WHO CAN ATTEND THERE: linked to the site and with a live
 * grant carrying `ATTEND_PERMISSION` at it or clinic-wide — the same filter as
 * `loadPractitioner`. Otherwise the walk-in dialog proposed someone the walk-in
 * then refused, and an emergency alert (AG-129) went to someone who cannot see
 * the patient; with nobody left, AG-129 falls back to the appointment's own.
 */
function onScheduleAt(
  tx: Prisma.TransactionClient | PrismaService,
  siteId: string,
  at: Date,
) {
  return tx.$queryRaw<
    { practitioner_id: string; user_id: string; name: string }[]
  >`
    WITH here AS (
      SELECT (${at}::timestamptz AT TIME ZONE 'America/Guayaquil') AS wall
    )
    SELECT DISTINCT p.id::text AS practitioner_id,
           p.user_id::text AS user_id,
           btrim(u.first_name || ' ' || u.last_name) AS name
      FROM practitioner_schedule_rule r
      JOIN practitioner p ON p.id = r.practitioner_id
      JOIN app_user u ON u.id = p.user_id
      CROSS JOIN here
     WHERE r.site_id = ${siteId}::uuid
       AND r.active
       AND p.active
       AND u.active
       AND EXISTS (
         SELECT 1 FROM practitioner_site ps
          WHERE ps.practitioner_id = p.id AND ps.site_id = r.site_id
       )
       AND EXISTS (
         SELECT 1 FROM user_role_grant g
           JOIN role ro ON ro.id = g.role_id
           JOIN role_permission rp ON rp.role_id = ro.id
          WHERE g.user_id = p.user_id
            AND g.revoked_at IS NULL
            AND ro.active
            AND rp.permission_code = ${ATTEND_PERMISSION}
            AND (g.site_id IS NULL OR g.site_id = r.site_id)
       )
       AND r.weekday = EXTRACT(ISODOW FROM here.wall)
       AND r.valid_from <= here.wall::date
       AND (r.valid_to IS NULL OR r.valid_to >= here.wall::date)
       AND r.start_time <= here.wall::time
       AND here.wall::time < r.end_time
       -- A block at ANY site, which row level security would hide from
       -- the caller: the database answers it (migration 20261209000100_rls_by_site).
       AND NOT practitioner_blocked_at(p.id, ${at}::timestamptz)
     ORDER BY name`;
}

/** EN-168. An encounter that counts: every one but the annulled. */
const LIVE_ENCOUNTER = {
  status: { not: 'ENTERED_IN_ERROR' },
} satisfies Prisma.EncounterWhereInput;

/**
 * AG-045, AG-148. The live attention of an appointment, LOCKED, whether it
 * has any clinical act (D-085 §3: a note, a diagnosis, a procedure, a
 * prescription or an order) and whether it is still in progress.
 *
 * TWO STATEMENTS ON PURPOSE. The lock comes first so that a note being opened
 * at this very moment (`createDraft` locks the same row before it writes,
 * AG-146) either commits before we look or waits until we are done. The note
 * question is asked in LATER statements because, in READ COMMITTED, a
 * statement that waited on a lock still reads with the snapshot it started
 * with: asked in the same statement, «was there an act?» could answer no about
 * a note that had just committed.
 *
 * THE ORDER OF LOCKS IS THE ATTENTION, THEN THE APPOINTMENT, in both modules.
 * `createDraft` takes them in that order too, so the two cannot deadlock.
 */
async function lockLiveAttention(
  tx: Prisma.TransactionClient,
  agendaEntryId: string,
): Promise<{
  id: string;
  hasClinicalAct: boolean;
  inProgress: boolean;
} | null> {
  const locked = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT "id"::text AS id, "status"::text AS status
      FROM "encounter"
     WHERE "agenda_entry_id" = ${agendaEntryId}::uuid
       AND "status" <> 'ENTERED_IN_ERROR'
       FOR UPDATE
  `;
  const row = locked[0];
  if (row === undefined) return null;

  return {
    id: row.id,
    hasClinicalAct: await hasClinicalAct(tx, row.id),
    inProgress: row.status === 'OPEN' || row.status === 'ON_HOLD',
  };
}

/** AG-112. First visit, follow-up, then neither. */
const VISIT_ORDER = (kind: ConsultationVisitKind | null): number =>
  kind === 'FIRST_VISIT' ? 0 : kind === 'FOLLOW_UP' ? 1 : 2;

/** BI-279. The stored text, narrowed; `service_visit_kind_is_known` holds it. */
function toVisitKind(raw: string | null): ConsultationVisitKind | null {
  return raw === 'FIRST_VISIT' || raw === 'FOLLOW_UP' ? raw : null;
}

/** AG-168. The columns of an archived `agenda_entry` row this module reads. */
interface ArchivedEntry {
  starts_at: string;
  ends_at: string;
  practitioner_id: string;
  room_id: string | null;
  /** Since 11-10-2026 (ADR-013). Absent from older versions. */
  service_id?: string | null;
  /** Before ADR-013: the dropped `service_type`, which resolves to nothing. */
  service_type_id?: string | null;
  booking_channel: AgendaEntryVersion['bookingChannel'];
  patient_id: string | null;
  blocks_calendar: boolean;
  emergency_assessed_at: string | null;
  emergency_flagged_at: string | null;
}

/** `YYYY-MM-DD` as the instant PostgreSQL stores for that calendar day. */
function civilDay(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

/**
 * The calendar years an inclusive range of clinical dates touches.
 *
 * On the CALENDAR and not in hours: no zone is involved, so this is the year
 * printed on the date and never the one the host's clock would compute.
 */
function yearsBetween(from: ClinicalDate, to: ClinicalDate): number[] {
  const first = yearOf(from);
  const last = yearOf(to);
  if (last < first) return [];
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

/** A `holiday` row as the domain reads it, exceptions included (AG-092). */
function toHoliday(row: {
  id: string;
  date: Date;
  name: string;
  siteId: string | null;
  workedBy: { siteId: string }[];
}): Holiday {
  return {
    id: row.id,
    // A `date` column round-trips as UTC midnight, so its ISO prefix is a
    // valid calendar date by construction; the cast records that provenance.
    date: row.date.toISOString().slice(0, 10) as ClinicalDate,
    name: row.name,
    siteId: row.siteId,
    workedBySiteIds: row.workedBy.map((exception) => exception.siteId),
  };
}

/** A `practitioner_schedule_rule` row as the domain reads it. */
function toScheduleRule(row: {
  id: string;
  practitionerId: string;
  siteId: string;
  serviceTypeConceptId: string | null;
  weekday: number;
  startTime: Date;
  endTime: Date;
  validFrom: Date;
  validTo: Date | null;
  active: boolean;
}): ScheduleRule {
  return {
    id: row.id,
    practitionerId: row.practitionerId,
    siteId: row.siteId,
    serviceTypeConceptId: row.serviceTypeConceptId,
    weekday: row.weekday,
    // `time` columns arrive as a Date pinned to 1970-01-01 whose UTC parts ARE
    // the wall clock. Local getters would shift the rule by the host offset.
    startTime: WallClockTime.fromTimeColumn(row.startTime),
    endTime: WallClockTime.fromTimeColumn(row.endTime),
    // `date` columns are UTC midnight; the calendar date is their ISO prefix.
    // A `date` column round-trips as UTC midnight, so its ISO prefix is a
    // valid calendar date by construction; the cast records that provenance.
    validFrom: row.validFrom.toISOString().slice(0, 10) as ClinicalDate,
    validTo: row.validTo
      ? (row.validTo.toISOString().slice(0, 10) as ClinicalDate)
      : null,
    active: row.active,
  };
}

/** Row to view. The casts of `kind`, `status` and the channel rest on the PostgreSQL enums behind those columns. */
export function toEntryView(row: {
  id: string;
  kind: string;
  siteId: string;
  practitionerId: string;
  roomId: string | null;
  patientId: string | null;
  patient: { givenName: string; familyName: string } | null;
  startsAt: Date;
  endsAt: Date;
  status: string;
  blocksCalendar: boolean;
  releasedAt: Date | null;
  checkedInAt: Date | null;
  subjectStatus: string | null;
  subjectStatusAt: Date | null;
  emergencyAssessedAt: Date | null;
  emergencyFlaggedAt: Date | null;
  bookingChannel: string | null;
  serviceId: string | null;
  createdById: string | null;
  overbookingReason: string | null;
  overbookingAuthorisedById: string | null;
  rescheduledFromId: string | null;
  rescheduledTo: { id: string }[];
  encounters: { status: string }[];
  lateAdmissionAt: Date | null;
  lateAdmissionBy: { firstName: string; lastName: string } | null;
  emergencyMovedAt: Date | null;
  walkInAt: Date | null;
  triageLevel: TriageLevel | null;
  triageLevelAt: Date | null;
  emergencyAlerts: {
    alertedAt: Date;
    acknowledgedAt: Date | null;
    onDuty: boolean;
    recipient: { firstName: string; lastName: string };
  }[];
}): AgendaEntryView {
  return {
    // Ecuadorian filing order, same as the register screen: surname first.
    patientName: row.patient
      ? `${row.patient.familyName}, ${row.patient.givenName}`
      : null,
    id: row.id,
    kind: row.kind as AgendaEntryView['kind'],
    siteId: row.siteId,
    practitionerId: row.practitionerId,
    roomId: row.roomId,
    patientId: row.patientId,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    status: row.status as AgendaEntryView['status'],
    blocksCalendar: row.blocksCalendar,
    // AG-036: the flag and the WHY travel together, so a client distinguishes
    // an overbooking without asking a second time.
    overbookingReason: row.overbookingReason,
    overbookingAuthorisedById: row.overbookingAuthorisedById,
    releasedAt: row.releasedAt,
    // AG-118: the instant, never the subtraction.
    checkedInAt: row.checkedInAt,
    // AG-121: the patient axis, which the appointment status does not carry.
    subjectStatus: row.subjectStatus as AgendaEntryView['subjectStatus'],
    subjectStatusAt: row.subjectStatusAt,
    // AG-128: the act, and its outcome.
    emergencyAssessedAt: row.emergencyAssessedAt,
    emergencyFlaggedAt: row.emergencyFlaggedAt,
    bookingChannel: row.bookingChannel as AgendaEntryView['bookingChannel'],
    serviceId: row.serviceId,
    createdById: row.createdById,
    // AG-051. `agenda_entry_one_reschedule_per_entry` is what makes reading
    // `[0]` honest: a second successor cannot exist, so this is not "the first
    // of several" but "the one, or none".
    rescheduledFromId: row.rescheduledFromId,
    rescheduledToId: row.rescheduledTo[0]?.id ?? null,
    // AG-150. The filter excludes `ENTERED_IN_ERROR`, which is what makes
    // the cast honest.
    attention:
      (row.encounters[0]?.status as AgendaEntryView['attention'] | undefined) ??
      null,
    // AG-120. The pair is both-or-neither in the base.
    lateAdmission:
      row.lateAdmissionAt && row.lateAdmissionBy
        ? {
            byName:
              `${row.lateAdmissionBy.firstName} ${row.lateAdmissionBy.lastName}`.trim(),
            at: row.lateAdmissionAt,
          }
        : null,
    emergencyMovedAt: row.emergencyMovedAt,
    walkInAt: row.walkInAt,
    triageLevel: row.triageLevel,
    triageLevelAt: row.triageLevelAt,
    // AG-129. Whom it notified, by name.
    emergencyAlerts: row.emergencyAlerts.map((alert) => ({
      recipientName:
        `${alert.recipient.firstName} ${alert.recipient.lastName}`.trim(),
      alertedAt: alert.alertedAt,
      acknowledgedAt: alert.acknowledgedAt,
      onDuty: alert.onDuty,
    })),
  };
}
