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

/** AS-672. Voices named by the model, word by word in order, as the whole pass would. */
async function voiced(
  prisma: PrismaClient,
  ref: ListeningRef,
  voices: string[],
) {
  for (const [seq, speaker] of voices.entries()) {
    await prisma.transcriptWord.updateMany({ where: { ...ref, seq }, data: { speaker, speakerSource: 'MODEL' } }); // prettier-ignore
  }
}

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

    const textOf = async (listening: ListeningRef) => (await store.words(listening)).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })); // prettier-ignore
    expect(await textOf(ref)).toEqual(timed(1_000));
    expect(await textOf(other)).toEqual(timed(1_000, 6_000));
    expect(await store.progress(ref)).toMatchObject({
      phase: 'DONE',
      confirmedUntilMs: 11_000,
      resumeFromMs: 11_000,
      heardUntilMs: 11_000,
      missing: null,
    });
  });
});

describe('PrismaFinalPassStore: what an ended run did not transcribe (AS-677)', () => {
  it('AS-677: a run revoked with a tail heard and not transcribed keeps that tail as unheard (control: with no tail, nothing)', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    const done: ListeningRef = { encounterId: encounter.id, scope: 'PREPARATION' }; // prettier-ignore
    for (const listening of [ref, done]) {
      await store.heard(listening, 95_000, new Date());
      await store.confirm(listening, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(1_000), { confirmedUntilMs: 60_000, resumeFromMs: 60_000, phase: 'OPEN', unheard: { fromMs: 30_000, toMs: 33_000 } }, new Date()); // prettier-ignore
    }
    // Control: everything heard was transcribed before it ended.
    await store.confirm(done, { confirmedUntilMs: 60_000, resumeFromMs: 60_000 }, words(70_000), { confirmedUntilMs: 95_000, resumeFromMs: 95_000, phase: 'OPEN' }, new Date()); // prettier-ignore

    for (const listening of [ref, done]) {
      await store.end(listening, { missing: 'authorization-revoked', untilMs: 95_000 }, new Date()); // prettier-ignore
    }

    expect((await store.progress(ref))?.unheard).toEqual([
      { fromMs: 30_000, toMs: 33_000 },
      { fromMs: 60_000, toMs: 95_000 },
    ]);
    expect((await store.progress(done))?.unheard).toEqual([{ fromMs: 30_000, toMs: 33_000 }]); // prettier-ignore
    // Ended again, nothing is added twice.
    await store.end(ref, { missing: 'authorization-revoked', untilMs: 95_000 }, new Date()); // prettier-ignore
    expect((await store.progress(ref))?.unheard).toHaveLength(2);
  });

  it('AS-677 AS-588: a discarded run is not unheard: the tail stops where it starts, and a stretch kept inside it is cut', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 40_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(1_000, 22_000), { confirmedUntilMs: 26_000, resumeFromMs: 26_000, phase: 'OPEN', unheard: { fromMs: 8_000, toMs: 12_000 } }, new Date()); // prettier-ignore

    await store.end(ref, { missing: 'listening-discarded', untilMs: 40_000, forgetFromMs: 10_000 }, new Date()); // prettier-ignore

    expect((await store.progress(ref))?.unheard).toEqual([{ fromMs: 8_000, toMs: 10_000 }]); // prettier-ignore
    expect((await store.words(ref)).map((w) => w.text)).toEqual(['w1000']);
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

  it('AS-671: the words are kept without a voice, though one comes with them', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 20_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, [said(0, 'other-1'), said(1_000, null)], { confirmedUntilMs: 1_400, resumeFromMs: 1_400, phase: 'OPEN' }, new Date()); // prettier-ignore

    expect(
      (await store.words(ref)).map((w) => [w.text, w.voice, w.source]),
    ).toEqual([
      ['w0', null, null],
      ['w1000', null, null],
    ]);
  });

  it('AS-671 AS-634: the answer that completes the pass leaves its voices final for the model, never for the professional', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.closing(ref, 2_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0), { confirmedUntilMs: 500, resumeFromMs: 500, phase: 'CLOSING' }, new Date()); // prettier-ignore
    // Control: while it is not DONE, the model may still name a voice.
    await expect(voiced(prisma, ref, ['other-1'])).resolves.toBeUndefined();

    expect(
      await store.confirm(ref, { confirmedUntilMs: 500, resumeFromMs: 500 }, words(1_000), { confirmedUntilMs: 2_000, resumeFromMs: 2_000, phase: 'DONE' }, new Date(), true), // prettier-ignore
    ).toBe(true);
    expect(await store.progress(ref)).toMatchObject({ phase: 'DONE', whole: { state: 'PREPARING', fromMs: 0, untilMs: 2_000 } }); // prettier-ignore

    // DONE: a late change of the model is refused by the table; by hand, still.
    await expect(
      prisma.transcriptWord.updateMany({ where: { encounterId: encounter.id, seq: 0 }, data: { speaker: 'professional' } }), // prettier-ignore
    ).rejects.toThrow(/the voices are final once the pass is done/);
    expect(await store.labelTurn(ref, 0, 'PATIENT')).toBe('labelled');
  });

  it('AS-671: confirming never cuts the voices; only resuming after a completed run does', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 30_000, new Date());
    for (const at of [0, 1_000, 2_000]) {
      await store.confirm(ref, { confirmedUntilMs: at, resumeFromMs: at }, [], { confirmedUntilMs: at + 1_000, resumeFromMs: at + 1_000, phase: 'OPEN' }, new Date()); // prettier-ignore
    }
    expect((await store.progress(ref))?.voiceCuts).toEqual([]);
    await expect(
      prisma.listeningFinalPass.update({ where: { encounterId_scope: ref }, data: { voiceCuts: [0] } }), // prettier-ignore
    ).rejects.toThrow(/listening_final_pass_voice_cuts_positive/);
  });

  it('AS-592 AS-671: a run after a completed pass opens a cut, and the model changes nothing before it', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.closing(ref, 2_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0), { confirmedUntilMs: 2_000, resumeFromMs: 2_000, phase: 'DONE' }, new Date()); // prettier-ignore

    // «Reanudar»: heard again after DONE.
    await store.heard(ref, 8_000, new Date());
    expect(await store.progress(ref)).toMatchObject({ phase: 'OPEN', voiceCuts: [2_000] }); // prettier-ignore
    await store.confirm(ref, { confirmedUntilMs: 2_000, resumeFromMs: 2_000 }, words(3_000), { confirmedUntilMs: 3_400, resumeFromMs: 3_400, phase: 'OPEN' }, new Date()); // prettier-ignore

    // After the cut, the model may still name it (control); before it, the table refuses.
    await expect(
      prisma.transcriptWord.updateMany({ where: { encounterId: encounter.id, seq: 1 }, data: { speaker: 'other-2', speakerSource: 'MODEL' } }), // prettier-ignore
    ).resolves.toEqual({ count: 1 });
    await expect(
      prisma.transcriptWord.updateMany({ where: { encounterId: encounter.id, seq: 0 }, data: { speaker: 'professional' } }), // prettier-ignore
    ).rejects.toThrow(/the voices are final once the pass is done/);
  });

  it('AS-593 AS-596: progress and words are read in one snapshot', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0), { confirmedUntilMs: 400, resumeFromMs: 400, phase: 'OPEN' }, new Date()); // prettier-ignore
    expect(await store.snapshot(ref)).toMatchObject({
      progress: { confirmedUntilMs: 400 },
      words: [{ text: 'w0', voice: null }],
    });
  });

  it('AS-594 D-342: a turn by hand, without its «no-se» words; no turn there, nothing', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    expect(await store.labelTurn(ref, 0, 'PATIENT')).toBe('not-a-turn');
    await store.heard(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0, 500), { confirmedUntilMs: 900, resumeFromMs: 900, phase: 'OPEN' }, new Date()); // prettier-ignore
    await voiced(prisma, ref, ['professional', 'unsure']);

    // AS-683. Inside the turn, not its start: moved, and nothing changes.
    expect(await store.labelTurn(ref, 500, 'PATIENT')).toBe('moved');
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
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0, 500, 1_000), { confirmedUntilMs: 1_400, resumeFromMs: 1_400, phase: 'OPEN' }, new Date()); // prettier-ignore
    await voiced(prisma, ref, ['other-1', 'unsure', 'professional']);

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
});

