import { describe, expect, it } from 'vitest';

import type { ListeningRef } from '../../src/modules/assistant/application/final-pass.port';
import type { VoicedWord } from '../../src/modules/assistant/domain/final-pass';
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
 * AS-634 to AS-637 (D-413) and AS-672 (D-423 B) against PostgreSQL: a
 * completed run waits for its whole pass in the same transaction, its words
 * are given their voices in one —only while they are still the ones named,
 * what was said by hand carried over—, the table keeps its state coherent, and a
 * word is not added to a run already done unless it is being replaced. Each
 * refusal with its positive control.
 */
const db = useDatabase();

async function setup() {
  const prisma = db();
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  const ref: ListeningRef = { encounterId: encounter.id, scope: 'CONSULTATION' }; // prettier-ignore
  return { prisma, store: new PrismaFinalPassStore(prisma as PrismaService), ref }; // prettier-ignore
}

const said = (voice: VoicedWord['voice'], ...at: number[]): VoicedWord[] =>
  at.map((ms) => ({ text: `w${ms}`, startMs: ms, endMs: ms + 400, voice }));

/** A run heard up to `untilMs` and closed whole by the final pass. */
async function closedRun(
  store: PrismaFinalPassStore,
  ref: ListeningRef,
  untilMs: number,
  words: VoicedWord[],
  whole = true,
) {
  await store.heard(ref, untilMs, new Date());
  await store.closing(ref, untilMs, new Date());
  const at = (await store.progress(ref))!;
  // AS-671: the final pass keeps the words without a voice.
  const heard = words.map(({ text, startMs, endMs }) => ({ text, startMs, endMs })); // prettier-ignore
  expect(
    await store.confirm(ref, { confirmedUntilMs: at.confirmedUntilMs, resumeFromMs: at.resumeFromMs }, heard, { confirmedUntilMs: untilMs, resumeFromMs: untilMs, phase: 'DONE' }, new Date(), whole), // prettier-ignore
  ).toBe(true);
}

