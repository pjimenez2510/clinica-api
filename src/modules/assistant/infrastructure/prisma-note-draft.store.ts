import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { TransactionScope } from '../../../shared/contracts/transaction-scope';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  NoteDraftStore,
  StoredNoteDraft,
} from '../application/note-draft.store';
import type { NoteDraftStatus } from '../domain/note-draft';
import type { UnheardStretch } from '../../../shared/listening/transcript';
import type { SettledSource } from '../../../shared/listening/transcript';

const IN_FLIGHT: NoteDraftStatus[] = ['QUEUED', 'RUNNING'];

/**
 * AS-086, AS-093 over PostgreSQL. One draft per transcript version (AS-649)
 * and one in flight per attention are the table's (`note_draft_once_per_version`,
 * `note_draft_one_in_flight`); this adapter turns their refusal into «read
 * again», and moves a draft from state to state only from the one before.
 */
@Injectable()
export class PrismaNoteDraftStore implements NoteDraftStore {
  constructor(private readonly prisma: PrismaService) {}

  async ofVersion(encounterId: string, transcriptVersion: string) {
    const row = await this.prisma.noteDraft.findUnique({
      where: {
        encounterId_transcriptVersion: { encounterId, transcriptVersion },
      },
    });
    return row ? toStored(row) : null;
  }

  async latest(encounterId: string) {
    const row = await this.prisma.noteDraft.findFirst({
      where: { encounterId },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    });
    return row ? toStored(row) : null;
  }

  async latestDone(encounterId: string) {
    const row = await this.prisma.noteDraft.findFirst({
      where: { encounterId, status: 'DONE' },
      // AS-649. Two versions may end at the same instant: the newest asked.
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
    });
    return row ? toStored(row) : null;
  }

  async doneRunIds(encounterId: string) {
    const rows = await this.prisma.noteDraft.findMany({
      where: { encounterId, status: 'DONE' },
      select: { aiRunId: true },
    });
    // `note_draft_timeline_coherent`: a done draft always has its run.
    return rows.flatMap(({ aiRunId }) => (aiRunId === null ? [] : [aiRunId]));
  }

  async inFlight(encounterId: string) {
    const row = await this.prisma.noteDraft.findFirst({
      where: { encounterId, status: { in: IN_FLIGHT } },
    });
    return row ? toStored(row) : null;
  }

  async queue(input: {
    encounterId: string;
    upToMs: number;
    transcriptVersion: string;
    source: SettledSource;
    requestedBy: string;
    at: Date;
  }) {
    try {
      const row = await this.prisma.noteDraft.create({
        data: {
          encounterId: input.encounterId,
          upToMs: input.upToMs,
          transcriptVersion: input.transcriptVersion,
          source: input.source,
          requestedBy: input.requestedBy,
          status: 'QUEUED',
          requestedAt: input.at,
        },
      });
      return toStored(row);
    } catch (error) {
      if (refusedAsTaken(error)) return null;
      throw error;
    }
  }

  async requeue(
    id: string,
    requestedBy: string,
    at: Date,
    maxAttempts: number,
  ) {
    try {
      const { count } = await this.prisma.noteDraft.updateMany({
        where: { id, status: 'FAILED', attempts: { lt: maxAttempts } },
        data: {
          status: 'QUEUED',
          attempts: { increment: 1 },
          failureCode: null,
          requestedBy,
          requestedAt: at,
          startedAt: null,
          finishedAt: null,
        },
      });
      if (count === 0) return null;
    } catch (error) {
      if (refusedAsTaken(error)) return null;
      throw error;
    }
    return toStored(await this.prisma.noteDraft.findUniqueOrThrow({ where: { id } })); // prettier-ignore
  }

  async start(id: string, attempt: number, at: Date) {
    const { count } = await this.prisma.noteDraft.updateMany({
      where: { id, attempts: attempt, status: 'QUEUED' },
      data: { status: 'RUNNING', startedAt: at },
    });
    return count === 1;
  }

  async succeed(
    id: string,
    attempt: number,
    aiRunId: string,
    at: Date,
    unheard: readonly UnheardStretch[],
    within?: (scope: TransactionScope) => Promise<void>,
  ) {
    // AS-685. What the attempt keeps and its end, all or none: a
    // cancellation committed before the end leaves the row out of `RUNNING`,
    // and one that comes after waits for this row and finds it done.
    return this.prisma
      .$transaction(async (tx) => {
        await within?.(tx as unknown as TransactionScope);
        const { count } = await tx.noteDraft.updateMany({
          where: { id, attempts: attempt, status: 'RUNNING' },
          // AS-662. What it read without hearing, kept with it.
          data: { status: 'DONE', aiRunId, finishedAt: at, unheardMs: unheard.flatMap((u) => [u.startMs, u.endMs]) }, // prettier-ignore
        });
        if (count !== 1) throw new NotRunningAnyMore();
        return true;
      })
      .catch((error: unknown) => {
        if (error instanceof NotRunningAnyMore) return false;
        throw error;
      });
  }

  async fail(id: string, attempt: number, code: string, at: Date) {
    await this.prisma.noteDraft.updateMany({
      where: { id, attempts: attempt, status: { in: IN_FLIGHT } },
      data: { status: 'FAILED', failureCode: code, finishedAt: at },
    });
  }

  async cancelInFlight(encounterId: string, code: string, at: Date) {
    // One statement: a draft that starts or finishes meanwhile is either
    // cancelled here or already out of flight, never half of each.
    return this.prisma.$queryRaw<{ id: string; attempts: number }[]>`
      UPDATE "note_draft"
         SET "status" = 'FAILED', "failure_code" = ${code}, "finished_at" = ${at}
       WHERE "encounter_id" = ${encounterId}::uuid
         AND "status" IN ('QUEUED', 'RUNNING')
      RETURNING "id", "attempts"`;
  }

  async failInFlight(code: string, at: Date) {
    const { count } = await this.prisma.noteDraft.updateMany({
      where: { status: { in: IN_FLIGHT } },
      data: { status: 'FAILED', failureCode: code, finishedAt: at },
    });
    return count;
  }
}

/** AS-685. Undoes what `within` wrote: the attempt was failed meanwhile. */
class NotRunningAnyMore extends Error {}

/** The two unique guarantees of the table: another draft got there first. */
function refusedAsTaken(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function toStored(row: Prisma.NoteDraftGetPayload<object>): StoredNoteDraft {
  return {
    id: row.id,
    encounterId: row.encounterId,
    upToMs: row.upToMs,
    transcriptVersion: row.transcriptVersion,
    // `note_draft_source_known` admits only these.
    source: row.source as SettledSource | null,
    // `note_draft_status_known` admits only these.
    status: row.status as NoteDraftStatus,
    failureCode: row.failureCode,
    attempts: row.attempts,
    requestedBy: row.requestedBy,
    aiRunId: row.aiRunId,
    unheard: pairsOf(row.unheardMs),
    requestedAt: row.requestedAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/** AS-662. `[start, end, start, end…]` as stretches; `note_draft_unheard_in_pairs` keeps them even. */
function pairsOf(ms: readonly number[]): UnheardStretch[] {
  const stretches: UnheardStretch[] = [];
  for (let at = 0; at + 1 < ms.length; at += 2) {
    stretches.push({ startMs: ms[at]!, endMs: ms[at + 1]! });
  }
  return stretches;
}
