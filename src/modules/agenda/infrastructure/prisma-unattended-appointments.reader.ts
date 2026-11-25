import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { ATTEND_PERMISSION } from '../../../shared/authorisation/attendance';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  UnattendedAppointmentsReaderPort,
  UnattendedCandidate,
} from '../application/unattended-appointments.types';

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
    today: { startsAt: Date; endsAtExclusive: Date },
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
      startsAt: { gte: today.startsAt },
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
      // are not what the agenda's button counts — except today's (D-377 §1):
      // an urgent leave at 07:30 leaves the 09:00 patient with nobody if
      // nobody calls, and recepción must see it.
      this.prisma.agendaEntry.count({
        where: {
          ...appointment,
          OR: [
            cannotAttend,
            {
              ...notBooking,
              startsAt: {
                gte: today.startsAt,
                lt: today.endsAtExclusive,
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
}
