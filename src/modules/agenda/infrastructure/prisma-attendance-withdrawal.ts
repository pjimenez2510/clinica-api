import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { siteWhere } from '../../../shared/authorisation/site-scope';
import type {
  AttendanceWithdrawal,
  AttendanceWithdrawalInput,
} from '../../../shared/contracts/attendance-withdrawal.port';
import { recordManyInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { PENDING_STATUSES } from './prisma-attendance-confirmation.writer';

/**
 * ST-061 (D-382 §2). «No atenderá sus citas», the agenda's half: the marks of
 * AG-221 on a practitioner's pending appointments, cleared as «Deshacer»
 * clears one (AG-221), here all at once.
 *
 * ONE STATEMENT DECIDES WHAT IS CLEARED: `updateManyAndReturn` gives exactly
 * the rows whose mark this call removed, so the trail never says it cleared
 * one that a concurrent «Deshacer» or the trigger on «Toma citas» already
 * had. Only the two columns of the mark, which `trg_agenda_entry_record_version`
 * does not watch.
 */
@Injectable()
export class PrismaAttendanceWithdrawal implements AttendanceWithdrawal {
  constructor(private readonly prisma: PrismaService) {}

  async confirmedBySite(
    practitionerId: string,
    todayStartsAt: Date,
  ): Promise<readonly { siteId: string; count: number }[]> {
    const rows = await this.prisma.agendaEntry.groupBy({
      by: ['siteId'],
      where: confirmedPending(practitionerId, todayStartsAt),
      _count: { _all: true },
    });
    return rows.map((row) => ({ siteId: row.siteId, count: row._count._all }));
  }

  async withdraw(
    input: AttendanceWithdrawalInput,
  ): Promise<readonly { siteId: string; count: number }[]> {
    if (input.siteIds.length === 0) return [];
    return this.prisma.$transaction(async (tx) => {
      const cleared = await tx.agendaEntry.updateManyAndReturn({
        where: {
          ...confirmedPending(input.practitionerId, input.todayStartsAt),
          // AU-069: the sites the caller was judged at, through the one filter.
          ...siteWhere(input.siteIds),
        },
        data: { attendanceConfirmedById: null, attendanceConfirmedAt: null },
        select: { id: true, siteId: true },
      });
      // Who said it, per appointment: the same row «Deshacer» leaves.
      await recordManyInTransaction(
        tx,
        cleared.map((row) => ({ ...input.audit, resourceId: row.id })),
      );
      const counts = new Map<string, number>();
      for (const row of cleared) {
        counts.set(row.siteId, (counts.get(row.siteId) ?? 0) + 1);
      }
      return [...counts].map(([siteId, count]) => ({ siteId, count }));
    });
  }
}

/** AU-068's pending appointments (AG-221's own) that carry the mark. */
function confirmedPending(
  practitionerId: string,
  todayStartsAt: Date,
): Prisma.AgendaEntryWhereInput {
  return {
    practitionerId,
    kind: 'APPOINTMENT',
    releasedAt: null,
    status: { in: [...PENDING_STATUSES] },
    startsAt: { gte: todayStartsAt },
    attendanceConfirmedAt: { not: null },
  };
}
