import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * ADR-014 E4a. What the database guarantees about the final pass, against
 * PostgreSQL: the words it confirmed are never rewritten nor kept twice in
 * one place of the order (AS-584), and its progress stays coherent and keeps
 * what was missing (AS-584, AS-587). Each refusal with its positive control.
 */
const db = useDatabase();

async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  return createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
}

function word(
  encounterId: string,
  over: Partial<{
    scope: string;
    seq: number;
    startMs: number;
    endMs: number;
    text: string;
    speaker: string | null;
    speakerSource: string | null;
  }> = {},
) {
  return {
    encounterId,
    scope: 'CONSULTATION',
    seq: 0,
    startMs: 1_000,
    endMs: 1_400,
    text: 'presión',
    createdAt: new Date(),
    ...over,
  };
}

function progress(
  encounterId: string,
  over: Partial<{
    scope: string;
    phase: string;
    confirmedUntilMs: number;
    resumeFromMs: number;
    heardUntilMs: number;
    missingReason: string | null;
  }> = {},
) {
  return {
    encounterId,
    scope: 'CONSULTATION',
    phase: 'OPEN',
    confirmedUntilMs: 12_000,
    resumeFromMs: 9_000,
    heardUntilMs: 15_000,
    updatedAt: new Date(),
    ...over,
  };
}

describe('transcript_word (AS-584)', () => {
  it('AS-584: one word per place of the order of a listening', async () => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    await prisma.transcriptWord.create({ data: word(encounter.id) });

    // Positive controls: the next place, and the same place in the other scope.
    await prisma.transcriptWord.create({
      data: word(encounter.id, { seq: 1, startMs: 1_400, endMs: 1_900 }),
    });
    await prisma.transcriptWord.create({
      data: word(encounter.id, { scope: 'PREPARATION' }),
    });

    await expect(
      prisma.transcriptWord.create({ data: word(encounter.id) }),
    ).rejects.toThrow(/transcript_word_once|Unique constraint/);
  });

  it('AS-052 AS-584: a word is never rewritten, and it can be deleted', async () => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    const kept = await prisma.transcriptWord.create({
      data: word(encounter.id),
    });

    await expect(
      prisma.transcriptWord.update({
        where: { id: kept.id },
        data: { text: 'presiona' },
      }),
    ).rejects.toThrow(/transcript_word_is_kept_as_heard/);
    await expect(
      prisma.$executeRaw`UPDATE "transcript_word" SET "end_ms" = "end_ms" + 1 WHERE "id" = ${kept.id}::uuid`,
    ).rejects.toThrow(/transcript_word_is_kept_as_heard/);

    // The purge, «Borrar ahora» and «Cancelar» delete (AS-588).
    await prisma.transcriptWord.delete({ where: { id: kept.id } });
    expect(await prisma.transcriptWord.count({ where: { id: kept.id } })).toBe(
      0,
    );
  });

  it.each([
    ['without text', { text: '   ' }, /transcript_word_has_text/],
    ['of more than 200 characters', { text: 'a'.repeat(201) }, /transcript_word_has_text/], // prettier-ignore
    ['that ends before it starts', { startMs: 2_000, endMs: 1_999 }, /transcript_word_span/], // prettier-ignore
    ['before the clock', { startMs: -1, endMs: 10 }, /transcript_word_span/],
    ['out of the order', { seq: -1 }, /transcript_word_seq_non_negative/],
    ['of another scope', { scope: 'BILLING' }, /transcript_word_scope/],
    ['said by an unknown voice', { speaker: 'PATIENT', speakerSource: 'MODEL' }, /transcript_word_speaker(?!_)/], // prettier-ignore
    ['with an unknown source', { speaker: 'other-1', speakerSource: 'NURSE' }, /transcript_word_speaker_source/], // prettier-ignore
    ['said by someone without a source', { speaker: 'other-1' }, /transcript_word_speaker_has_source/], // prettier-ignore
    ['with a source and nobody', { speakerSource: 'MODEL' }, /transcript_word_speaker_has_source/], // prettier-ignore
    ['set «unsure» by hand', { speaker: 'unsure', speakerSource: 'PROFESSIONAL' }, /transcript_word_by_hand_is_someone/], // prettier-ignore
  ])('AS-584: refuses a word %s', async (_, over, constraint) => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    // Positive controls: 200 characters, and a word that lasts no time.
    await prisma.transcriptWord.create({
      data: word(encounter.id, { seq: 10, text: 'b'.repeat(200) }),
    });
    await prisma.transcriptWord.create({
      data: word(encounter.id, { seq: 11, startMs: 3_000, endMs: 3_000 }),
    });

    await expect(
      prisma.transcriptWord.create({ data: word(encounter.id, over) }),
    ).rejects.toThrow(constraint);
  });
});

