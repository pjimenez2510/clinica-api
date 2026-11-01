import { Injectable } from '@nestjs/common';
import type { EncounterStatus } from '@prisma/client';

import { acceptsNewContent } from '../../../shared/clinical/coding-context.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  FinalPassProgress,
  FinalPassStep,
  FinalPassStore,
  FinalPassSubject,
  ListeningRef,
} from '../application/final-pass.port';
import type {
  FinalPassMissing,
  FinalPassPhase,
  TimedWord,
} from '../domain/final-pass';
import type { ListeningScope } from '../domain/listening';

/**
 * AS-582 to AS-588 (ADR-014 E4a). The progress of the final pass
 * (`listening_final_pass`) and the words it confirmed (`transcript_word`).
 * What the tables guarantee —a word never rewritten, one per place of the
 * order, a coherent progress, a reason kept once said— is theirs
 * (`20261101220533_listening_final_pass`).
 */
@Injectable()
export class PrismaFinalPassStore implements FinalPassStore {
  constructor(private readonly prisma: PrismaService) {}

  async progress(listening: ListeningRef): Promise<FinalPassProgress | null> {
    const row = await this.prisma.listeningFinalPass.findUnique({
      where: { encounterId_scope: listening },
    });
    if (!row) return null;
    return {
      encounterId: row.encounterId,
      scope: row.scope as ListeningScope,
      phase: row.phase as FinalPassPhase,
      confirmedUntilMs: row.confirmedUntilMs,
      resumeFromMs: row.resumeFromMs,
      heardUntilMs: row.heardUntilMs,
      missing: row.missingReason as FinalPassMissing | null,
    };
  }

  /** AS-582. Audio heard again opens what a closing pass had finished. */
  async heard(
    listening: ListeningRef,
    untilMs: number,
    at: Date,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "listening_final_pass" AS p
        ("encounter_id", "scope", "phase", "confirmed_until_ms", "resume_from_ms", "heard_until_ms", "updated_at")
      VALUES (${listening.encounterId}::uuid, ${listening.scope}, 'OPEN', 0, 0, ${untilMs}, ${at})
      ON CONFLICT ("encounter_id", "scope") DO UPDATE SET
        "phase" = 'OPEN',
        "heard_until_ms" = GREATEST(p."heard_until_ms", EXCLUDED."heard_until_ms"),
        "updated_at" = EXCLUDED."updated_at"`;
  }

  /** AS-583. A listening already confirmed up to there stays DONE. */
  async closing(
    listening: ListeningRef,
    untilMs: number,
    at: Date,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO "listening_final_pass" AS p
        ("encounter_id", "scope", "phase", "confirmed_until_ms", "resume_from_ms", "heard_until_ms", "updated_at")
      VALUES (${listening.encounterId}::uuid, ${listening.scope}, 'CLOSING', 0, 0, ${untilMs}, ${at})
      ON CONFLICT ("encounter_id", "scope") DO UPDATE SET
        "phase" = CASE
          WHEN p."phase" = 'DONE'
           AND p."confirmed_until_ms" >= GREATEST(p."heard_until_ms", EXCLUDED."heard_until_ms")
          THEN 'DONE' ELSE 'CLOSING' END,
        "heard_until_ms" = GREATEST(p."heard_until_ms", EXCLUDED."heard_until_ms"),
        "updated_at" = EXCLUDED."updated_at"`;
  }

