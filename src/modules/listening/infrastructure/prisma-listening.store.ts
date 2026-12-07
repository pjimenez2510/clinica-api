import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  ListeningStore,
  StoredListening,
} from '../application/listening.store';
import type { ListeningState, PauseReason } from '../domain/listening';
import type { ListeningScope } from '../../../shared/listening/transcript';
import { transcriptPurgeCutoffs } from '../domain/transcript-retention';
import {
  RETENTION_PURGE_STATEMENT_MS,
  withStatementBudget,
} from '../../../shared/infrastructure/prisma/statement-budget';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import { recordInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';

/**
 * AS-049, AS-057. The listening in PostgreSQL, and the purge of its words.
 * AS-644: its live lines are gone; the words are the final pass's
 * (`prisma-final-pass.store.ts`).
 *
 * AS-241, AS-242 (B3). One store per scope: everything it reads and writes is
 * of its own scope, so the consultation's readers never see the preparation.
 */
/** AS-424. The consultation note of the attention, signed. */
export const SIGNED_002 = { formCode: '002', signedAt: { not: null } } as const;

export class PrismaListeningStore implements ListeningStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ListeningScope,
  ) {}

  async find(encounterId: string): Promise<StoredListening | null> {
    const row = await this.prisma.listeningSession.findUnique({
      where: { encounterId_scope: { encounterId, scope: this.scope } },
    });
    return row ? stored(row) : null;
  }

  /** AS-651. Lost and left so, of this scope. */
  async abandoned(before: Date): Promise<StoredListening[]> {
    const rows = await this.prisma.listeningSession.findMany({
      where: { scope: this.scope, ...lostBefore(before) },
    });
    return rows.map(stored);
  }

  async stopAbandoned(
    encounterId: string,
    before: Date,
    at: Date,
  ): Promise<StoredListening | null> {
    const found = await this.find(encounterId);
    if (!found) return null;
    const { count } = await this.prisma.listeningSession.updateMany({
      where: { encounterId, scope: this.scope, ...lostBefore(before) },
      data: { state: 'STOPPED', reason: null, updatedAt: at },
    });
    return count === 1 ? found : null;
  }

  async save(listening: StoredListening): Promise<void> {
    const { encounterId, ...rest } = listening;
    await this.prisma.listeningSession.upsert({
      where: { encounterId_scope: { encounterId, scope: this.scope } },
      create: { ...listening, scope: this.scope },
      update: rest,
    });
  }

  async advance(
    encounterId: string,
    offsetMs: number,
    at: Date,
  ): Promise<void> {
    await this.prisma.listeningSession.updateMany({
      where: {
        encounterId,
        scope: this.scope,
        state: 'LISTENING',
        offsetMs: { lt: offsetMs },
      },
      data: { offsetMs, updatedAt: at },
    });
  }

  /**
   * AS-461, AS-588. The cancelled run's words, of this store's scope only —
   * so they go even when ending the final pass failed. Counts them.
   */
  async forget(
    encounterId: string,
    fromMs: number,
    audit: WriteAudit | null = null,
  ): Promise<number> {
    const run = { encounterId, scope: this.scope, startMs: { gte: fromMs } };
    return this.prisma.$transaction(async (tx) => {
      const words = await tx.transcriptWord.deleteMany({ where: run });
      // AS-620 (EN-319). Who deleted them, in the deletion's transaction.
      if (audit) await recordInTransaction(tx, audit, encounterId);
      return words.count;
    });
  }

  /**
   * AS-057 (D-239 §3, D-247 §2 and §8). 45 days after the first signature of
   * the attention's note; and, signed or not, 90 days after the word was
   * kept. A note signed without discharge leaves the attention open and the
   * listening may go on: those later words count from the same first
   * signature (D-247 §8, recommendation awaiting the author).
   *
   * Every scope at once (AS-242): the preparation is purged by the same rule.
   */
  async purge(now: Date): Promise<number> {
    const { retention, maximum } = transcriptPurgeCutoffs(now);
    // AU-062: a whole-table scan, with its own statement budget.
    const words = await withStatementBudget(this.prisma, RETENTION_PURGE_STATEMENT_MS, (tx) => tx.$executeRaw`
      DELETE FROM "transcript_word" AS w
      WHERE w."created_at" <= ${maximum}
         OR (SELECT MIN(n."signed_at") FROM "clinical_note" AS n
              WHERE n."encounter_id" = w."encounter_id") <= ${retention}`); // prettier-ignore
    return words;
  }
}

function stored(row: {
  encounterId: string;
  state: string;
  offsetMs: number;
  reason: string | null;
  device: string;
  startedBy: string;
  startedAt: Date;
  updatedAt: Date;
}): StoredListening {
  return {
    encounterId: row.encounterId,
    state: row.state as ListeningState,
    offsetMs: row.offsetMs,
    reason: row.reason as PauseReason | null,
    device: row.device,
    startedBy: row.startedBy,
    startedAt: row.startedAt,
    updatedAt: row.updatedAt,
  };
}

/** AS-651. Lost —its device, or the process that held it— and left so. */
function lostBefore(before: Date) {
  return {
    updatedAt: { lte: before },
    OR: [{ state: 'LISTENING' }, { state: 'PAUSED', reason: 'device-lost' }],
  };
}
