import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { acceptsNewContent } from '../../../shared/clinical/coding-context.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  FinalPassProgress,
  FinalPassStep,
  FinalPassStore,
  FinalPassSubject,
  FinalPassVoices,
  ListeningRef,
  StoredWord,
  WholePassStore,
} from '../application/final-pass.port';
import type {
  FinalPassMissing,
  FinalPassPhase,
  TimedWord,
  VoicedWord,
  WordVoice,
} from '../domain/final-pass';
import type {
  ListeningScope,
  Speaker,
  SpeakerSource,
} from '../domain/listening';

import {
  tooThin,
  type WholeReason,
  type WholeState,
} from '../domain/whole-pass';

import { turnsOf, voiceByHand } from '../domain/conversation';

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
 * AS-594. A live line's label by hand as a word's voice: the professional's,
 * or —the patient— the other voice the word had, or the first other voice.
 */
const BY_HAND = Prisma.sql`CASE
  WHEN s."speaker" = 'PROFESSIONAL' THEN 'professional'
  WHEN w."speaker" IN ('other-1', 'other-2', 'other-3', 'other-4') THEN w."speaker"
  ELSE 'other-1' END`;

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
    if (!row) return null;
    return {
      encounterId: row.encounterId,
      scope: row.scope as ListeningScope,
      phase: row.phase as FinalPassPhase,
      confirmedUntilMs: row.confirmedUntilMs,
      resumeFromMs: row.resumeFromMs,
      heardUntilMs: row.heardUntilMs,
      missing: row.missingReason as FinalPassMissing | null,
      voicesAvailable: row.voicesAvailable,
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
        -- AS-592. A run after a completed pass is heard by clinica-ai anew:
        -- its voices are not the earlier run's, and those stay as they were.
        "voice_cuts" = CASE
          WHEN p."phase" = 'DONE' AND p."heard_until_ms" > 0
           AND NOT (p."heard_until_ms" = ANY(p."voice_cuts"))
          THEN array_append(p."voice_cuts", p."heard_until_ms") ELSE p."voice_cuts" END,
        -- AS-634. The run begins where the completed one ended.
        "run_from_ms" = CASE WHEN p."phase" = 'DONE' THEN p."heard_until_ms" ELSE p."run_from_ms" END,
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
    words: readonly VoicedWord[],
    step: FinalPassStep,
    at: Date,
    voices?: FinalPassVoices,
    whole = false,
  ): Promise<boolean> {
    // AS-590. DONE only once the voices are changed: after it, the table
    // refuses the model's (`transcript_word_is_kept_as_heard`).
    const done = step.phase === 'DONE';
    // AS-592. clinica-ai named the voices again from here.
    const cut = voices?.heard?.fromMs ?? 0;
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.$executeRaw`
        UPDATE "listening_final_pass" SET
          "confirmed_until_ms" = ${step.confirmedUntilMs},
          "resume_from_ms" = ${step.resumeFromMs},
          "phase" = CASE WHEN ${done} THEN "phase" ELSE ${step.phase} END,
          "missing_reason" = COALESCE("missing_reason", ${step.missing ?? null}),
          "voices_available" = COALESCE(${voices?.heard?.available ?? null}::boolean, "voices_available"),
          "unheard_ms" = CASE WHEN ${step.unheard?.fromMs ?? null}::int IS NULL THEN "unheard_ms"
            ELSE "unheard_ms" || ARRAY[${step.unheard?.fromMs ?? null}::int, ${step.unheard?.toMs ?? null}::int] END,
          "voice_cuts" = CASE
            WHEN ${cut}::int > 0 AND NOT (${cut}::int = ANY("voice_cuts"))
            THEN array_append("voice_cuts", ${cut}::int) ELSE "voice_cuts" END,
          "updated_at" = ${at}
        WHERE "encounter_id" = ${listening.encounterId}::uuid
          AND "scope" = ${listening.scope}
          AND "phase" <> 'DONE'
          AND "confirmed_until_ms" = ${expected.confirmedUntilMs}
          AND "resume_from_ms" = ${expected.resumeFromMs}`;
      if (moved === 0) return false;
      // AS-590. Before the new words: a change names a word answered before.
      // One statement for all of them; never before `fromMs` nor the last
      // cut (`transcript_word_is_kept_as_heard` refuses it too), never one
      // set by hand (AS-594).
      const changes = voices?.changes ?? [];
      if (changes.length > 0) {
        await tx.$executeRaw`
          UPDATE "transcript_word" AS w
          SET "speaker" = c."voice", "speaker_source" = 'MODEL'
          FROM unnest(
            ${changes.map((c) => c.startMs)}::int[],
            ${changes.map((c) => c.endMs)}::int[],
            ${changes.map((c) => c.voice)}::text[]
          ) AS c("start_ms", "end_ms", "voice"),
          "listening_final_pass" AS p
          WHERE w."encounter_id" = ${listening.encounterId}::uuid
            AND w."scope" = ${listening.scope}
            AND p."encounter_id" = w."encounter_id" AND p."scope" = w."scope"
            AND w."start_ms" = c."start_ms" AND w."end_ms" = c."end_ms"
            AND w."start_ms" >= ${voices?.heard?.fromMs ?? 0}
            AND w."start_ms" >= COALESCE((SELECT max(x) FROM unnest(p."voice_cuts") AS x), 0)
            AND w."speaker_source" IS DISTINCT FROM 'PROFESSIONAL'
            AND w."speaker" IS DISTINCT FROM c."voice"`;
      }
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
            speaker: word.voice,
            speakerSource: word.voice === null ? null : 'MODEL',
            createdAt: at,
          })),
        });
        // AS-594. Said by hand on the live line it was heard in (AS-317):
        // the professional's word stands over the model's voice. «In» by the
        // middle of the word: a word on the edge of two lines is one line's.
        await tx.$executeRaw`
          UPDATE "transcript_word" AS w
          SET "speaker" = ${BY_HAND}, "speaker_source" = 'PROFESSIONAL'
          FROM "transcript_segment" AS s
          WHERE w."encounter_id" = ${listening.encounterId}::uuid
            AND w."scope" = ${listening.scope}
            AND w."seq" >= ${first}
            AND s."encounter_id" = w."encounter_id" AND s."scope" = w."scope"
            AND s."speaker_source" = 'PROFESSIONAL' AND s."speaker" IS NOT NULL
            AND s."start_ms" <= (w."start_ms" + w."end_ms") / 2
            AND (w."start_ms" + w."end_ms") / 2 < s."end_ms"`;
      }
      if (done) {
        // AS-634. A run completed without a reason waits for its whole pass;
        // one with a reason is not asked, and says nothing of an earlier run.
        await tx.$executeRaw`
          UPDATE "listening_final_pass" SET "phase" = 'DONE',
            "whole_state" = CASE WHEN NOT ${whole} THEN "whole_state"
              WHEN "missing_reason" IS NULL THEN 'PREPARING' END,
            "whole_reason" = CASE WHEN NOT ${whole} THEN "whole_reason" END,
            "whole_from_ms" = CASE WHEN NOT ${whole} THEN "whole_from_ms"
              WHEN "missing_reason" IS NULL THEN "run_from_ms" END,
            "whole_until_ms" = CASE WHEN NOT ${whole} THEN "whole_until_ms"
              WHEN "missing_reason" IS NULL THEN "confirmed_until_ms" END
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

  /**
   * AS-594. A live line labelled by hand (AS-317): the definitive words heard
   * during it say the same. After the progress is locked, as `confirm` locks
   * it first: a confirmation in course lands before, and its words are
   * labelled too. AS-424: never once the 002 is signed.
   */
  labelSpan(
    listening: ListeningRef,
    span: { startMs: number; endMs: number },
  ): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      await lockProgress(tx, listening);
      await tx.$executeRaw`
        UPDATE "transcript_word" AS w
        SET "speaker" = ${BY_HAND}, "speaker_source" = 'PROFESSIONAL'
        FROM "transcript_segment" AS s
        WHERE w."encounter_id" = ${listening.encounterId}::uuid
          AND w."scope" = ${listening.scope}
          AND s."encounter_id" = w."encounter_id" AND s."scope" = w."scope"
          AND s."start_ms" = ${span.startMs}
          AND s."speaker_source" = 'PROFESSIONAL' AND s."speaker" IS NOT NULL
          AND ${span.startMs} <= (w."start_ms" + w."end_ms") / 2
          AND (w."start_ms" + w."end_ms") / 2 < ${span.endMs}
          AND NOT EXISTS (
            SELECT 1 FROM "clinical_note" AS n
            WHERE n."encounter_id" = w."encounter_id"
              AND n."form_code" = '002' AND n."signed_at" IS NOT NULL)`;
    });
  }

  labelTurn(
    listening: ListeningRef,
    startMs: number,
    speaker: Speaker,
  ): Promise<'labelled' | 'signed' | 'not-a-turn'> {
    return this.prisma.$transaction(async (tx) => {
      const cuts = await lockProgress(tx, listening);
      if (cuts === null) return 'not-a-turn';
      const scoped = new PrismaFinalPassStore(tx as unknown as PrismaService);
      const words = await scoped.words(listening);
      const turn = turnsOf(words, cuts).find((t) => t.startMs === startMs);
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
      await tx.$executeRaw`
        UPDATE "listening_final_pass" SET
          "missing_reason" = CASE
            WHEN "missing_reason" IS NULL
             AND ("phase" <> 'DONE'
                  OR "confirmed_until_ms" < GREATEST("heard_until_ms", ${ending.untilMs}))
             AND (${forgetFromMs}::int IS NULL OR "confirmed_until_ms" < ${forgetFromMs}::int)
            THEN ${ending.missing} ELSE "missing_reason" END,
          "phase" = 'DONE',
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
  ): Promise<'replaced' | 'moved' | 'thin'> {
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
      // AS-635. An answer that lost most of what was heard replaces nothing.
      const heard = await tx.transcriptWord.count({
        where: { ...listening, startMs: { gte: run.fromMs } },
      });
      if (tooThin(words.length, heard)) return 'thin';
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
        UPDATE "transcript_word" AS w
        SET "speaker" = ${BY_HAND}, "speaker_source" = 'PROFESSIONAL'
        FROM "transcript_segment" AS s
        WHERE w."encounter_id" = ${listening.encounterId}::uuid
          AND w."scope" = ${listening.scope}
          AND w."seq" >= ${first}
          AND w."speaker_source" IS DISTINCT FROM 'PROFESSIONAL'
          AND s."encounter_id" = w."encounter_id" AND s."scope" = w."scope"
          AND s."speaker_source" = 'PROFESSIONAL' AND s."speaker" IS NOT NULL
          AND s."start_ms" <= (w."start_ms" + w."end_ms") / 2
          AND (w."start_ms" + w."end_ms") / 2 < s."end_ms"`;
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
