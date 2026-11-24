import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { TransactionScope } from '../../../shared/contracts/transaction-scope';
import { DEFAULT_LATE_ARRIVAL_GRACE_MINUTES } from '../../../shared/domain/late-arrival-rule';

import { AgendaEntryNotFoundError } from '../domain/agenda.errors';
import type {
  AttentionStepCommand,
  AttentionStepRead,
  AttentionStepRepository,
  AttentionStepWrite,
} from '../domain/attention-step.repository';

/**
 * AG-215 over PostgreSQL, in the transaction the attention opened.
 *
 * THE ROW IS LOCKED BEFORE IT IS READ. The attention's adapters lock the
 * attention first and then come here (their comment on the lock order), so
 * this is the second lock of that order and adds no new one.
 *
 * Each step is an `UPDATE` conditioned on the status it leaves, with its
 * history row (AG-004) — the statements `encounter` used to write itself.
 * The database re-judges every step (`trg_agenda_entry_status_transition`).
 */
@Injectable()
export class PrismaAttentionStepRepository implements AttentionStepRepository {
  async apply(
    scope: TransactionScope,
    command: AttentionStepCommand,
    decide: (read: AttentionStepRead) => AttentionStepWrite,
  ): Promise<void> {
    // The scope IS the attention's transaction client: opaque in between.
    const tx = scope as unknown as Prisma.TransactionClient;

    await tx.$queryRaw`
      SELECT 1 FROM "agenda_entry" WHERE "id" = ${command.agendaEntryId}::uuid FOR UPDATE
    `;
    const row = await tx.agendaEntry.findUnique({
      where: { id: command.agendaEntryId },
      select: {
        status: true,
        subjectStatus: true,
        startsAt: true,
        checkedInAt: true,
        emergencyFlaggedAt: true,
        bookingChannel: true,
        lateAdmissionById: true,
        site: {
          select: { parameters: { select: { lateArrivalGraceMinutes: true } } },
        },
      },
    });
    if (!row) throw new AgendaEntryNotFoundError();

    const { plan, lateAdmission } = decide({
      status: row.status,
      subjectStatus: row.subjectStatus,
      startsAt: row.startsAt,
      checkedInAt: row.checkedInAt,
      emergencyFlagged: row.emergencyFlaggedAt !== null,
      walkIn: row.bookingChannel === 'WALK_IN',
      alreadyAdmittedLate: row.lateAdmissionById !== null,
      // Every site has its row (CF-062); the column's default otherwise.
      lateArrivalGraceMinutes:
        row.site.parameters?.lateArrivalGraceMinutes ??
        DEFAULT_LATE_ARRIVAL_GRACE_MINUTES,
    });

    for (const step of plan.steps) {
      const releasing = step.effects.releasedAt instanceof Date;
      const moved = await tx.agendaEntry.updateMany({
        where: {
          id: command.agendaEntryId,
          status: step.from,
          // A release never overwrites an earlier one.
          ...(releasing ? { releasedAt: null } : {}),
        },
        data: { status: step.to, ...step.effects },
      });
      // The row is locked: a step that matched nothing was planned on a
      // state that does not hold, and the rest of the chain would be told
      // from the wrong place. The attention keeps what it wrote — as before.
      if (moved.count === 0) return;

      await tx.agendaStatusHistory.create({
        data: {
          agendaEntryId: command.agendaEntryId,
          fromStatus: step.from,
          toStatus: step.to,
          changedById: command.changedById,
          changedAt: command.at,
          note: step.historyNote,
        },
      });
    }

    if (plan.subjectOnly !== undefined) {
      await tx.agendaEntry.update({
        where: { id: command.agendaEntryId },
        data: plan.subjectOnly,
      });
    }

    if (lateAdmission !== undefined) {
      await tx.agendaEntry.updateMany({
        where: { id: command.agendaEntryId, lateAdmissionById: null },
        data: {
          lateAdmissionById: lateAdmission.byId,
          lateAdmissionAt: lateAdmission.at,
        },
      });
    }
  }
}
