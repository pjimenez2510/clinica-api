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

const words = (...at: number[]) =>
  at.map((ms) => ({ text: `w${ms}`, startMs: ms, endMs: ms + 400 }));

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
    expect(await store.lastWords(ref, 2)).toEqual(words(1_000, 2_000));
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

    expect(await store.lastWords(ref, 10)).toEqual(words(1_000));
    expect(await store.lastWords(other, 10)).toEqual(words(1_000, 6_000));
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
