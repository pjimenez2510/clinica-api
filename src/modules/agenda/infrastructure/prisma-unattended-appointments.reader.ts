import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { ATTEND_PERMISSION } from '../../../shared/authorisation/attendance';
import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  UnattendedAppointmentsReaderPort,
  UnattendedCandidate,
} from '../application/unattended-appointments.types';
import { type Holiday, yearOf } from '../domain/holiday-calendar';
import type { AgendaDayRule } from '../domain/next-agenda-day';

/** AG-218: the live grants that let an account attend. */
const ATTENDING_GRANT = {
  revokedAt: null,
  role: {
    active: true,
    permissions: { some: { permissionCode: ATTEND_PERMISSION } },
  },
} satisfies Prisma.UserRoleGrantWhereInput;

/**
 * AG-220. One query for the page and one for the count, both narrowed by the
 * same `where`: the practitioner of the appointment fails at least one of the
 * conditions `unattendedReason` checks. The domain then names which.
 */
@Injectable()
export class PrismaUnattendedAppointmentsReader implements UnattendedAppointmentsReaderPort {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    siteId: string,
    window: { todayStartsAt: Date; notBookingUntil: Date },
    page: { skip: number; take: number },
  ): Promise<{
    total: number;
    toMove: number;
    items: readonly UnattendedCandidate[];
  }> {
    const appointment = {
      siteId,
      // An appointment always has a patient (a BLOCK never does).
      kind: 'APPOINTMENT',
      releasedAt: null,
    } satisfies Prisma.AgendaEntryWhereInput;
    const booked = {
      status: { in: ['BOOKED', 'CONFIRMED'] },
      startsAt: { gte: window.todayStartsAt },
    } satisfies Prisma.AgendaEntryWhereInput;
    const inClinic = {
      status: { in: ['CHECKED_IN', 'IN_PROGRESS'] },
    } satisfies Prisma.AgendaEntryWhereInput;
    // Nobody CAN attend it: booked, or the patient already in the clinic.
    const cannotAttend = {
      OR: [booked, inClinic],
      practitioner: {
        OR: [
          { active: false },
          { sites: { none: { siteId } } },
          { user: { active: false } },
          {
            user: {
              roleGrants: {
                none: {
                  ...ATTENDING_GRANT,
                  OR: [{ siteId }, { siteId: null }],
                },
              },
            },
          },
        ],
      },
    } satisfies Prisma.AgendaEntryWhereInput;
    // «Toma citas» off: the practitioner could still attend, but takes
    // leave of new ones. Only what is still booked; the patient in front of
    // them is theirs (clinical review I-2).
    const notBooking = {
      ...booked,
      practitioner: { schedulable: false },
    } satisfies Prisma.AgendaEntryWhereInput;
    const where: Prisma.AgendaEntryWhereInput = {
      ...appointment,
      OR: [cannotAttend, notBooking],
    };

    // ONE snapshot: the totals and the page from the same instant.
    const [total, toMove, rows] = await this.prisma.$transaction([
      this.prisma.agendaEntry.count({ where }),
      // D-376 §2. Those the practitioner may still attend are listed, but
      // are not what the agenda's button counts — except the near ones
      // (D-377 §1, AG-222): an urgent leave at 07:30, or one announced the
      // evening before, leaves the patient with nobody if nobody calls. And
      // not once recepción confirmed the practitioner attends it (AG-221).
      this.prisma.agendaEntry.count({
        where: {
          ...appointment,
          OR: [
            cannotAttend,
            {
              ...notBooking,
              attendanceConfirmedAt: null,
              startsAt: {
                gte: window.todayStartsAt,
                lt: window.notBookingUntil,
              },
            },
          ],
        },
      }),
      this.prisma.agendaEntry.findMany({
        where,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        skip: page.skip,
        take: page.take,
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          status: true,
          patientId: true,
          patient: { select: { familyName: true, givenName: true } },
          attendanceConfirmedAt: true,
          attendanceConfirmedBy: {
            select: { firstName: true, lastName: true },
          },
          practitioner: {
            select: {
              id: true,
              active: true,
              schedulable: true,
              sites: { select: { siteId: true } },
              user: {
                select: {
                  active: true,
                  firstName: true,
                  lastName: true,
                  roleGrants: {
                    where: ATTENDING_GRANT,
                    select: { siteId: true },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    return {
      total,
      toMove,
      items: rows.map((row) => {
        const { practitioner } = row;
        return {
          entryId: row.id,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          status: row.status as UnattendedCandidate['status'],
          // Non-null: the `where` keeps appointments only.
          patientId: row.patientId!,
          // Ecuadorian filing order, as the agenda (AG-017).
          patientName: row.patient
            ? `${row.patient.familyName}, ${row.patient.givenName}`
            : '',
          practitionerId: practitioner.id,
          practitionerName:
            `${practitioner.user.firstName} ${practitioner.user.lastName}`.trim(),
          attendanceConfirmed:
            row.attendanceConfirmedAt && row.attendanceConfirmedBy
              ? {
                  byName:
                    `${row.attendanceConfirmedBy.firstName} ${row.attendanceConfirmedBy.lastName}`.trim(),
                  at: row.attendanceConfirmedAt,
                }
              : null,
          facts: {
            accountActive: practitioner.user.active,
            practitionerActive: practitioner.active,
            schedulable: practitioner.schedulable,
            siteIds: practitioner.sites.map((site) => site.siteId),
            attendScopes: practitioner.user.roleGrants.map(
              (grant) => grant.siteId,
            ),
          },
        };
      }),
    };
  }

  async agendaDays(
    siteId: string,
    from: ClinicalDate,
    to: ClinicalDate,
  ): Promise<{
    rules: AgendaDayRule[];
    holidays: Holiday[];
    calendarYears: number[];
  }> {
    // AG-093: the years of the window the holiday catalogue has any row for.
    const years = [...new Set([yearOf(from), yearOf(to)])];
    const loaded = await Promise.all(
      years.map((year) =>
        this.prisma.holiday.findFirst({
          where: {
            date: {
              gte: new Date(`${year}-01-01T00:00:00.000Z`),
              lte: new Date(`${year}-12-31T00:00:00.000Z`),
            },
            OR: [{ siteId }, { siteId: null }],
          },
          select: { id: true },
        }),
      ),
    );
    const calendarYears = years.filter((_, index) => loaded[index] !== null);
    const [rules, holidays] = await this.prisma.$transaction([
      this.prisma.practitionerScheduleRule.findMany({
        where: {
          siteId,
          active: true,
          practitioner: { active: true },
          validFrom: { lte: civilDay(to) },
          OR: [{ validTo: null }, { validTo: { gte: civilDay(from) } }],
        },
        select: { weekday: true, validFrom: true, validTo: true },
      }),
      this.prisma.holiday.findMany({
        where: {
          date: { gte: civilDay(from), lte: civilDay(to) },
          OR: [{ siteId }, { siteId: null }],
        },
        select: {
          id: true,
          date: true,
          name: true,
          siteId: true,
          workedBy: { select: { siteId: true } },
        },
      }),
    ]);
    return {
      calendarYears,
      rules: rules.map((rule) => ({
        weekday: rule.weekday,
        validFrom: dateOf(rule.validFrom),
        validTo: rule.validTo ? dateOf(rule.validTo) : null,
      })),
      holidays: holidays.map((row) => ({
        id: row.id,
        date: dateOf(row.date),
        name: row.name,
        siteId: row.siteId,
        workedBySiteIds: row.workedBy.map((worked) => worked.siteId),
      })),
    };
  }
}

/**
 * A `date` column round-trips as UTC midnight, both ways: the bound is built
 * with an explicit `Z` and the value read back by its ISO prefix, so the
 * host's zone never moves a civil day (as `PrismaAgendaRepository`).
 */
function civilDay(date: ClinicalDate): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function dateOf(value: Date): ClinicalDate {
  return value.toISOString().slice(0, 10) as ClinicalDate;
}
