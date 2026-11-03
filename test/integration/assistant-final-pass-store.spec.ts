import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import type { ListeningRef } from '../../src/modules/assistant/application/final-pass.port';
import { PrismaFinalPassStore } from '../../src/modules/assistant/infrastructure/prisma-final-pass.store';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * ADR-014 E4a. The store of the final pass against PostgreSQL: the words
 * are kept with the progress only from where it was asked (AS-584), the end
 * says what was missing only if something was owed (AS-587), a discarded run
 * forgets its words (AS-588), and what still owes its closing pass is found
 * after a restart (AS-585).
 */
const db = useDatabase();
const HOUR = 60 * 60 * 1_000;

async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  return { encounter, userId: practitioner.userId, patientId: patient.id };
}

function setup() {
  const prisma = db();
  return { prisma, store: new PrismaFinalPassStore(prisma as PrismaService) };
}

const timed = (...at: number[]) =>
  at.map((ms) => ({ text: `w${ms}`, startMs: ms, endMs: ms + 400 }));
const words = (...at: number[]) =>
  at.map((ms) => ({
    text: `w${ms}`,
    startMs: ms,
    endMs: ms + 400,
    voice: null,
  }));

describe('PrismaFinalPassStore (AS-584)', () => {
  it('AS-584: keeps the words in order after the last ones, with the progress, from where it was asked', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 10_000, new Date());

    expect(
      await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0, 1_000), { confirmedUntilMs: 1_400, resumeFromMs: 0, phase: 'OPEN' }, new Date()), // prettier-ignore
    ).toBe(true);
    expect(
      await store.confirm(ref, { confirmedUntilMs: 1_400, resumeFromMs: 0 }, words(2_000), { confirmedUntilMs: 2_400, resumeFromMs: 0, phase: 'OPEN' }, new Date()), // prettier-ignore
    ).toBe(true);

    const kept = await prisma.transcriptWord.findMany({
      where: ref,
      orderBy: { seq: 'asc' },
    });
    expect(kept.map((w) => [w.seq, w.text])).toEqual([
      [0, 'w0'],
      [1, 'w1000'],
      [2, 'w2000'],
    ]);
    expect(await store.lastWords(ref, 2)).toEqual(timed(1_000, 2_000));
    expect(await store.progress(ref)).toMatchObject({
      phase: 'OPEN',
      confirmedUntilMs: 2_400,
      heardUntilMs: 10_000,
    });
  });

  it('AS-584: an answer whose progress moved meanwhile keeps nothing', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 10_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0), { confirmedUntilMs: 400, resumeFromMs: 0, phase: 'OPEN' }, new Date()); // prettier-ignore

    // Asked from before the move: the same answer, late, or twice.
    expect(
      await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0), { confirmedUntilMs: 400, resumeFromMs: 0, phase: 'OPEN' }, new Date()), // prettier-ignore
    ).toBe(false);
    expect(await prisma.transcriptWord.count({ where: ref })).toBe(1);
  });

  it('AS-584: two answers to the same request at once: exactly one is kept', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 10_000, new Date());

    const both = await Promise.all(
      [0, 1].map(
        () =>
        store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0, 1_000), { confirmedUntilMs: 1_400, resumeFromMs: 0, phase: 'OPEN' }, new Date()), // prettier-ignore
      ),
    );

    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await prisma.transcriptWord.count({ where: ref })).toBe(2);
  });

  it('AS-587: once ended, a late answer keeps nothing', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 10_000, new Date());
    await store.end(ref, { missing: 'authorization-revoked', untilMs: 10_000 }, new Date()); // prettier-ignore

    expect(
      await store.confirm(ref, { confirmedUntilMs: 10_000, resumeFromMs: 10_000 }, words(9_000), { confirmedUntilMs: 10_000, resumeFromMs: 10_000, phase: 'OPEN' }, new Date()), // prettier-ignore
    ).toBe(false);
    expect(await prisma.transcriptWord.count({ where: ref })).toBe(0);
    expect(await store.progress(ref)).toMatchObject({
      phase: 'DONE',
      missing: 'authorization-revoked',
    });
  });

  it('AS-587: ending a listening with nothing owed says nothing was missing', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.closing(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0), { confirmedUntilMs: 5_000, resumeFromMs: 5_000, phase: 'DONE' }, new Date()); // prettier-ignore

    await store.end(ref, { missing: 'attention-closed', untilMs: 5_000 }, new Date()); // prettier-ignore
    expect((await store.progress(ref))?.missing).toBeNull();

    // Control: with audio heard after, the end says it.
    await store.heard(ref, 9_000, new Date());
    await store.end(ref, { missing: 'attention-closed', untilMs: 9_000 }, new Date()); // prettier-ignore
    expect(await store.progress(ref)).toMatchObject({
      phase: 'DONE',
      confirmedUntilMs: 9_000,
      missing: 'attention-closed',
    });
  });

  it('AS-588: a discarded run forgets its words, and only its own', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'PREPARATION' }; // prettier-ignore
    const other: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    for (const listening of [ref, other]) {
      await store.heard(listening, 10_000, new Date());
      await store.confirm(listening, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(1_000, 6_000), { confirmedUntilMs: 6_400, resumeFromMs: 3_000, phase: 'OPEN' }, new Date()); // prettier-ignore
    }

    await store.end(ref, { missing: null, untilMs: 11_000, forgetFromMs: 5_000 }, new Date()); // prettier-ignore

    expect(await store.lastWords(ref, 10)).toEqual(timed(1_000));
    expect(await store.lastWords(other, 10)).toEqual(timed(1_000, 6_000));
    expect(await store.progress(ref)).toMatchObject({
      phase: 'DONE',
      confirmedUntilMs: 11_000,
      resumeFromMs: 11_000,
      heardUntilMs: 11_000,
      missing: null,
    });
  });
});

