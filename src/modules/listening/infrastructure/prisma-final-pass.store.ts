import { Injectable } from '@nestjs/common';
import { Prisma, type ListeningFinalPass } from '@prisma/client';

import { acceptsNewContent } from '../../../shared/clinical/coding-context.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  FinalPassProgress,
  FinalPassStep,
  FinalPassStore,
  FinalPassSubject,
  StoredWord,
  WholePassStore,
} from '../application/final-pass.port';
import type { ListeningRef } from '../../../shared/listening/listening.port';
import type { FinalPassMissing, FinalPassPhase } from '../domain/final-pass';
import type {
  TimedWord,
  VoicedWord,
  WordVoice,
} from '../../../shared/listening/transcript';
import type {
  ListeningScope,
  Speaker,
  SpeakerSource,
} from '../../../shared/listening/transcript';

import type { WholeReason, WholeState } from '../domain/whole-pass';

import { turnsOf, voiceByHand } from '../../../shared/listening/conversation';
import { unheardAtEnd } from '../domain/final-pass';

import { SIGNED_002 } from './prisma-listening.store';

/** AS-587. `[from, to, from, to…]` as stretches. */
function pairsOf(flat: readonly number[]): { fromMs: number; toMs: number }[] {
  const pairs: { fromMs: number; toMs: number }[] = [];
  for (let at = 0; at + 1 < flat.length; at += 2) {
    pairs.push({ fromMs: flat[at]!, toMs: flat[at + 1]! });
  }
  return pairs;
}

/**
 * AS-594. The progress of the listening, locked —the row `confirm` locks
 * first—: a correction by hand and a confirmation never interleave. Its
 * voice cuts; null when there is no progress.
 */
async function lockProgress(
  tx: Prisma.TransactionClient,
  listening: ListeningRef,
): Promise<number[] | null> {
  const [row] = await tx.$queryRaw<{ voiceCuts: number[] }[]>`
    SELECT "voice_cuts" AS "voiceCuts" FROM "listening_final_pass"
    WHERE "encounter_id" = ${listening.encounterId}::uuid
      AND "scope" = ${listening.scope}
    FOR UPDATE`;
  return row?.voiceCuts ?? null;
}

/**
 * AS-582 to AS-588 (ADR-014 E4a). The progress of the final pass
 * (`listening_final_pass`) and the words it confirmed (`transcript_word`).
 * What the tables guarantee —a word never rewritten, one per place of the
 * order, a coherent progress, a reason kept once said— is theirs
 * (`20261101220533_listening_final_pass`).
 */
@Injectable()
export class PrismaFinalPassStore implements FinalPassStore, WholePassStore {
  constructor(private readonly prisma: PrismaService) {}

  async progress(listening: ListeningRef): Promise<FinalPassProgress | null> {
    const row = await this.prisma.listeningFinalPass.findUnique({
      where: { encounterId_scope: listening },
    });
    return row ? progressOf(row) : null;
  }

  /** AS-678. Only while the run is DONE and still ends there. */
  async proposed(listening: ListeningRef, untilMs: number): Promise<void> {
    await this.prisma.listeningFinalPass.updateMany({
      where: { ...listening, phase: 'DONE', heardUntilMs: untilMs },
      data: { proposedUntilMs: untilMs },
    });
  }