describe('PrismaFinalPassStore: the proposal of a settled run is marked asked (AS-678)', () => {
  const closed = async (
    store: PrismaFinalPassStore,
    ref: ListeningRef,
    untilMs: number,
    from = 0,
  ) => {
    // prettier-ignore
    await store.closing(ref, untilMs, new Date());
    await store.confirm(ref, { confirmedUntilMs: from, resumeFromMs: from }, words(from + 1_000), { confirmedUntilMs: untilMs, resumeFromMs: untilMs, phase: 'DONE' }, new Date()); // prettier-ignore
  };

  it('AS-678: a run DONE and not marked is owed (control); marked at its end, it is not', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await closed(store, ref, 5_000);

    const owed = (await store.proposalsOwed()).filter((p) => p.encounterId === encounter.id); // prettier-ignore
    expect(owed).toHaveLength(1);
    expect(owed[0]).toMatchObject({ phase: 'DONE', heardUntilMs: 5_000, proposedUntilMs: null }); // prettier-ignore

    await store.proposed(ref, 5_000);

    expect((await store.proposalsOwed()).some((p) => p.encounterId === encounter.id)).toBe(false); // prettier-ignore
    expect(await store.progress(ref)).toMatchObject({ proposedUntilMs: 5_000 });
  });

  it('AS-678: a mark for another end, or for a run not DONE, is not kept', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 4_000, new Date());

    await store.proposed(ref, 4_000);
    expect(await store.progress(ref)).toMatchObject({ proposedUntilMs: null });

    await closed(store, ref, 6_000);
    await store.proposed(ref, 4_000);
    expect(await store.progress(ref)).toMatchObject({ proposedUntilMs: null });
  });

  it('AS-678: a new run of the same listening owes its own proposal again', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'PREPARATION' }; // prettier-ignore
    await closed(store, ref, 5_000);
    await store.proposed(ref, 5_000);

    await store.heard(ref, 9_000, new Date());
    await closed(store, ref, 9_000, 5_000);

    const owed = (await store.proposalsOwed()).filter((p) => p.encounterId === encounter.id); // prettier-ignore
    expect(owed).toEqual([expect.objectContaining({ heardUntilMs: 9_000, proposedUntilMs: 5_000 })]); // prettier-ignore
  });

  it('AS-678: a listening ended without its closing pass (discarded, revoked) is marked in the same write', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await store.heard(ref, 8_000, new Date());

    await store.end(ref, { missing: 'authorization-revoked', untilMs: 9_000 }, new Date()); // prettier-ignore

    expect(await store.progress(ref)).toMatchObject({ phase: 'DONE', heardUntilMs: 9_000, proposedUntilMs: 9_000 }); // prettier-ignore
    expect((await store.proposalsOwed()).some((p) => p.encounterId === encounter.id)).toBe(false); // prettier-ignore
  });

  it('AS-678: the base refuses a mark past what was heard (control: at it, kept)', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
    await closed(store, ref, 5_000);

    await expect(
      prisma.$executeRaw`UPDATE "listening_final_pass" SET "proposed_until_ms" = 5001 WHERE "encounter_id" = ${encounter.id}::uuid`,
    ).rejects.toThrow(/listening_final_pass_proposed_within_heard/);
    await prisma.$executeRaw`UPDATE "listening_final_pass" SET "proposed_until_ms" = 5000 WHERE "encounter_id" = ${encounter.id}::uuid`;
    expect(await store.progress(ref)).toMatchObject({ proposedUntilMs: 5_000 });
  });
});