describe('PrismaFinalPassStore (AS-583, AS-585)', () => {
  it('AS-583: closing a listening confirmed up to there leaves it DONE; with new audio, CLOSING', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.closing(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [], { confirmedUntilMs: 5_000, resumeFromMs: 5_000, phase: 'DONE' }, new Date()); // prettier-ignore

    await store.closing(ref, 5_000, new Date());
    expect((await store.progress(ref))?.phase).toBe('DONE');

    await store.closing(ref, 8_000, new Date());
    expect(await store.progress(ref)).toMatchObject({
      phase: 'CLOSING',
      heardUntilMs: 8_000,
    });
  });

  it('AS-585: finds what owes its closing pass after a restart, and not what does not', async () => {
    const { prisma, store } = setup();
    const at = new Date();
    const closing = await anAttention(prisma);
    const stoppedOpen = await anAttention(prisma);
    const listening = await anAttention(prisma);
    const done = await anAttention(prisma);
    const ref = (e: { encounter: { id: string } }): ListeningRef => ({
      encounterId: e.encounter.id,
      scope: 'CONSULTATION',
    });
    await store.closing(ref(closing), 7_000, at);
    // Stopped, but the API went down before the closing was written.
    await store.heard(ref(stoppedOpen), 5_000, at);
    await store.heard(ref(listening), 5_000, at);
    await store.closing(ref(done), 0, at);
    await store.confirm(ref(done), { confirmedUntilMs: 0, resumeFromMs: 0 }, [], { confirmedUntilMs: 0, resumeFromMs: 0, phase: 'DONE' }, at); // prettier-ignore
    for (const [attention, state, offsetMs] of [
      [stoppedOpen, 'STOPPED', 6_000],
      [listening, 'LISTENING', 6_000],
      [done, 'STOPPED', 0],
    ] as const) {
      await prisma.listeningSession.create({
        data: {
          encounterId: attention.encounter.id,
          scope: 'CONSULTATION',
          state,
          offsetMs,
          device: 'test',
          startedBy: attention.userId,
          startedAt: at,
          updatedAt: at,
        },
      });
    }

    const owed = await store.owed();
    const ours = owed.filter((o) =>
      [closing, stoppedOpen, listening, done].some(
        (a) => a.encounter.id === o.encounterId,
      ),
    );

    expect(ours).toHaveLength(2);
    expect(ours).toEqual(
      expect.arrayContaining([
        { ...ref(closing), untilMs: 7_000, done: false },
        { ...ref(stoppedOpen), untilMs: 6_000, done: false },
      ]),
    );
  });

  it('AS-587: an attention that no longer takes content is told apart', async () => {
    const { prisma, store } = setup();
    const { encounter, patientId } = await anAttention(prisma);
    expect(await store.subject(encounter.id)).toEqual({
      patientId,
      siteId: encounter.siteId,
      admitsContent: true,
    });

    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status: 'DISCHARGED',
        endedAt: new Date(encounter.startedAt.getTime() + HOUR),
        dischargeCondition: 'ALIVE',
      },
    });

    expect(await store.subject(encounter.id)).toEqual({
      patientId,
      siteId: encounter.siteId,
      admitsContent: false,
    });
  });
});