describe('the whole pass of a run (AS-634, AS-635)', () => {
  it('AS-634: a run completed without a reason waits PREPARING over the run, in the same transaction', async () => {
    const { store, ref } = await setup();
    await closedRun(store, ref, 10_000, said('professional', 1_000, 2_000));

    expect((await store.progress(ref))!.whole).toEqual({
      state: 'PREPARING',
      reason: null,
      fromMs: 0,
      untilMs: 10_000,
    });
    expect(await store.wholeOwed()).toEqual([ref]);
    // AS-637. Its audio is not the retry's to erase.
    expect((await store.owed()).filter((o) => o.encounterId === ref.encounterId)).toEqual([]); // prettier-ignore
  });

  it('AS-634: with the switch off nothing is asked (control), and a resumed run begins where the last ended', async () => {
    const { store, ref } = await setup();
    await closedRun(store, ref, 10_000, said(null, 1_000), false);
    expect((await store.progress(ref))!.whole).toBeNull();

    await store.heard(ref, 14_000, new Date());
    expect((await store.progress(ref))!.runFromMs).toBe(10_000);
  });

  it('AS-635: replaces the words of the run only, carries what was said by hand, and READY', async () => {
    const { prisma, store, ref } = await setup();
    await closedRun(store, ref, 10_000, said('professional', 1_000));
    await store.replaceRun(ref, { fromMs: 0, untilMs: 10_000 }, said('professional', 1_000), new Date()); // prettier-ignore
    // A second run: the voice of one of its words corrected by hand.
    await closedRun(store, ref, 20_000, said(null, 12_000, 13_000, 15_000));
    await prisma.$executeRaw`UPDATE "transcript_word" SET "speaker" = 'professional', "speaker_source" = 'PROFESSIONAL' WHERE "encounter_id" = ${ref.encounterId}::uuid AND "start_ms" = 13000`; // prettier-ignore

    // AS-672: the same words, each with its voice.
    const answer = [...said('other-1', 12_000, 13_000), ...said('unsure', 15_000)]; // prettier-ignore
    expect(await store.replaceRun(ref, { fromMs: 10_000, untilMs: 20_000 }, answer, new Date())).toBe('replaced'); // prettier-ignore

    const kept = await prisma.transcriptWord.findMany({ where: ref, orderBy: { seq: 'asc' } }); // prettier-ignore
    expect(kept.map((w) => [w.text, w.speaker, w.speakerSource])).toEqual([
      ['w1000', 'professional', 'MODEL'], // the first run stays
      ['w12000', 'other-1', 'MODEL'],
      ['w13000', 'professional', 'PROFESSIONAL'], // said by hand, carried over
      ['w15000', 'unsure', 'MODEL'],
    ]);
    expect(kept.map((w) => w.seq)).toEqual([...kept.map((w) => w.seq)].sort((a, b) => a - b)); // prettier-ignore
    expect((await store.progress(ref))!.whole?.state).toBe('READY');
    expect(await store.wholeOwed()).toEqual([]);
  });

  it('AS-635, AS-637: a run heard again, or no longer the one asked, is not replaced', async () => {
    const { prisma, store, ref } = await setup();
    await closedRun(store, ref, 10_000, said(null, 1_000));
    await store.heard(ref, 12_000, new Date()); // resumed meanwhile

    expect(await store.replaceRun(ref, { fromMs: 0, untilMs: 10_000 }, said('other-1', 1_000), new Date())).toBe('moved'); // prettier-ignore
    expect(await prisma.transcriptWord.count({ where: ref })).toBe(1);
  });

  it('AS-635: an attention that no longer takes content is not replaced (control: open, it is)', async () => {
    const open = await setup();
    const closed = await setup();
    for (const { store, ref } of [open, closed]) await closedRun(store, ref, 10_000, said(null, 1_000)); // prettier-ignore
    const { startedAt } = await closed.prisma.encounter.findUniqueOrThrow({ where: { id: closed.ref.encounterId } }); // prettier-ignore
    await closed.prisma.encounter.update({ where: { id: closed.ref.encounterId }, data: { status: 'DISCHARGED', endedAt: new Date(startedAt.getTime() + 3_600_000), dischargeCondition: 'ALIVE' } }); // prettier-ignore

    expect(await open.store.replaceRun(open.ref, { fromMs: 0, untilMs: 10_000 }, said('other-1', 1_000), new Date())).toBe('replaced'); // prettier-ignore
    expect(await closed.store.replaceRun(closed.ref, { fromMs: 0, untilMs: 10_000 }, said('other-1', 1_000), new Date())).toBe('moved'); // prettier-ignore
  });

  it.each([
    ['another word', [{ ...said('other-1', 1_000)[0]!, text: 'x' }, ...said('other-1', 2_000)]], // prettier-ignore
    ['a word moved in time', [{ ...said('other-1', 1_000)[0]!, endMs: 1_500 }, ...said('other-1', 2_000)]], // prettier-ignore
    ['a word missing', said('other-1', 1_000)],
    ['a word more', said('other-1', 1_000, 2_000, 3_000)],
    ['no words', []],
  ])(
    'AS-672: an answer with %s than the run kept replaces nothing (control: the same words, it does)',
    async (_, answer) => {
      // prettier-ignore
      const changed = await setup();
      const same = await setup();
      for (const { store, ref } of [changed, same]) await closedRun(store, ref, 10_000, said(null, 1_000, 2_000)); // prettier-ignore

      expect(await changed.store.replaceRun(changed.ref, { fromMs: 0, untilMs: 10_000 }, answer, new Date())).toBe('moved'); // prettier-ignore
      const kept = await changed.prisma.transcriptWord.findMany({ where: changed.ref, orderBy: { seq: 'asc' } }); // prettier-ignore
      expect(kept.map((w) => [w.text, w.endMs, w.speaker])).toEqual([['w1000', 1_400, null], ['w2000', 2_400, null]]); // prettier-ignore
      expect((await changed.store.progress(changed.ref))!.whole?.state).toBe('PREPARING'); // prettier-ignore

      expect(await same.store.replaceRun(same.ref, { fromMs: 0, untilMs: 10_000 }, said('other-1', 1_000, 2_000), new Date())).toBe('replaced'); // prettier-ignore
      expect((await same.store.progress(same.ref))!.whole?.state).toBe('READY');
    },
  );

  it('AS-635, AS-639: waits for a signature or a closing in course, and then replaces nothing', async () => {
    const { prisma, store, ref } = await setup();
    await closedRun(store, ref, 10_000, said(null, 1_000));
    const { startedAt } = await prisma.encounter.findUniqueOrThrow({ where: { id: ref.encounterId } }); // prettier-ignore
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => (locked = resolve));
    // As every writer of the attention: its row locked, then the change.
    const closing = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "encounter" WHERE "id" = ${ref.encounterId}::uuid FOR UPDATE`; // prettier-ignore
        await tx.encounter.update({ where: { id: ref.encounterId }, data: { status: 'DISCHARGED', endedAt: new Date(startedAt.getTime() + 3_600_000), dischargeCondition: 'ALIVE' } }); // prettier-ignore
        locked();
        await released;
      },
      { timeout: 30_000 },
    );
    await holding;

    const replacing = store.replaceRun(ref, { fromMs: 0, untilMs: 10_000 }, said('other-1', 1_000), new Date()); // prettier-ignore
    // The replacement waits on the attention's lock (never ends first).
    let over = false;
    void replacing.finally(() => (over = true));
    const waiting = async () => {
      while (!over) {
        const [row] = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE "wait_event_type" = 'Lock' AND "datname" = current_database()`; // prettier-ignore
        if (row!.n > 0) return 'waiting' as const;
        await new Promise((resolve) => setImmediate(resolve));
      }
      return 'ended' as const;
    };
    expect(await Promise.race([replacing, waiting()])).toBe('waiting');
    release();
    await closing;

    expect(await replacing).toBe('moved');
    expect(await prisma.transcriptWord.count({ where: { ...ref, startMs: 1_000 } })).toBe(1); // prettier-ignore
  });

  it('AS-636: FAILED with its reason, only for the run it is about', async () => {
    const { store, ref } = await setup();
    await closedRun(store, ref, 10_000, said(null, 1_000));
    await store.wholeFailed(ref, 9_000, 'service-unavailable', new Date());
    expect((await store.progress(ref))!.whole?.state).toBe('PREPARING');

    await store.wholeFailed(ref, 10_000, 'service-unavailable', new Date());
    expect((await store.progress(ref))!.whole).toMatchObject({ state: 'FAILED', reason: 'service-unavailable' }); // prettier-ignore
  });
});