describe('PrismaFinalPassStore: a turn merged by another correction (AS-683)', () => {
  it('AS-683: the start of a turn that another correction merged answers moved and changes nothing; past every turn, not-a-turn; a start, labelled (control)', async () => {
    const { prisma, store } = setup();
    const { encounter } = await anAttention(prisma);
    const ref: ListeningRef = { encounterId: encounter.id, scope: 'PREPARATION' }; // prettier-ignore
    await store.heard(ref, 5_000, new Date());
    await store.confirm(ref, { confirmedUntilMs: 0, resumeFromMs: 0 }, words(0, 1_000, 2_000), { confirmedUntilMs: 2_400, resumeFromMs: 2_400, phase: 'OPEN' }, new Date()); // prettier-ignore
    await voiced(prisma, ref, ['professional', 'other-1', 'other-1']);

    // Another screen confirms both turns by hand as the professional's: one turn.
    expect(await store.labelTurn(ref, 0, 'PROFESSIONAL')).toBe('labelled');
    expect(await store.labelTurn(ref, 1_000, 'PROFESSIONAL')).toBe('labelled');
    const merged = await store.words(ref);
    expect(merged.map((w) => [w.voice, w.source])).toEqual([
      ['professional', 'PROFESSIONAL'],
      ['professional', 'PROFESSIONAL'],
      ['professional', 'PROFESSIONAL'],
    ]);

    expect(await store.labelTurn(ref, 1_000, 'PATIENT')).toBe('moved');
    expect(await store.words(ref)).toEqual(merged);
    expect(await store.labelTurn(ref, 90_000, 'PATIENT')).toBe('not-a-turn');
    expect(await store.labelTurn(ref, 0, 'PATIENT')).toBe('labelled');
  });
});
