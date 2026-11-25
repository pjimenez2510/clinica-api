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
    notBefore: Date,
    page: { skip: number; take: number },
  ): Promise<{ total: number; items: readonly UnattendedCandidate[] }> {
    const where: Prisma.AgendaEntryWhereInput = {
      siteId,
      // An appointment always has a patient (a BLOCK never does).
      kind: 'APPOINTMENT',
      releasedAt: null,
      OR: [
        {
          status: { in: ['BOOKED', 'CONFIRMED'] },
          startsAt: { gte: notBefore },
        },
        { status: { in: ['CHECKED_IN', 'IN_PROGRESS'] } },
      ],
      practitioner: {
        OR: [
          { active: false },
          { schedulable: false },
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
    };

    const [total, rows] = await Promise.all([
      this.prisma.agendaEntry.count({ where }),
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