describe('transcript_word speaker (AS-589, AS-590, AS-594)', () => {
  it.each([
    ['professional', 'MODEL'],
    ['other-4', 'MODEL'],
    ['unsure', 'MODEL'],
    ['other-1', 'PROFESSIONAL'],
  ])('AS-589: keeps a word said by %s (%s)', async (speaker, speakerSource) => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    const kept = await prisma.transcriptWord.create({
      data: word(encounter.id, { speaker, speakerSource }),
    });
    expect(kept.speaker).toBe(speaker);
  });

  it('AS-590: the model changes who said it while the pass is not done, and only that', async () => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    await prisma.listeningFinalPass.create({ data: progress(encounter.id) });
    const kept = await prisma.transcriptWord.create({
      data: word(encounter.id, { speaker: 'other-1', speakerSource: 'MODEL' }),
    });

    // Positive control: OPEN, the speaker changes.
    await prisma.transcriptWord.update({
      where: { id: kept.id },
      data: { speaker: 'professional' },
    });
    // The text still does not, with the speaker or without it.
    await expect(
      prisma.transcriptWord.update({
        where: { id: kept.id },
        data: { speaker: 'other-2', text: 'presiona' },
      }),
    ).rejects.toThrow(/transcript_word_is_kept_as_heard/);

    await prisma.listeningFinalPass.update({
      where: { encounterId_scope: { encounterId: encounter.id, scope: 'CONSULTATION' } }, // prettier-ignore
      data: { phase: 'DONE', confirmedUntilMs: 15_000, resumeFromMs: 15_000 },
    });
    await expect(
      prisma.transcriptWord.update({
        where: { id: kept.id },
        data: { speaker: 'other-1' },
      }),
    ).rejects.toThrow(/the voices are final once the pass is done/);
    // Nor without any progress at all.
    const orphan = await prisma.transcriptWord.create({
      data: word(encounter.id, { scope: 'PREPARATION', speaker: 'other-1', speakerSource: 'MODEL' }), // prettier-ignore
    });
    await expect(
      prisma.transcriptWord.update({
        where: { id: orphan.id },
        data: { speaker: 'professional' },
      }),
    ).rejects.toThrow(/the voices are final once the pass is done/);
  });

  it('AS-594: by hand at any time, and never back to the model', async () => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    // The word before DONE: after it, none is added (AS-635).
    const kept = await prisma.transcriptWord.create({
      data: word(encounter.id, { speaker: 'unsure', speakerSource: 'MODEL' }),
    });
    await prisma.listeningFinalPass.create({
      data: progress(encounter.id, { phase: 'DONE', confirmedUntilMs: 15_000, resumeFromMs: 15_000 }), // prettier-ignore
    });

    // Positive control: DONE, by hand it changes.
    await prisma.transcriptWord.update({
      where: { id: kept.id },
      data: { speaker: 'professional', speakerSource: 'PROFESSIONAL' },
    });
    await prisma.transcriptWord.update({
      where: { id: kept.id },
      data: { speaker: 'other-1' },
    });
    await prisma.listeningFinalPass.update({
      where: { encounterId_scope: { encounterId: encounter.id, scope: 'CONSULTATION' } }, // prettier-ignore
      data: { phase: 'OPEN' },
    });
    await expect(
      prisma.transcriptWord.update({
        where: { id: kept.id },
        data: { speaker: 'other-2', speakerSource: 'MODEL' },
      }),
    ).rejects.toThrow(/a speaker set by hand stays/);
  });
});

describe('listening_final_pass (AS-584, AS-587)', () => {
  it('AS-584: one progress per listening, and a coherent one', async () => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    await prisma.listeningFinalPass.create({ data: progress(encounter.id) });
    // Positive control: the other scope has its own.
    await prisma.listeningFinalPass.create({
      data: progress(encounter.id, { scope: 'PREPARATION' }),
    });

    await expect(
      prisma.listeningFinalPass.create({ data: progress(encounter.id) }),
    ).rejects.toThrow(/listening_final_pass_pkey|Unique constraint/);
  });

  it.each([
    ['resumes past what is confirmed', { resumeFromMs: 12_001 }],
    ['confirms past what was heard', { confirmedUntilMs: 15_001 }],
    ['resumes before the clock', { resumeFromMs: -1 }],
  ])('AS-584: refuses a progress that %s', async (_, over) => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    // Positive control: all three at the same instant.
    await prisma.listeningFinalPass.create({
      data: progress(encounter.id, {
        scope: 'PREPARATION',
        resumeFromMs: 15_000,
        confirmedUntilMs: 15_000,
      }),
    });

    await expect(
      prisma.listeningFinalPass.create({ data: progress(encounter.id, over) }),
    ).rejects.toThrow(/listening_final_pass_progress/);
  });

  it.each([
    ['phase', { phase: 'PAUSED' }, /listening_final_pass_phase/],
    ['reason', { missingReason: 'tired' }, /listening_final_pass_missing_reason/], // prettier-ignore
    ['scope', { scope: 'BILLING' }, /listening_final_pass_scope/],
  ])('AS-584: refuses an unknown %s', async (_, over, constraint) => {
    const prisma = db();
    const encounter = await anAttention(prisma);

    await expect(
      prisma.listeningFinalPass.create({ data: progress(encounter.id, over) }),
    ).rejects.toThrow(constraint);
  });

  it('AS-587: what was missing stays said', async () => {
    const prisma = db();
    const encounter = await anAttention(prisma);
    const key = {
      encounterId_scope: { encounterId: encounter.id, scope: 'CONSULTATION' },
    };
    await prisma.listeningFinalPass.create({ data: progress(encounter.id) });
    // Positive controls: said once, and the progress still moves.
    await prisma.listeningFinalPass.update({
      where: key,
      data: { missingReason: 'audio-missing' },
    });
    await prisma.listeningFinalPass.update({
      where: key,
      data: { phase: 'DONE', confirmedUntilMs: 15_000, resumeFromMs: 15_000 },
    });

    await expect(
      prisma.listeningFinalPass.update({
        where: key,
        data: { missingReason: null },
      }),
    ).rejects.toThrow(/listening_final_pass_keeps_its_reason/);
    await expect(
      prisma.listeningFinalPass.update({
        where: key,
        data: { missingReason: 'attention-closed' },
      }),
    ).rejects.toThrow(/listening_final_pass_keeps_its_reason/);
  });
});
