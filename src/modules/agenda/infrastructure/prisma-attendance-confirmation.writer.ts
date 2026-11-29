import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { recordInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { AttendanceConfirmationWriterPort } from '../application/unattended-appointments.types';

/** AG-221: what still has somebody to attend it. */
export const PENDING_STATUSES = ['BOOKED', 'CONFIRMED'] as const;

const fullName = (user: { firstName: string; lastName: string }): string =>
  `${user.firstName} ${user.lastName}`.trim();

/**
 * AG-221 (D-379 §1). «Confirmed that they attend it», on the appointment and
 * in the trail, in one transaction.
 *
 * EVERY CONDITION IS IN THE WRITE, like the board note (AG-184): a
 * confirmation racing a cancellation, a move to another hour, «Toma citas»
 * switched back on or the site taken away (D-386 §2) loses instead of landing on a row nobody asked about
 * (clinical review G2). And the trail row is written only when the mark
 * changes: confirming twice or withdrawing nothing leaves no false entry (M3).
 */
@Injectable()
export class PrismaAttendanceConfirmationWriter implements AttendanceConfirmationWriterPort {
  constructor(private readonly prisma: PrismaService) {}

  async write(
    input: Parameters<AttendanceConfirmationWriterPort['write']>[0],
  ): ReturnType<AttendanceConfirmationWriterPort['write']> {
    return this.prisma.$transaction(async (tx) => {
      const pending = {
        id: input.entryId,
        siteId: input.siteId,
        kind: 'APPOINTMENT',
        releasedAt: null,
        status: { in: [...PENDING_STATUSES] },
        startsAt: { gte: input.todayStartsAt },
      } satisfies Prisma.AgendaEntryWhereInput;
      const { confirm } = input;
      if (confirm) {
        // AG-221 (D-386 §2). The mark says «attends it HERE»: the link to the
        // site is held until this commits, so unlinking it waits and its
        // trigger then sees the mark and clears it. Without the lock, an
        // unlink committing in between cleared nothing and left a mark that
        // came back with the site.
        await tx.$queryRaw`
          SELECT 1 FROM practitioner_site
           WHERE practitioner_id = ${confirm.practitionerId}::uuid
             AND site_id = ${input.siteId}::uuid
             FOR KEY SHARE`;
      }
      const attendsHere = {
        schedulable: false,
        sites: { some: { siteId: input.siteId } },
      } satisfies Prisma.PractitionerWhereInput;
      const updated = await tx.agendaEntry.updateMany({
        where: confirm
          ? {
              ...pending,
              AND: [{ startsAt: confirm.startsAt }],
              practitionerId: confirm.practitionerId,
              practitioner: attendsHere,
              attendanceConfirmedAt: null,
            }
          : { ...pending, attendanceConfirmedAt: { not: null } },
        data: confirm
          ? {
              attendanceConfirmedById: input.actorId,
              attendanceConfirmedAt: input.at,
            }
          : { attendanceConfirmedById: null, attendanceConfirmedAt: null },
      });

      if (updated.count === 1) {
        // Who confirmed or took it back, and when. Same transaction, through
        // the one shared writer of the trail (ADR-011): a confirmation that
        // cannot be traced is not written.
        await recordInTransaction(tx, input.audit, input.entryId);
        if (!confirm) {
          return { kind: 'WRITTEN' as const, attendanceConfirmed: null };
        }
        const confirmer = await tx.user.findUniqueOrThrow({
          where: { id: input.actorId },
          select: { firstName: true, lastName: true },
        });
        return {
          kind: 'WRITTEN' as const,
          attendanceConfirmed: { byName: fullName(confirmer), at: input.at },
        };
      }

      // Nothing changed: say why, or that it already was so.
      const existing = await tx.agendaEntry.findFirst({
        where: { id: input.entryId, siteId: input.siteId },
        select: {
          attendanceConfirmedAt: true,
          attendanceConfirmedBy: {
            select: { firstName: true, lastName: true },
          },
        },
      });
      if (!existing) return { kind: 'NOT_FOUND' as const };
      const stillPending = await tx.agendaEntry.count({ where: pending });
      if (stillPending === 0) return { kind: 'NOT_OPEN' as const };
      if (!confirm) {
        // Not confirmed: withdrawing it is already true.
        return { kind: 'WRITTEN' as const, attendanceConfirmed: null };
      }
      // Pending but not written: either it is confirmed already, or it is
      // not the appointment reception asked about any more.
      const sameQuestion = await tx.agendaEntry.count({
        where: {
          ...pending,
          AND: [{ startsAt: confirm.startsAt }],
          practitionerId: confirm.practitionerId,
          practitioner: attendsHere,
        },
      });
      if (
        sameQuestion === 1 &&
        existing.attendanceConfirmedAt &&
        existing.attendanceConfirmedBy
      ) {
        return {
          kind: 'WRITTEN' as const,
          attendanceConfirmed: {
            byName: fullName(existing.attendanceConfirmedBy),
            at: existing.attendanceConfirmedAt,
          },
        };
      }
      return { kind: 'NOT_OPEN' as const };
    });
  }
}
