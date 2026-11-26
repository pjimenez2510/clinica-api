import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { AttendanceConfirmationWriterPort } from '../application/unattended-appointments.types';

/** AG-221: what still has somebody to attend it. */
const PENDING_STATUSES = ['BOOKED', 'CONFIRMED'] as const;

/**
 * AG-221 (D-379 §1). «Confirmed that they attend it», on the appointment and
 * in the trail, in one transaction.
 *
 * PENDING IS CHECKED IN THE WRITE, like the board note (AG-184): a
 * confirmation racing a cancellation loses instead of landing on a closed row.
 */
@Injectable()
export class PrismaAttendanceConfirmationWriter implements AttendanceConfirmationWriterPort {
  constructor(private readonly prisma: PrismaService) {}

  async write(
    input: Parameters<AttendanceConfirmationWriterPort['write']>[0],
  ): ReturnType<AttendanceConfirmationWriterPort['write']> {
    return this.prisma.$transaction(async (tx) => {
      const confirming = input.confirmedById !== null;
      const updated = await tx.agendaEntry.updateMany({
        where: {
          id: input.entryId,
          siteId: input.siteId,
          kind: 'APPOINTMENT',
          releasedAt: null,
          status: { in: [...PENDING_STATUSES] },
          startsAt: { gte: input.todayStartsAt },
        },
        data: {
          attendanceConfirmedById: input.confirmedById,
          attendanceConfirmedAt: confirming ? input.at : null,
        },
      });
      if (updated.count === 1) {
        // Who confirmed or took it back, and when. Same transaction: a
        // confirmation that cannot be traced is not written.
        await tx.accessAudit.create({
          data: {
            occurredAt: input.at,
            userId: input.actorId,
            resourceType: 'agenda_entry_attendance_confirmation',
            resourceId: input.entryId,
            action: confirming ? 'UPDATE' : 'DELETE',
            ip: input.ip,
            userAgent: input.userAgent?.slice(0, 512),
          },
        });
        if (!confirming) {
          return { kind: 'WRITTEN' as const, attendanceConfirmed: null };
        }
        const confirmer = await tx.user.findUniqueOrThrow({
          where: { id: input.actorId },
          select: { firstName: true, lastName: true },
        });
        return {
          kind: 'WRITTEN' as const,
          attendanceConfirmed: {
            byName: `${confirmer.firstName} ${confirmer.lastName}`.trim(),
            at: input.at,
          },
        };
      }

      const existing = await tx.agendaEntry.findFirst({
        where: { id: input.entryId, siteId: input.siteId },
        select: { id: true },
      });
      return existing
        ? { kind: 'NOT_OPEN' as const }
        : { kind: 'NOT_FOUND' as const };
    });
  }
}
