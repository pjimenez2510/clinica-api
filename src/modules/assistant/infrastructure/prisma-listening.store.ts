import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  HeardSegment,
  LabelOutcome,
  Listener,
  ListeningStore,
  StoredListening,
  TranscriptLine,
} from '../application/listening.store';
import type { SpeakerChange } from '../application/speech-recognizer.port';
import type {
  ListeningScope,
  ListeningState,
  PauseReason,
  Speaker,
  SpeakerSource,
} from '../domain/listening';
import { transcriptPurgeCutoffs } from '../domain/transcript-retention';
import {
  RETENTION_PURGE_STATEMENT_MS,
  withStatementBudget,
} from '../../../shared/infrastructure/prisma/statement-budget';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import { recordInTransaction } from '../../../shared/infrastructure/audit/access-audit-in-transaction';

/**
 * AS-049, AS-052, AS-056, AS-057. The listening and its transcript in
 * PostgreSQL. What the tables guarantee — one segment per start, nothing
 * rewritten, no binary column — is theirs (`20261025001100_listening`).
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
    if (!row) return null;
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

  async listener(userId: string): Promise<Listener | null> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true },
    });
    return row
      ? { userId: row.id, firstName: row.firstName, lastName: row.lastName }
      : null;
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

  /** AS-052. A start already kept is left as it was: never twice. */
  async append(
    encounterId: string,
    segments: readonly HeardSegment[],
    at: Date,
  ): Promise<void> {
    if (segments.length === 0) return;
    await this.prisma.transcriptSegment.createMany({
      data: segments.map((segment) => ({
        encounterId,
        scope: this.scope,
        startMs: segment.startMs,
        endMs: segment.endMs,
        text: segment.text,
        // AS-315. The label and its source; AS-426: a phrase the model heard
        // and could not decide keeps its source with no label.
        speaker: segment.speaker ?? null,
        speakerSource: segment.speaker === undefined ? null : 'MODEL',
        heardBy: segment.heardBy?.userId ?? null,
        createdAt: at,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * AS-316. One statement per change, each only over a line the model
   * labelled and that says otherwise: a line labelled by hand is not touched.
   * AS-426: to and from no label, too.
   */
  async relabel(
    encounterId: string,
    changes: readonly SpeakerChange[],
  ): Promise<SpeakerChange[]> {
    if (changes.length === 0) return [];
    const counts = await this.prisma.$transaction(
      changes.map((change) =>
        this.prisma.transcriptSegment.updateMany({
          where: {
            encounterId,
            scope: this.scope,
            startMs: change.startMs,
            speakerSource: 'MODEL',
            // AS-424. Never once the 002 is signed (the base refuses it too).
            encounter: { notes: { none: SIGNED_002 } },
            ...(change.speaker === null
              ? { speaker: { not: null } }
              : { OR: [{ speaker: null }, { speaker: { not: change.speaker } }] }), // prettier-ignore
          },
          data: { speaker: change.speaker },
        }),
      ),
    );
    return changes.filter((_, i) => (counts[i]?.count ?? 0) > 0);
  }

  /**
   * AS-317, AS-424. The signature is asked in the same statement that
   * changes the label: a 002 signed meanwhile leaves the line as it was.
   */
  async label(
    encounterId: string,
    startMs: number,
    speaker: Speaker,
  ): Promise<LabelOutcome> {
    const line = { encounterId, scope: this.scope, startMs };
    const { count } = await this.prisma.transcriptSegment.updateMany({
      where: {
        ...line,
        encounter: { notes: { none: SIGNED_002 } },
      },
      data: { speaker, speakerSource: 'PROFESSIONAL' },
    });
    if (count > 0) return 'labelled';
    const there = await this.prisma.transcriptSegment.count({ where: line });
    return there > 0 ? 'signed' : 'not-found';
  }

  /**
   * AS-461. The cancelled run's lines, of this store's scope only. AS-588:
   * and its words, here too — so they go even when ending the final pass
   * failed. Counts the lines.
   */
  async forget(
    encounterId: string,
    fromMs: number,
    audit: WriteAudit | null = null,
  ): Promise<number> {
    const run = { encounterId, scope: this.scope, startMs: { gte: fromMs } };
    return this.prisma.$transaction(async (tx) => {
      const lines = await tx.transcriptSegment.deleteMany({ where: run });
      await tx.transcriptWord.deleteMany({ where: run });
      // AS-620 (EN-319). Who deleted them, in the deletion's transaction.
      if (audit) await recordInTransaction(tx, audit, encounterId);
      return lines.count;
    });
  }

  async transcript(encounterId: string): Promise<TranscriptLine[]> {
    const rows = await this.prisma.transcriptSegment.findMany({
      where: { encounterId, scope: this.scope },
      orderBy: { startMs: 'asc' },
      select: {
        startMs: true,
        endMs: true,
        text: true,
        speaker: true,
        speakerSource: true,
        listener: { select: { firstName: true, lastName: true } },
      },
    });
    return rows.map(({ listener, ...row }) => ({
      ...row,
      speaker: row.speaker as Speaker | null,
      speakerSource: row.speakerSource as SpeakerSource | null,
      heardBy: listener,
    }));
  }

  /**
   * AS-057 (D-239 §3, D-247 §2 and §8). 45 days after the first signature of
   * the attention's note; and, signed or not, 90 days after the segment was
   * kept. A note signed without discharge leaves the attention open and the
   * listening may go on: those later segments count from the same first
   * signature (D-247 §8, recommendation awaiting the author).
   *
   * Every scope at once (AS-242): the preparation is purged by the same rule.
   * AS-588: the words of the final pass go by the same rule as the lines.
   */
  async purge(now: Date): Promise<number> {
    const { retention, maximum } = transcriptPurgeCutoffs(now);
    // AU-062: a whole-table scan, with its own statement budget.
    const segments = await withStatementBudget(this.prisma, RETENTION_PURGE_STATEMENT_MS, (tx) => tx.$executeRaw`
      DELETE FROM "transcript_segment" AS s
      WHERE s."created_at" <= ${maximum}
         OR (SELECT MIN(n."signed_at") FROM "clinical_note" AS n
              WHERE n."encounter_id" = s."encounter_id") <= ${retention}`); // prettier-ignore
    const words = await withStatementBudget(this.prisma, RETENTION_PURGE_STATEMENT_MS, (tx) => tx.$executeRaw`
      DELETE FROM "transcript_word" AS w
      WHERE w."created_at" <= ${maximum}
         OR (SELECT MIN(n."signed_at") FROM "clinical_note" AS n
              WHERE n."encounter_id" = w."encounter_id") <= ${retention}`); // prettier-ignore
    return segments + words;
  }
}