  /**
   * AS-584. The progress moves first, only from where it was asked and
   * while something is owed; the row it locks keeps a second answer for the
   * same listening waiting, and then finding it moved. Then the words, after
   * the last ones kept.
   */
  confirm(
    listening: ListeningRef,
    expected: Pick<FinalPassProgress, 'confirmedUntilMs' | 'resumeFromMs'>,
    words: readonly TimedWord[],
    step: FinalPassStep,
    at: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.$executeRaw`
        UPDATE "listening_final_pass" SET
          "confirmed_until_ms" = ${step.confirmedUntilMs},
          "resume_from_ms" = ${step.resumeFromMs},
          "phase" = ${step.phase},
          "missing_reason" = COALESCE("missing_reason", ${step.missing ?? null}),
          "updated_at" = ${at}
        WHERE "encounter_id" = ${listening.encounterId}::uuid
          AND "scope" = ${listening.scope}
          AND "phase" <> 'DONE'
          AND "confirmed_until_ms" = ${expected.confirmedUntilMs}
          AND "resume_from_ms" = ${expected.resumeFromMs}`;
      if (moved === 0) return false;
      if (words.length === 0) return true;
      const last = await tx.transcriptWord.aggregate({
        where: listening,
        _max: { seq: true },
      });
      const first = (last._max.seq ?? -1) + 1;
      await tx.transcriptWord.createMany({
        data: words.map((word, i) => ({
          ...listening,
          seq: first + i,
          startMs: word.startMs,
          endMs: word.endMs,
          text: word.text,
          createdAt: at,
        })),
      });
      return true;
    });
  }

  /**
   * AS-587, AS-588. Confirmed up to what was heard; the reason only if
   * something was still owed, and never over one already said.
   */
  async end(
    listening: ListeningRef,
    ending: {
      missing: FinalPassMissing | null;
      untilMs: number;
      forgetFromMs?: number;
    },
    at: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (ending.forgetFromMs !== undefined) {
        await tx.transcriptWord.deleteMany({
          where: { ...listening, startMs: { gte: ending.forgetFromMs } },
        });
      }
      await tx.$executeRaw`
        UPDATE "listening_final_pass" SET
          "missing_reason" = CASE
            WHEN "missing_reason" IS NULL
             AND ("phase" <> 'DONE'
                  OR "confirmed_until_ms" < GREATEST("heard_until_ms", ${ending.untilMs}))
            THEN ${ending.missing} ELSE "missing_reason" END,
          "phase" = 'DONE',
          "heard_until_ms" = GREATEST("heard_until_ms", ${ending.untilMs}),
          "confirmed_until_ms" = GREATEST("heard_until_ms", ${ending.untilMs}),
          "resume_from_ms" = GREATEST("heard_until_ms", ${ending.untilMs}),
          "updated_at" = ${at}
        WHERE "encounter_id" = ${listening.encounterId}::uuid
          AND "scope" = ${listening.scope}`;
    });
  }

  async lastWords(
    listening: ListeningRef,
    count: number,
  ): Promise<TimedWord[]> {
    const rows = await this.prisma.transcriptWord.findMany({
      where: listening,
      orderBy: { seq: 'desc' },
      take: count,
      select: { text: true, startMs: true, endMs: true },
    });
    return rows.reverse();
  }

  /** AS-585. Owed: CLOSING, or OPEN with its listening already stopped. */
  async owed(): Promise<(ListeningRef & { untilMs: number })[]> {
    const rows = await this.prisma.$queryRaw<
      { encounterId: string; scope: ListeningScope; untilMs: number }[]
    >`
      SELECT p."encounter_id"::text AS "encounterId", p."scope",
             GREATEST(p."heard_until_ms", COALESCE(s."offset_ms", 0)) AS "untilMs"
      FROM "listening_final_pass" AS p
      LEFT JOIN "listening_session" AS s
        ON s."encounter_id" = p."encounter_id" AND s."scope" = p."scope"
      WHERE p."phase" = 'CLOSING' OR (p."phase" = 'OPEN' AND s."state" = 'STOPPED')`;
    return rows;
  }

  async subject(encounterId: string): Promise<FinalPassSubject | null> {
    const row = await this.prisma.encounter.findUnique({
      where: { id: encounterId },
      select: { patientId: true, status: true },
    });
    if (!row) return null;
    return {
      patientId: row.patientId,
      admitsContent: acceptsNewContent(row.status as EncounterStatus),
    };
  }
}