describe('PrismaFinalPassStore after the clinical review (AS-583, AS-588)', () => {
  it('AS-588: a discarded run says so only if what came before it was still owed', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'PREPARATION' }; // prettier-ignore
    await store.heard(ref, 12_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(1_000), { confirmedUntilMs: 9_000, resumeFromMs: 6_000, phase: 'OPEN' }, new Date()); // prettier-ignore

    // Confirmed past where the run began: nothing before it was lost.
    await store.end(ref, { missing: 'listening-discarded', untilMs: 12_000, forgetFromMs: 8_000 }, new Date()); // prettier-ignore
    expect((await store.progress(ref))?.missing).toBeNull();

    // A run that began after what was still owed: that is lost with it.
    await store.closing(ref, 20_000, new Date());
    await store.end(ref, { missing: 'listening-discarded', untilMs: 25_000, forgetFromMs: 22_000 }, new Date()); // prettier-ignore
    expect(await store.progress(ref)).toMatchObject({
      phase: 'DONE',
      confirmedUntilMs: 25_000,
      missing: 'listening-discarded',
    });
  });

  it('AS-583: a completed listening that still holds audio up to what is confirmed is owed its erasure; erased, it is not', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.closing(ref, 10_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(1_000), { confirmedUntilMs: 10_000, resumeFromMs: 10_000, phase: 'DONE' }, new Date()); // prettier-ignore
    const chunk = await prisma.listeningAudioChunk.create({
      data: { ...ref, startMs: 5_000, endMs: 10_000, storedAt: new Date() },
    });
    const mine = async () =>
      (await store.owed()).filter((o) => o.encounterId === encounter.id);

    expect(await mine()).toEqual([{ ...ref, untilMs: 10_000, done: true }]);

    await prisma.listeningAudioChunk.update({
      where: { id: chunk.id },
      data: { eraseReason: 'transcript-final', eraseRequestedAt: new Date() },
    });
    expect(await mine()).toEqual([]);
  });
});