describe('a new run starts clean (AS-646, clinical review I1)', () => {
  it("AS-646: the earlier run's reason and finished whole pass are not the new run's; one still PREPARING is kept to fail as resumed", async () => {
    const { store, ref } = await setup();
    await closedRun(store, ref, 10_000, said(null, 1_000));
    await store.wholeFailed(ref, 10_000, 'service-unavailable', new Date());
    await store.heard(ref, 12_000, new Date());
    // The first resumed run ends with a reason (revoked, say).
    await store.closing(ref, 12_000, new Date());
    const at = (await store.progress(ref))!;
    await store.confirm(ref, { confirmedUntilMs: at.confirmedUntilMs, resumeFromMs: at.resumeFromMs }, [], { confirmedUntilMs: 12_000, resumeFromMs: 12_000, phase: 'DONE', missing: 'authorization-revoked' }, new Date(), true); // prettier-ignore
    expect((await store.progress(ref))!.missing).toBe('authorization-revoked');

    await store.heard(ref, 15_000, new Date());

    // What the listening missed stays said (AS-587); the new run's is its own.
    expect(await store.progress(ref)).toMatchObject({ phase: 'OPEN', missing: 'authorization-revoked', runMissing: null, whole: null, runFromMs: 12_000 }); // prettier-ignore
    // Control: closed without a reason, the new run waits for its own C6.
    await closedRun(store, ref, 18_000, said(null, 16_000));
    expect((await store.progress(ref))!.whole).toEqual({ state: 'PREPARING', reason: null, fromMs: 12_000, untilMs: 18_000 }); // prettier-ignore
  });

  it('AS-637: a whole pass still PREPARING when the listening resumes is left to fail as resumed', async () => {
    const { store, ref } = await setup();
    await closedRun(store, ref, 10_000, said(null, 1_000));

    await store.heard(ref, 12_000, new Date());

    expect((await store.progress(ref))!.whole?.state).toBe('PREPARING');
  });
});