  /** AS-678. DONE, and its run's proposal not marked: the service sees which settled. */
  async proposalsOwed(): Promise<FinalPassProgress[]> {
    const rows = await this.prisma.$queryRaw<
      { encounterId: string; scope: string }[]
    >`
      SELECT "encounter_id"::text AS "encounterId", "scope"
      FROM "listening_final_pass"
      WHERE "phase" = 'DONE'
        AND "proposed_until_ms" IS DISTINCT FROM "heard_until_ms"
      ORDER BY "updated_at"`;
    const owed: FinalPassProgress[] = [];
    for (const { encounterId, scope } of rows) {
      const progress = await this.progress({ encounterId, scope: scope as ListeningScope }); // prettier-ignore
      if (progress) owed.push(progress);
    }
    return owed;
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
        -- AS-592, AS-671. A run after a completed pass is named by its own
        -- whole pass: its voices are not the earlier run's, which stay.
        "voice_cuts" = CASE
          WHEN p."phase" = 'DONE' AND p."heard_until_ms" > 0
           AND NOT (p."heard_until_ms" = ANY(p."voice_cuts"))
          THEN array_append(p."voice_cuts", p."heard_until_ms") ELSE p."voice_cuts" END,
        -- AS-634. The run begins where the completed one ended.
        "run_from_ms" = CASE WHEN p."phase" = 'DONE' THEN p."heard_until_ms" ELSE p."run_from_ms" END,
        -- AS-646 (clinical review I1). A new run starts with nothing missing
        -- of its own —what the listening missed stays said (AS-587)—, and
        -- the earlier run's finished whole pass is not this one's: kept, a
        -- run revoked once would never settle again, and one stale READY
        -- would settle the next run before its own pass. A whole pass still
        -- PREPARING is left to fail as resumed (AS-637).
        "run_missing_reason" = CASE WHEN p."phase" = 'DONE' THEN NULL ELSE p."run_missing_reason" END,
        "whole_state" = CASE WHEN p."phase" = 'DONE' AND p."whole_state" <> 'PREPARING' THEN NULL ELSE p."whole_state" END,
        "whole_reason" = CASE WHEN p."phase" = 'DONE' AND p."whole_state" <> 'PREPARING' THEN NULL ELSE p."whole_reason" END,
        "whole_from_ms" = CASE WHEN p."phase" = 'DONE' AND p."whole_state" <> 'PREPARING' THEN NULL ELSE p."whole_from_ms" END,
        "whole_until_ms" = CASE WHEN p."phase" = 'DONE' AND p."whole_state" <> 'PREPARING' THEN NULL ELSE p."whole_until_ms" END,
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
   * AS-584, AS-671. The progress moves first, only from where it was asked
   * and while something is owed; the row it locks keeps a second answer for
   * the same listening waiting, and then finding it moved. Then the words,
   * after the last ones kept, without a voice: the whole pass names them.
   * DONE only after them: a run done takes no word
   * (`transcript_word_added_while_owed`).
   */
  confirm(
    listening: ListeningRef,
    expected: Pick<FinalPassProgress, 'confirmedUntilMs' | 'resumeFromMs'>,
    words: readonly TimedWord[],
    step: FinalPassStep,
    at: Date,
    whole = false,
  ): Promise<boolean> {
    const done = step.phase === 'DONE';
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.$executeRaw`
        UPDATE "listening_final_pass" SET
          "confirmed_until_ms" = ${step.confirmedUntilMs},
          "resume_from_ms" = ${step.resumeFromMs},
          "phase" = CASE WHEN ${done} THEN "phase" ELSE ${step.phase} END,
          "missing_reason" = COALESCE("missing_reason", ${step.missing ?? null}),
          "run_missing_reason" = COALESCE("run_missing_reason", ${step.missing ?? null}),
          "unheard_ms" = CASE WHEN ${step.unheard?.fromMs ?? null}::int IS NULL THEN "unheard_ms"
            ELSE "unheard_ms" || ARRAY[${step.unheard?.fromMs ?? null}::int, ${step.unheard?.toMs ?? null}::int] END,
          "updated_at" = ${at}
        WHERE "encounter_id" = ${listening.encounterId}::uuid
          AND "scope" = ${listening.scope}
          AND "phase" <> 'DONE'
          AND "confirmed_until_ms" = ${expected.confirmedUntilMs}
          AND "resume_from_ms" = ${expected.resumeFromMs}`;
      if (moved === 0) return false;
      if (words.length > 0) {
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
            speaker: null,
            speakerSource: null,
            createdAt: at,
          })),
        });
      }
      if (done) {
        // AS-634. A run completed without a reason waits for its whole pass;
        // one with a reason is not asked, and says nothing of an earlier run.
        await tx.$executeRaw`
          UPDATE "listening_final_pass" SET "phase" = 'DONE',
            "whole_state" = CASE WHEN NOT ${whole} THEN "whole_state"
              WHEN "run_missing_reason" IS NULL THEN 'PREPARING' END,
            "whole_reason" = CASE WHEN NOT ${whole} THEN "whole_reason" END,
            "whole_from_ms" = CASE WHEN NOT ${whole} THEN "whole_from_ms"
              WHEN "run_missing_reason" IS NULL THEN "run_from_ms" END,
            "whole_until_ms" = CASE WHEN NOT ${whole} THEN "whole_until_ms"
              WHEN "run_missing_reason" IS NULL THEN "confirmed_until_ms" END
          WHERE "encounter_id" = ${listening.encounterId}::uuid
            AND "scope" = ${listening.scope}`;
      }
      return true;
    });
  }

  async starter(listening: ListeningRef): Promise<string | null> {
    const row = await this.prisma.listeningSession.findUnique({
      where: { encounterId_scope: listening },
      select: { startedBy: true },
    });
    return row?.startedBy ?? null;
  }

  snapshot(
    listening: ListeningRef,
  ): Promise<{ progress: FinalPassProgress | null; words: StoredWord[] }> {
    return this.prisma.$transaction(
      async (tx) => {
        const scoped = new PrismaFinalPassStore(tx as unknown as PrismaService);
        const progress = await scoped.progress(listening);
        const words = await scoped.words(listening);
        return { progress, words };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async words(listening: ListeningRef): Promise<StoredWord[]> {
    const rows = await this.prisma.transcriptWord.findMany({
      where: listening,
      orderBy: { seq: 'asc' },
      select: {
        seq: true,
        text: true,
        startMs: true,
        endMs: true,
        speaker: true,
        speakerSource: true,
      },
    });
    return rows.map((row) => ({
      seq: row.seq,
      text: row.text,
      startMs: row.startMs,
      endMs: row.endMs,
      voice: row.speaker as WordVoice | null,
      source: row.speakerSource as SpeakerSource | null,
    }));
  }

  labelTurn(
    listening: ListeningRef,
    startMs: number,
    speaker: Speaker,
  ): Promise<'labelled' | 'signed' | 'moved' | 'not-a-turn'> {
    return this.prisma.$transaction(async (tx) => {
      const cuts = await lockProgress(tx, listening);
      if (cuts === null) return 'not-a-turn';
      const scoped = new PrismaFinalPassStore(tx as unknown as PrismaService);
      const words = await scoped.words(listening);
      const turns = turnsOf(words, cuts);
      const turn = turns.find((t) => t.startMs === startMs);
      // AS-683. Inside one now: another correction merged it into it.
      if (!turn && turns.some((t) => t.startMs < startMs && startMs < t.endMs)) return 'moved'; // prettier-ignore
      if (!turn) return 'not-a-turn';
      // D-342 (recomendación, provisional): the «no-se» words are corrected
      // on their own, not with the turn they were put in. A turn of nothing
      // but «no-se» words (AS-592, D-351 §1) is that «on their own».
      const unsure = new Set(words.filter((w) => w.voice === 'unsure').map((w) => w.seq)); // prettier-ignore
      const voiced = turn.seqs.filter((seq) => !unsure.has(seq));
      const seqs = voiced.length > 0 ? voiced : turn.seqs;
      const { count } = await tx.transcriptWord.updateMany({
        where: {
          ...listening,
          seq: { in: seqs },
          encounter: { notes: { none: SIGNED_002 } },
        },
        data: { speaker: voiceByHand(turn.voice, speaker), speakerSource: 'PROFESSIONAL' }, // prettier-ignore
      });
      return count > 0 ? 'labelled' : 'signed';
    });
  }

  /**
   * AS-587, AS-588. Confirmed up to what was heard; the reason only if
   * something was still owed —for a discarded run, only if it was owed
   * before the run began—, and never over one already said. The progress
   * first: its row lock makes an answer in course either land before, and
   * have its words forgotten, or find it DONE and keep nothing.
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
    const forgetFromMs = ending.forgetFromMs ?? null;
    await this.prisma.$transaction(async (tx) => {
      // AS-677. Read under the row's lock, so the tail is the one written.
      const [row] = await tx.$queryRaw<
        {
          unheardMs: number[];
          confirmedUntilMs: number;
          heardUntilMs: number;
        }[]
      >`
        SELECT "unheard_ms" AS "unheardMs", "confirmed_until_ms" AS "confirmedUntilMs",
               "heard_until_ms" AS "heardUntilMs"
        FROM "listening_final_pass"
        WHERE "encounter_id" = ${listening.encounterId}::uuid
          AND "scope" = ${listening.scope}
        FOR UPDATE`;
      if (!row) return;
      const unheardMs = unheardAtEnd(
        pairsOf(row.unheardMs),
        row.confirmedUntilMs,
        Math.max(row.heardUntilMs, ending.untilMs),
        ending.forgetFromMs,
      ).flatMap(({ fromMs, toMs }) => [fromMs, toMs]);
      await tx.$executeRaw`
        UPDATE "listening_final_pass" SET
          "missing_reason" = CASE
            WHEN "missing_reason" IS NULL
             AND ("phase" <> 'DONE'
                  OR "confirmed_until_ms" < GREATEST("heard_until_ms", ${ending.untilMs}))
             AND (${forgetFromMs}::int IS NULL OR "confirmed_until_ms" < ${forgetFromMs}::int)
            THEN ${ending.missing} ELSE "missing_reason" END,
          "run_missing_reason" = CASE
            WHEN "run_missing_reason" IS NULL
             AND ("phase" <> 'DONE'
                  OR "confirmed_until_ms" < GREATEST("heard_until_ms", ${ending.untilMs}))
             AND (${forgetFromMs}::int IS NULL OR "confirmed_until_ms" < ${forgetFromMs}::int)
            THEN ${ending.missing} ELSE "run_missing_reason" END,
          "unheard_ms" = ${unheardMs}::int[],
          "phase" = 'DONE',
          -- AS-678. Ended without its closing pass: nothing is proposed from it.
          "proposed_until_ms" = GREATEST("heard_until_ms", ${ending.untilMs}),
          "heard_until_ms" = GREATEST("heard_until_ms", ${ending.untilMs}),
          "confirmed_until_ms" = GREATEST("heard_until_ms", ${ending.untilMs}),
          "resume_from_ms" = GREATEST("heard_until_ms", ${ending.untilMs}),
          "updated_at" = ${at}
        WHERE "encounter_id" = ${listening.encounterId}::uuid
          AND "scope" = ${listening.scope}`;
      if (forgetFromMs !== null) {
        await tx.transcriptWord.deleteMany({
          where: { ...listening, startMs: { gte: forgetFromMs } },
        });
      }
    });
  }

  /**
   * AS-585. Owed: CLOSING, or OPEN with its listening already stopped. And
   * AS-583: DONE with audio not marked for erasure up to what is confirmed.
   */
  async owed(): Promise<(ListeningRef & { untilMs: number; done: boolean })[]> {
    return this.prisma.$queryRaw<
      { encounterId: string; scope: ListeningScope; untilMs: number; done: boolean }[] // prettier-ignore
    >`
      SELECT p."encounter_id"::text AS "encounterId", p."scope",
             p."phase" = 'DONE' AS "done",
             CASE WHEN p."phase" = 'DONE' THEN p."confirmed_until_ms"
                  ELSE GREATEST(p."heard_until_ms", COALESCE(s."offset_ms", 0)) END AS "untilMs"
      FROM "listening_final_pass" AS p
      LEFT JOIN "listening_session" AS s
        ON s."encounter_id" = p."encounter_id" AND s."scope" = p."scope"
      WHERE p."phase" = 'CLOSING'
         OR (p."phase" = 'OPEN' AND s."state" = 'STOPPED')
         -- AS-637. A run waiting for its whole pass keeps its audio for it.
         OR (p."phase" = 'DONE' AND p."whole_state" IS DISTINCT FROM 'PREPARING' AND EXISTS (
              SELECT 1 FROM "listening_audio_chunk" AS c
              WHERE c."encounter_id" = p."encounter_id" AND c."scope" = p."scope"
                AND c."end_ms" <= p."confirmed_until_ms"
                AND c."erase_reason" IS NULL))`;
  }

  /**
   * AS-635. The run replaced in one transaction, under the progress's lock
   * (no correction by hand interleaves, AS-594), only while it is still the
   * one asked for and its attention takes content and its 002 is unsigned.
   * The attention is locked first, as its other writers do: a signature or a
   * closing in course (AS-639) is waited for, never slipped past.
   */
  replaceRun(
    listening: ListeningRef,
    run: { fromMs: number; untilMs: number },
    words: readonly VoicedWord[],
    at: Date,
  ): Promise<'replaced' | 'moved'> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT 1 FROM "encounter" WHERE "id" = ${listening.encounterId}::uuid
        FOR SHARE`;
      const [row] = await tx.$queryRaw<{ still: boolean }[]>`
        SELECT (p."phase" = 'DONE' AND p."whole_state" = 'PREPARING'
                AND p."whole_from_ms" = ${run.fromMs}
                AND p."whole_until_ms" = ${run.untilMs}
                AND p."heard_until_ms" = ${run.untilMs}) AS "still"
        FROM "listening_final_pass" AS p
        WHERE p."encounter_id" = ${listening.encounterId}::uuid
          AND p."scope" = ${listening.scope}
        FOR UPDATE`;
      if (!row?.still) return 'moved';
      const encounter = await tx.encounter.findUnique({
        where: { id: listening.encounterId },
        select: { status: true, notes: { where: SIGNED_002, select: { id: true } } }, // prettier-ignore
      });
      if (!encounter || !acceptsNewContent(encounter.status) || encounter.notes.length > 0) return 'moved'; // prettier-ignore
      // AS-672. Only the voices change: the run's words are still the ones
      // that were named, or nothing is replaced.
      const kept = await tx.transcriptWord.findMany({
        where: { ...listening, startMs: { gte: run.fromMs } },
        orderBy: { seq: 'asc' },
        select: { text: true, startMs: true, endMs: true },
      });
      const same =
        kept.length === words.length &&
        kept.every((w, i) => w.text === words[i]!.text && w.startMs === words[i]!.startMs && w.endMs === words[i]!.endMs); // prettier-ignore
      if (!same) return 'moved';
      // AS-635, AS-594. What the professional said by hand stays theirs.
      const byHand = await tx.transcriptWord.findMany({
        where: { ...listening, startMs: { gte: run.fromMs }, speakerSource: 'PROFESSIONAL' }, // prettier-ignore
        select: { startMs: true, endMs: true, speaker: true },
      });
      await tx.transcriptWord.deleteMany({
        where: { ...listening, startMs: { gte: run.fromMs } },
      });
      const last = await tx.transcriptWord.aggregate({
        where: listening,
        _max: { seq: true },
      });
      const first = (last._max.seq ?? -1) + 1;
      if (words.length > 0) {
        await tx.transcriptWord.createMany({
          data: words.map((word, i) => ({
            ...listening,
            seq: first + i,
            startMs: word.startMs,
            endMs: word.endMs,
            text: word.text,
            speaker: word.voice,
            speakerSource: word.voice === null ? null : 'MODEL',
            createdAt: at,
          })),
        });
      }
      const hand = byHand.filter((w) => w.speaker !== null);
      if (hand.length > 0) {
        await tx.$executeRaw`
          UPDATE "transcript_word" AS w
          SET "speaker" = h."speaker", "speaker_source" = 'PROFESSIONAL'
          FROM unnest(
            ${hand.map((h) => h.startMs)}::int[],
            ${hand.map((h) => h.endMs)}::int[],
            ${hand.map((h) => h.speaker)}::text[]
          ) AS h("start_ms", "end_ms", "speaker")
          WHERE w."encounter_id" = ${listening.encounterId}::uuid
            AND w."scope" = ${listening.scope}
            AND w."seq" >= ${first}
            AND h."start_ms" <= (w."start_ms" + w."end_ms") / 2
            AND (w."start_ms" + w."end_ms") / 2 < GREATEST(h."end_ms", h."start_ms" + 1)`;
      }
      await tx.$executeRaw`
        UPDATE "listening_final_pass" SET "whole_state" = 'READY', "updated_at" = ${at}
        WHERE "encounter_id" = ${listening.encounterId}::uuid
          AND "scope" = ${listening.scope}`;
      return 'replaced';
    });
  }

  /** AS-636. Only the run it is about, and only while it waits. */
  async wholeFailed(
    listening: ListeningRef,
    untilMs: number,
    reason: WholeReason,
    at: Date,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "listening_final_pass"
      SET "whole_state" = 'FAILED', "whole_reason" = ${reason}, "updated_at" = ${at}
      WHERE "encounter_id" = ${listening.encounterId}::uuid
        AND "scope" = ${listening.scope}
        AND "whole_state" = 'PREPARING'
        AND "whole_until_ms" = ${untilMs}`;
  }

  async wholeOwed(): Promise<ListeningRef[]> {
    const rows = await this.prisma.listeningFinalPass.findMany({
      where: { wholeState: 'PREPARING' },
      select: { encounterId: true, scope: true },
      orderBy: { updatedAt: 'asc' },
    });
    return rows.map((row) => ({ encounterId: row.encounterId, scope: row.scope as ListeningScope })); // prettier-ignore
  }

  async subject(encounterId: string): Promise<FinalPassSubject | null> {
    const row = await this.prisma.encounter.findUnique({
      where: { id: encounterId },
      select: { patientId: true, status: true, siteId: true },
    });
    if (!row) return null;
    return {
      patientId: row.patientId,
      siteId: row.siteId,
      admitsContent: acceptsNewContent(row.status),
    };
  }
}

function progressOf(row: ListeningFinalPass): FinalPassProgress {
  return {
    encounterId: row.encounterId,
    scope: row.scope as ListeningScope,
    phase: row.phase as FinalPassPhase,
    confirmedUntilMs: row.confirmedUntilMs,
    resumeFromMs: row.resumeFromMs,
    heardUntilMs: row.heardUntilMs,
    missing: row.missingReason as FinalPassMissing | null,
    runMissing: row.runMissingReason as FinalPassMissing | null,
    voiceCuts: row.voiceCuts,
    unheard: pairsOf(row.unheardMs),
    runFromMs: row.runFromMs,
    whole:
      row.wholeState === null
        ? null
        : {
            state: row.wholeState as WholeState,
            reason: row.wholeReason as WholeReason | null,
            fromMs: row.wholeFromMs!,
            untilMs: row.wholeUntilMs!,
          },
    proposedUntilMs: row.proposedUntilMs,
  };
}