describe('PrismaFinalPassStore and the voices (AS-589, AS-590, AS-594)', () => {
  const said = (ms: number, voice: string | null) => ({
    text: `w${ms}`,
    startMs: ms,
    endMs: ms + 400,
    voice: voice as never,
  });

  it('AS-589 AS-590: keeps each voice, changes those answered before in the same transaction, never before fromMs nor one set by hand, and says the voices', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 20_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'other-1'), said(1_000, 'unsure'), said(2_000, 'other-1'), said(3_000, null)], { confirmedUntilMs: 3_400, resumeFromMs: 0, phase: 'OPEN' }, new Date()); // prettier-ignore
    await prisma.transcriptWord.updateMany({ where: { encounterId: encounter.id, seq: 2 }, data: { speaker: 'professional', speakerSource: 'PROFESSIONAL' } }); // prettier-ignore

    await store.confirm(
      ref,
      { confirmedUntilMs: 3_400, resumeFromMs: 0 },
      [said(4_000, 'professional')],
      { confirmedUntilMs: 4_400, resumeFromMs: 0, phase: 'OPEN' },
      new Date(),
      {
        changes: [
          { startMs: 0, endMs: 400, voice: 'professional' }, // before fromMs: kept
          { startMs: 1_000, endMs: 1_400, voice: 'other-2' }, // changed
          { startMs: 2_000, endMs: 2_400, voice: 'other-3' }, // by hand: kept
          { startMs: 3_000, endMs: 3_400, voice: 'other-1' }, // none before: changed
          { startMs: 9_000, endMs: 9_400, voice: 'other-1' }, // no such word
        ],
        heard: { available: true, fromMs: 500 },
      },
    );

    expect(
      (await store.words(ref)).map((w) => [w.text, w.voice, w.source]),
    ).toEqual([
      ['w0', 'other-1', 'MODEL'],
      ['w1000', 'other-2', 'MODEL'],
      ['w2000', 'professional', 'PROFESSIONAL'],
      ['w3000', 'other-1', 'MODEL'],
      ['w4000', 'professional', 'MODEL'],
    ]);
    expect(await store.progress(ref)).toMatchObject({ voicesAvailable: true });
  });

  it('AS-590: the answer that completes the pass still changes the voices, and then they are final', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.closing(ref, 2_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'other-1')], { confirmedUntilMs: 500, resumeFromMs: 0, phase: 'CLOSING' }, new Date()); // prettier-ignore

    expect(
      await store.confirm(ref, { confirmedUntilMs: 500, resumeFromMs: 0 }, [said(1_000, 'professional')], { confirmedUntilMs: 2_000, resumeFromMs: 2_000, phase: 'DONE' }, new Date(), { changes: [{ startMs: 0, endMs: 400, voice: 'professional' }], heard: { available: true, fromMs: 0 } }), // prettier-ignore
    ).toBe(true);
    expect((await store.words(ref)).map((w) => w.voice)).toEqual(['professional', 'professional']); // prettier-ignore
    expect(await store.progress(ref)).toMatchObject({ phase: 'DONE' });

    // DONE: a late change of the model is refused by the table; by hand, still.
    await expect(
      prisma.transcriptWord.updateMany({ where: { encounterId: encounter.id, seq: 0 }, data: { speaker: 'other-1' } }), // prettier-ignore
    ).rejects.toThrow(/the voices are final once the pass is done/);
    expect(await store.labelTurn(ref, 0, 'PATIENT')).toBe('labelled');
  });

  it('AS-593: an answer without voices says them unavailable, and one that says nothing keeps what was said', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 9_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, null)], { confirmedUntilMs: 500, resumeFromMs: 0, phase: 'OPEN' }, new Date(), { changes: [], heard: { available: false, fromMs: 0 } }); // prettier-ignore
    expect(await store.progress(ref)).toMatchObject({ voicesAvailable: false });
    await store.confirm(ref, { confirmedUntilMs: 500, resumeFromMs: 0 }, [], { confirmedUntilMs: 900, resumeFromMs: 0, phase: 'OPEN' }, new Date(), { changes: [], heard: null }); // prettier-ignore
    expect(await store.progress(ref)).toMatchObject({ voicesAvailable: false });
  });

  it('AS-592: each cut of the voices is kept once and in order, and a cut at 0 is none', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 30_000, new Date());
    const at = [0, 1_000, 2_000, 3_000];
    for (const [i, fromMs] of [0, 4_000, 4_000, 9_000].entries()) {
      await store.confirm(ref, { confirmedUntilMs: at[i]!, resumeFromMs: 0 }, [], { confirmedUntilMs: at[i]! + 1_000, resumeFromMs: 0, phase: 'OPEN' }, new Date(), { changes: [], heard: { available: true, fromMs } }); // prettier-ignore
    }
    expect((await store.progress(ref))?.voiceCuts).toEqual([4_000, 9_000]);
    await expect(
      prisma.listeningFinalPass.update({ where: { encounterId_scope: ref }, data: { voiceCuts: [0] } }), // prettier-ignore
    ).rejects.toThrow(/listening_final_pass_voice_cuts_positive/);
  });

  it('AS-594: a live line labelled by hand gives its label to the definitive words heard in it, and the model does not take it back', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await prisma.transcriptSegment.createMany({
      data: [
        { encounterId: encounter.id, startMs: 0, endMs: 2_000, text: 'ciento cincuenta sobre noventa', speaker: 'PATIENT', speakerSource: 'PROFESSIONAL', createdAt: new Date() }, // prettier-ignore
        { encounterId: encounter.id, startMs: 3_000, endMs: 4_000, text: 'bien', speaker: 'PROFESSIONAL', speakerSource: 'MODEL', createdAt: new Date() }, // prettier-ignore
      ],
    });
    await store.heard(ref, 10_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'professional'), said(1_000, 'professional'), said(3_000, 'professional')], { confirmedUntilMs: 3_400, resumeFromMs: 0, phase: 'OPEN' }, new Date()); // prettier-ignore

    // By hand on its live line: the patient's; the model's label alone: the model's voice.
    expect((await store.words(ref)).map((w) => [w.voice, w.source])).toEqual([
      ['other-1', 'PROFESSIONAL'],
      ['other-1', 'PROFESSIONAL'],
      ['professional', 'MODEL'],
    ]);
    await store.confirm(ref, { confirmedUntilMs: 3_400, resumeFromMs: 0 }, [], { confirmedUntilMs: 3_500, resumeFromMs: 0, phase: 'OPEN' }, new Date(), { changes: [{ startMs: 0, endMs: 400, voice: 'professional' }], heard: { available: true, fromMs: 0 } }); // prettier-ignore
    expect((await store.words(ref))[0]?.voice).toBe('other-1');

    // Labelled by hand after its words were kept: they follow.
    await prisma.transcriptSegment.updateMany({ where: { encounterId: encounter.id, startMs: 3_000 }, data: { speaker: 'PATIENT', speakerSource: 'PROFESSIONAL' } }); // prettier-ignore
    await store.labelSpan(ref, { startMs: 3_000, endMs: 4_000 });
    expect((await store.words(ref))[2]).toMatchObject({ voice: 'other-1', source: 'PROFESSIONAL' }); // prettier-ignore
  });

  it('AS-592: a run after a completed pass opens a cut, and the model changes nothing before it', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.closing(ref, 2_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'other-1')], { confirmedUntilMs: 2_000, resumeFromMs: 2_000, phase: 'DONE' }, new Date()); // prettier-ignore

    // «Reanudar»: heard again after DONE.
    await store.heard(ref, 8_000, new Date());
    expect(await store.progress(ref)).toMatchObject({ phase: 'OPEN', voiceCuts: [2_000] }); // prettier-ignore

    await store.confirm(ref, { confirmedUntilMs: 2_000, resumeFromMs: 2_000 }, [said(3_000, 'other-1')], { confirmedUntilMs: 3_400, resumeFromMs: 2_000, phase: 'OPEN' }, new Date()); // prettier-ignore
    // A change to each side of the cut: only the one after it is taken.
    await store.confirm(ref, { confirmedUntilMs: 3_400, resumeFromMs: 2_000 }, [], { confirmedUntilMs: 3_500, resumeFromMs: 2_000, phase: 'OPEN' }, new Date(), { changes: [{ startMs: 0, endMs: 400, voice: 'professional' }, { startMs: 3_000, endMs: 3_400, voice: 'other-2' }], heard: { available: true, fromMs: 0 } }); // prettier-ignore
    expect((await store.words(ref)).map((w) => w.voice)).toEqual(['other-1', 'other-2']); // prettier-ignore
    // The table refuses it too.
    await expect(
      prisma.transcriptWord.updateMany({ where: { encounterId: encounter.id, seq: 0 }, data: { speaker: 'professional' } }), // prettier-ignore
    ).rejects.toThrow(/the voices are final once the pass is done/);
  });

  it('AS-593 AS-596: progress and words are read in one snapshot', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'professional')], { confirmedUntilMs: 400, resumeFromMs: 0, phase: 'OPEN' }, new Date()); // prettier-ignore
    expect(await store.snapshot(ref)).toMatchObject({
      progress: { confirmedUntilMs: 400 },
      words: [{ text: 'w0', voice: 'professional' }],
    });
  });

  it('AS-594 D-342: a turn by hand, without its «no-se» words; no turn there, nothing', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    expect(await store.labelTurn(ref, 0, 'PATIENT')).toBe('not-a-turn');
    await store.heard(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'professional'), said(500, 'unsure')], { confirmedUntilMs: 900, resumeFromMs: 0, phase: 'OPEN' }, new Date()); // prettier-ignore

    expect(await store.labelTurn(ref, 500, 'PATIENT')).toBe('not-a-turn');
    expect(await store.labelTurn(ref, 0, 'PATIENT')).toBe('labelled');
    expect((await store.words(ref)).map((w) => [w.voice, w.source])).toEqual([
      ['other-1', 'PROFESSIONAL'],
      ['unsure', 'MODEL'],
    ]);
  });

  it('AS-594 AS-592 D-351: a turn of nothing but «no-se» words, between two persons, takes the label by hand', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'other-1'), said(500, 'unsure'), said(1_000, 'professional')], { confirmedUntilMs: 1_400, resumeFromMs: 0, phase: 'OPEN' }, new Date()); // prettier-ignore

    expect(await store.labelTurn(ref, 500, 'PROFESSIONAL')).toBe('labelled');
    expect((await store.words(ref)).map((w) => [w.voice, w.source])).toEqual([
      ['other-1', 'MODEL'],
      ['professional', 'PROFESSIONAL'],
      ['professional', 'MODEL'],
    ]);
  });

  it('AS-587 AS-596: the stretches not heard again are kept in pairs, in order', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 20_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [], { confirmedUntilMs: 5_000, resumeFromMs: 5_000, phase: 'OPEN', missing: 'audio-missing', unheard: { fromMs: 1_000, toMs: 4_000 } }, new Date()); // prettier-ignore
    await store.confirm(ref, { confirmedUntilMs: 5_000, resumeFromMs: 5_000 }, [], { confirmedUntilMs: 9_000, resumeFromMs: 9_000, phase: 'OPEN' }, new Date()); // prettier-ignore
    await store.confirm(ref, { confirmedUntilMs: 9_000, resumeFromMs: 9_000 }, [], { confirmedUntilMs: 12_000, resumeFromMs: 12_000, phase: 'OPEN', unheard: { fromMs: 9_000, toMs: 12_000 } }, new Date()); // prettier-ignore
    expect((await store.progress(ref))?.unheard).toEqual([
      { fromMs: 1_000, toMs: 4_000 },
      { fromMs: 9_000, toMs: 12_000 },
    ]);
    await expect(
      prisma.listeningFinalPass.update({ where: { encounterId_scope: ref }, data: { unheardMs: [1] } }), // prettier-ignore
    ).rejects.toThrow(/listening_final_pass_unheard_in_pairs/);
  });

  it("AS-594: a word on the edge of a line labelled by hand is that line's only if its middle falls in it", async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await prisma.transcriptSegment.create({
      data: { encounterId: encounter.id, startMs: 0, endMs: 3_000, text: 'súbase a la balanza, ¿cuánto marca?', speaker: 'PROFESSIONAL', speakerSource: 'PROFESSIONAL', createdAt: new Date() }, // prettier-ignore
    });
    await store.heard(ref, 10_000, new Date());
    // «setenta» 2 900–3 300: its middle (3 100) is past the line.
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(2_500, 'professional'), { text: 'setenta', startMs: 2_900, endMs: 3_300, voice: 'other-1' }], { confirmedUntilMs: 3_300, resumeFromMs: 0, phase: 'OPEN' }, new Date()); // prettier-ignore
    expect((await store.words(ref)).map((w) => [w.voice, w.source])).toEqual([
      ['professional', 'PROFESSIONAL'],
      ['other-1', 'MODEL'],
    ]);
  });
});