describe('listening_final_pass and transcript_word guarantee it (AS-635, AS-636)', () => {
  it('AS-635: no word is added to a run done unless it is being replaced', async () => {
    const { prisma, store, ref } = await setup();
    await closedRun(store, ref, 10_000, said(null, 1_000), false);
    const word = { ...ref, seq: 9, startMs: 2_000, endMs: 2_400, text: 'x', createdAt: new Date() }; // prettier-ignore

    await expect(prisma.transcriptWord.create({ data: word })).rejects.toThrow(/transcript_word_added_while_owed/); // prettier-ignore
    // Control: PREPARING, it is taken.
    await prisma.$executeRaw`UPDATE "listening_final_pass" SET "whole_state" = 'PREPARING', "whole_from_ms" = 0, "whole_until_ms" = 10000 WHERE "encounter_id" = ${ref.encounterId}::uuid`; // prettier-ignore
    await prisma.transcriptWord.create({ data: word });
  });

  it.each([
    ['an unknown state', `"whole_state" = 'DONE', "whole_from_ms" = 0, "whole_until_ms" = 1`, /listening_final_pass_whole_state/], // prettier-ignore
    ['FAILED without why', `"whole_state" = 'FAILED', "whole_from_ms" = 0, "whole_until_ms" = 1`, /listening_final_pass_whole_failed_says_why/], // prettier-ignore
    ['a reason without FAILED (NULL state)', `"whole_reason" = 'revoked'`, /listening_final_pass_whole_failed_says_why/], // prettier-ignore
    ['a reason that is not one', `"whole_state" = 'FAILED', "whole_reason" = 'x', "whole_from_ms" = 0, "whole_until_ms" = 1`, /listening_final_pass_whole_reason/], // prettier-ignore
    ['a state without its run', `"whole_state" = 'READY'`, /listening_final_pass_whole_run/], // prettier-ignore
    ['a run backwards', `"whole_state" = 'READY', "whole_from_ms" = 5, "whole_until_ms" = 1`, /listening_final_pass_whole_run/], // prettier-ignore
  ])('AS-636: refuses %s', async (_, set, constraint) => {
    const { prisma, store, ref } = await setup();
    await store.heard(ref, 10_000, new Date());
    // Control: a coherent FAILED is taken.
    await prisma.$executeRawUnsafe(`UPDATE "listening_final_pass" SET "whole_state" = 'FAILED', "whole_reason" = 'revoked', "whole_from_ms" = 0, "whole_until_ms" = 1 WHERE "encounter_id" = '${ref.encounterId}'`); // prettier-ignore
    await prisma.$executeRawUnsafe(`UPDATE "listening_final_pass" SET "whole_state" = NULL, "whole_reason" = NULL, "whole_from_ms" = NULL, "whole_until_ms" = NULL WHERE "encounter_id" = '${ref.encounterId}'`); // prettier-ignore

    await expect(
      prisma.$executeRawUnsafe(`UPDATE "listening_final_pass" SET ${set} WHERE "encounter_id" = '${ref.encounterId}'`), // prettier-ignore
    ).rejects.toThrow(constraint);
  });

  it('AS-636: the base still takes the retired too-thin (AS-652) as the reason of a FAILED run, and refuses one that is not a reason', async () => {
    const { prisma, store, ref } = await setup();
    await store.heard(ref, 10_000, new Date());
    const failAs = (reason: string) =>
      prisma.$executeRawUnsafe(`UPDATE "listening_final_pass" SET "whole_state" = 'FAILED', "whole_reason" = '${reason}', "whole_from_ms" = 0, "whole_until_ms" = 1 WHERE "encounter_id" = '${ref.encounterId}'`); // prettier-ignore

    await expect(failAs('too-thin')).resolves.toBe(1);
    await expect(failAs('too-short')).rejects.toThrow(/listening_final_pass_whole_reason/); // prettier-ignore
  });
});
