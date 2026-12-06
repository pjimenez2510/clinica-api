import { createHash, randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { SuggestionService } from '../../src/modules/assistant/application/suggestion.service';
import { PrismaNoteDraftStore } from '../../src/modules/assistant/infrastructure/prisma-note-draft.store';
import { PrismaSuggestionStore } from '../../src/modules/assistant/infrastructure/prisma-suggestion.store';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * C2. What the database guarantees about each draft asked for (AS-086,
 * AS-093): one per stretch of the transcript, one in flight per attention, a
 * failure always with its code, and no text in the table (AS-095). Each
 * refusal with its positive control.
 */
const db = useDatabase();

async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  return { encounter, userId: practitioner.userId };
}

/** AS-649. A version as the application makes it: SHA256, in hex. */
const version = (of: string) => createHash('sha256').update(of).digest('hex');

function queued(
  encounterId: string,
  requestedBy: string,
  over: Partial<{ upToMs: number; transcriptVersion: string; source: string | null; unheardMs: number[] }> = {}, // prettier-ignore
) {
  const upToMs = over.upToMs ?? 60_000;
  return {
    encounterId,
    requestedBy,
    upToMs,
    transcriptVersion: version(`transcript up to ${upToMs}`),
    source: 'whole',
    status: 'QUEUED',
    requestedAt: new Date(),
    ...over,
  };
}

describe('note_draft (AS-086)', () => {
  it('AS-086: keeps a queued draft, and a second one of a later stretch once the first is done (positive control)', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const first = await prisma.noteDraft.create({
      data: queued(encounter.id, userId),
    });
    await prisma.noteDraft.update({
      where: { id: first.id },
      data: {
        status: 'FAILED',
        failureCode: 'ASSISTANT_PROVIDER_FAILED',
        startedAt: new Date(),
        finishedAt: new Date(),
      },
    });

    await prisma.noteDraft.create({
      data: queued(encounter.id, userId, { upToMs: 240_000 }),
    });

    expect(
      await prisma.noteDraft.count({ where: { encounterId: encounter.id } }),
    ).toBe(2);
  });

  it('AS-086: refuses a second draft in flight for the same attention', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const other = await anAttention(prisma);
    await prisma.noteDraft.create({ data: queued(encounter.id, userId) });

    // Positive control: another attention may have one in flight at once.
    await prisma.noteDraft.create({
      data: queued(other.encounter.id, other.userId),
    });

    await expect(
      prisma.noteDraft.create({
        data: queued(encounter.id, userId, { upToMs: 240_000 }),
      }),
    ).rejects.toThrow(/note_draft_one_in_flight|Unique constraint/);
  });

  it('AS-649: refuses two drafts of the same version, and keeps two of the same end with other versions (positive control)', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const failed = {
      status: 'FAILED',
      failureCode: 'ASSISTANT_PROVIDER_FAILED',
      startedAt: new Date(),
      finishedAt: new Date(),
    };
    const first = await prisma.noteDraft.create({
      data: queued(encounter.id, userId, { transcriptVersion: version('listening') }), // prettier-ignore
    });
    await prisma.noteDraft.update({ where: { id: first.id }, data: failed });

    // Control: C6 moved edges and kept the end — another version, another draft.
    const whole = await prisma.noteDraft.create({
      data: queued(encounter.id, userId, { transcriptVersion: version('whole') }), // prettier-ignore
    });
    await prisma.noteDraft.update({ where: { id: whole.id }, data: failed });
    expect(
      await prisma.noteDraft.count({ where: { encounterId: encounter.id, upToMs: 60_000 } }), // prettier-ignore
    ).toBe(2);

    await expect(
      prisma.noteDraft.create({
        data: queued(encounter.id, userId, { transcriptVersion: version('whole') }), // prettier-ignore
      }),
    ).rejects.toThrow(/note_draft_once_per_version|Unique constraint/);
  });

  it('AS-649: refuses a version that is not a SHA256 in hex and a source that is neither C6 nor the listening', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const other = await anAttention(prisma);

    // Control: a SHA256 and `listening` are kept.
    await prisma.noteDraft.create({
      data: queued(other.encounter.id, other.userId, { source: 'listening' }),
    });

    await expect(
      prisma.noteDraft.create({
        data: queued(encounter.id, userId, { transcriptVersion: 'A'.repeat(64) }), // prettier-ignore
      }),
    ).rejects.toThrow(/note_draft_version_is_sha256/);
    await expect(
      prisma.noteDraft.create({
        data: queued(encounter.id, userId, { source: 'live' }),
      }),
    ).rejects.toThrow(/note_draft_source_known/);
    // AS-649 (clinical review M2). A draft from before it keeps no source.
    const old = await anAttention(prisma);
    await prisma.noteDraft.create({
      data: queued(old.encounter.id, old.userId, { source: null }),
    });
  });

  it('AS-093: refuses a failed draft without its code, and a code on one that did not fail', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const draft = await prisma.noteDraft.create({
      data: queued(encounter.id, userId),
    });

    await expect(
      prisma.noteDraft.update({
        where: { id: draft.id },
        data: { status: 'FAILED', startedAt: new Date(), finishedAt: new Date() }, // prettier-ignore
      }),
    ).rejects.toThrow(/note_draft_failure_has_code/);
    await expect(
      prisma.noteDraft.update({
        where: { id: draft.id },
        data: { failureCode: 'ASSISTANT_PROVIDER_FAILED' },
      }),
    ).rejects.toThrow(/note_draft_failure_has_code/);
  });

  it('AS-086: refuses a done draft without the attempt that wrote it', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const draft = await prisma.noteDraft.create({
      data: queued(encounter.id, userId),
    });

    await expect(
      prisma.noteDraft.update({
        where: { id: draft.id },
        data: { status: 'DONE', startedAt: new Date(), finishedAt: new Date() },
      }),
    ).rejects.toThrow(/note_draft_timeline_coherent/);
  });

  it('AS-086: refuses an unknown state and a stretch that is not positive', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);

    await expect(
      prisma.noteDraft.create({
        data: { ...queued(encounter.id, userId), status: 'WRITING' },
      }),
    ).rejects.toThrow(/note_draft_status_known/);
    await expect(
      prisma.noteDraft.create({
        data: queued(encounter.id, userId, { upToMs: 0 }),
      }),
    ).rejects.toThrow(/note_draft_stretch_positive/);
    // AS-662. The stretches kept with the draft go in pairs; an even count is accepted.
    await expect(
      prisma.noteDraft.create({
        data: queued(encounter.id, userId, { unheardMs: [41_000, 72_000, 80_000] }), // prettier-ignore
      }),
    ).rejects.toThrow(/note_draft_unheard_in_pairs/);
    await expect(
      prisma.noteDraft.create({
        data: queued(encounter.id, userId, { unheardMs: [41_000, 72_000] }),
      }),
    ).resolves.toMatchObject({ unheardMs: [41_000, 72_000] });
  });

  it('AS-095: note_draft has no column that could hold text of the consultation', async () => {
    const prisma = db();
    const columns = await prisma.$queryRaw<
      { column_name: string; data_type: string; length: number | null }[]
    >`
      SELECT column_name, data_type, character_maximum_length AS length
      FROM information_schema.columns
      WHERE table_name = 'note_draft'`;

    expect(columns.length).toBeGreaterThan(0);
    const texts = columns.filter(
      (column) =>
        column.data_type === 'text' ||
        column.data_type === 'jsonb' ||
        (column.data_type === 'character varying' && (column.length ?? 0) > 64),
    );
    expect(texts).toEqual([]);
  });

  it('AS-093 refuses an empty code, a queued draft that started, a running one that finished, and a fourth attempt', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const draft = await prisma.noteDraft.create({ data: queued(encounter.id, userId) }); // prettier-ignore

    await expect(
      prisma.noteDraft.update({ where: { id: draft.id }, data: { status: 'FAILED', failureCode: '', finishedAt: new Date() } }), // prettier-ignore
    ).rejects.toThrow(/note_draft_failure_has_code/);
    await expect(
      prisma.noteDraft.update({ where: { id: draft.id }, data: { startedAt: new Date() } }), // prettier-ignore
    ).rejects.toThrow(/note_draft_timeline_coherent/);
    await expect(
      prisma.noteDraft.update({ where: { id: draft.id }, data: { status: 'RUNNING', startedAt: new Date(), finishedAt: new Date() } }), // prettier-ignore
    ).rejects.toThrow(/note_draft_timeline_coherent/);
    await expect(
      prisma.noteDraft.update({
        where: { id: draft.id },
        data: { attempts: 4 },
      }),
    ).rejects.toThrow(/note_draft_attempts_positive/);
    // Positive control: the same row goes on to run, by the same road.
    await prisma.noteDraft.update({ where: { id: draft.id }, data: { status: 'RUNNING', startedAt: new Date(), attempts: 3 } }); // prettier-ignore
  });

  it('AS-086 AS-093 the store puts a failed stretch back in the queue only under its ceiling and with nothing else in flight', async () => {
    const prisma = db();
    const store = new PrismaNoteDraftStore(prisma as unknown as PrismaService);
    const { encounter, userId } = await anAttention(prisma);
    const at = new Date();
    const first = (await store.queue({ encounterId: encounter.id, upToMs: 60_000, transcriptVersion: version('first'), source: 'whole', requestedBy: userId, at }))!; // prettier-ignore
    await store.start(first.id, 1, at);
    await store.fail(first.id, 1, 'ASSISTANT_PROVIDER_FAILED', at);

    // Positive control: alone, it goes back, one attempt more.
    const again = await store.requeue(first.id, userId, at, 3);
    expect(again).toMatchObject({
      status: 'QUEUED',
      attempts: 2,
      failureCode: null,
    });
    await store.start(first.id, 2, at);
    await store.fail(first.id, 2, 'ASSISTANT_PROVIDER_FAILED', at);

    // Another stretch in flight: the partial unique index refuses, and the store says null.
    const other = await store.queue({ encounterId: encounter.id, upToMs: 240_000, transcriptVersion: version('other'), source: 'whole', requestedBy: userId, at }); // prettier-ignore
    expect(other).not.toBeNull();
    expect(await store.requeue(first.id, userId, at, 3)).toBeNull();

    // At its ceiling it does not go back.
    await store.start(other!.id, 1, at);
    await store.fail(other!.id, 1, 'ASSISTANT_PROVIDER_FAILED', at);
    expect(await store.requeue(first.id, userId, at, 2)).toBeNull();
    expect(await store.doneRunIds(encounter.id)).toEqual([]);
  });

  it('AS-147 AS-093 a cancelled attempt finishing late moves nothing of the one asked again: start, fail and succeed only in their attempt', async () => {
    const prisma = db();
    const store = new PrismaNoteDraftStore(prisma as unknown as PrismaService);
    const { encounter, userId } = await anAttention(prisma);
    const at = new Date();
    const draft = (await store.queue({ encounterId: encounter.id, upToMs: 60_000, transcriptVersion: version('cancelled'), source: 'whole', requestedBy: userId, at }))!; // prettier-ignore
    await store.cancelInFlight(encounter.id, 'ASSISTANT_DRAFT_CANCELLED', at);
    const again = (await store.requeue(draft.id, userId, at, 3))!;
    expect(again).toMatchObject({ status: 'QUEUED', attempts: 2 });

    // The first attempt, cancelled before it started, finishes late.
    expect(await store.start(draft.id, 1, at)).toBe(false);
    await store.fail(draft.id, 1, 'ASSISTANT_DRAFT_CANCELLED', at);
    expect(await store.ofVersion(encounter.id, version('cancelled'))).toMatchObject({ status: 'QUEUED', attempts: 2, failureCode: null }); // prettier-ignore

    // Control: the attempt in force starts, the late one neither fails nor finishes it, and it finishes.
    expect(await store.start(draft.id, 2, at)).toBe(true);
    await store.fail(draft.id, 1, 'ASSISTANT_DRAFT_CANCELLED', at);
    // The attempt that wrote it, as the demonstration script records one.
    const run = await prisma.aiRun.create({
      data: {
        requestId: randomUUID(),
        attempt: 1,
        provider: 'fake',
        model: 'guion-de-demostracion',
        tier: 'quality',
        purpose: 'note-draft',
        promptVersion: 'v1',
        outcome: 'ok',
        costUsd: 0,
        worstCaseUsd: 0,
        priceValidFrom: at,
        latencyMs: 1,
        startedAt: at,
        encounterId: encounter.id,
      },
    });
    expect(await store.succeed(draft.id, 1, run.id, at, [])).toBe(false);
    expect(await store.ofVersion(encounter.id, version('cancelled'))).toMatchObject({ status: 'RUNNING', attempts: 2 }); // prettier-ignore
    expect(
      await store.succeed(draft.id, 2, run.id, at, [
        { startMs: 41_000, endMs: 72_000 },
      ]),
    ).toBe(true);
    expect(await store.ofVersion(encounter.id, version('cancelled'))).toMatchObject({ status: 'DONE', attempts: 2, unheard: [{ startMs: 41_000, endMs: 72_000 }] }); // prettier-ignore
    // AS-090. Only the run that finished it counts for what is shown.
    expect(await store.doneRunIds(encounter.id)).toEqual([run.id]);
  });
});

/** Until another session of this database waits on a row lock (bounded). */
async function waitingOnALock(prisma: PrismaClient) {
  for (let polls = 0; polls < 200; polls += 1) {
    const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if ((row?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('the cancellation never waited on the row');
}

/**
 * AS-685 (D-335 §1). The sections of an attempt and its end, in one
 * transaction: a cancellation that falls between them leaves nothing of that
 * attempt in `ai_suggestion`, not even hidden.
 */
describe('note_draft and ai_suggestion in one transaction (AS-685)', () => {
  const CANCELLED = 'ASSISTANT_DRAFT_CANCELLED';
  const SOURCES = [
    { kind: 'transcript' as const, fromMs: 12_000, toMs: 18_500 },
  ];

  async function aRunningDraft(prisma: PrismaClient) {
    const { encounter, userId } = await anAttention(prisma);
    const store = new PrismaNoteDraftStore(prisma as unknown as PrismaService);
    const suggestions = new SuggestionService(
      new PrismaSuggestionStore(prisma as unknown as PrismaService),
      () => new Date(),
    );
    const at = new Date();
    const draft = (await store.queue({ encounterId: encounter.id, upToMs: 60_000, transcriptVersion: version(`tx ${randomUUID()}`), source: 'whole', requestedBy: userId, at }))!; // prettier-ignore
    expect(await store.start(draft.id, 1, at)).toBe(true);
    const run = await prisma.aiRun.create({
      data: {
        requestId: randomUUID(),
        attempt: 1,
        provider: 'fake',
        model: 'guion-de-demostracion',
        tier: 'quality',
        purpose: 'note-draft',
        promptVersion: 'v1',
        outcome: 'ok',
        costUsd: 0,
        worstCaseUsd: 0,
        priceValidFrom: at,
        latencyMs: 1,
        startedAt: at,
        encounterId: encounter.id,
      },
    });
    const sections = ['motivoConsulta', 'enfermedadActual'].map((section) => ({
      encounterId: encounter.id,
      aiRunId: run.id,
      kind: 'note-section' as const,
      proposal: { draftId: draft.id, section, text: 'Cefalea de tres días' },
      sources: SOURCES,
    }));
    return { encounter, userId, store, suggestions, draft, run, sections, at };
  }

  const keptOf = (prisma: PrismaClient, aiRunId: string) =>
    prisma.aiSuggestion.count({ where: { aiRunId } });

  it('AS-685: without a cancellation, every section and the draft done (positive control)', async () => {
    const prisma = db();
    const { userId, store, suggestions, draft, run, sections, at, encounter } = await aRunningDraft(prisma); // prettier-ignore

    const finished = await store.succeed(
      draft.id,
      1,
      run.id,
      at,
      [],
      (scope) =>
      suggestions.propose(sections, { userId, sites: 'all' }, scope).then(() => undefined), // prettier-ignore
    );

    expect(finished).toBe(true);
    expect(await keptOf(prisma, run.id)).toBe(2);
    expect(await store.ofVersion(encounter.id, draft.transcriptVersion)).toMatchObject({ status: 'DONE', aiRunId: run.id }); // prettier-ignore
    // A cancellation that comes once it finished finds it finished.
    expect(await store.cancelInFlight(encounter.id, CANCELLED, at)).toEqual([]);
    expect(await keptOf(prisma, run.id)).toBe(2);
  });

  it('AS-685: a cancellation between the sections and the end leaves no row of that attempt', async () => {
    const prisma = db();
    const { userId, store, suggestions, draft, run, sections, at, encounter } = await aRunningDraft(prisma); // prettier-ignore

    const finished = await store.succeed(
      draft.id,
      1,
      run.id,
      at,
      [],
      async (scope) => {
        await suggestions.propose(sections, { userId, sites: 'all' }, scope);
        // «Dejar de esperar», the signature or the revocation, from another
        // connection, once the sections are written and before the end.
        const cancelled = await store.cancelInFlight(
          encounter.id,
          CANCELLED,
          at,
        );
        expect(cancelled).toEqual([{ id: draft.id, attempts: 1 }]);
      },
    );

    expect(finished).toBe(false);
    expect(await keptOf(prisma, run.id)).toBe(0);
    expect(await store.ofVersion(encounter.id, draft.transcriptVersion)).toMatchObject({ status: 'FAILED', failureCode: CANCELLED, aiRunId: null }); // prettier-ignore
  });

  it('AS-685: a cancellation that waits for the row being finished finds it finished: every section kept, nothing cancelled', async () => {
    const prisma = db();
    const { userId, store, suggestions, draft, run, sections, at, encounter } = await aRunningDraft(prisma); // prettier-ignore
    let cancelling!: Promise<{ id: string; attempts: number }[]>;

    const finished = await store.succeed(
      draft.id,
      1,
      run.id,
      at,
      [],
      async (scope) => {
        await suggestions.propose(sections, { userId, sites: 'all' }, scope);
        // The row held as the end holds it, so the cancellation from another
        // connection waits for this transaction instead of passing before it.
        const tx = scope as unknown as PrismaClient;
        await tx.$queryRaw`SELECT id FROM note_draft WHERE id = ${draft.id}::uuid FOR UPDATE`;
        cancelling = store.cancelInFlight(encounter.id, CANCELLED, at);
        await waitingOnALock(prisma);
      },
    );

    expect(finished).toBe(true);
    expect(await cancelling).toEqual([]);
    expect(await keptOf(prisma, run.id)).toBe(2);
    expect(await store.ofVersion(encounter.id, draft.transcriptVersion)).toMatchObject({ status: 'DONE' }); // prettier-ignore
  });

  it('AS-685: a refusal inside the transaction (the authorization revoked) keeps no section and does not end the draft', async () => {
    const prisma = db();
    const { userId, store, suggestions, draft, run, sections, at, encounter } = await aRunningDraft(prisma); // prettier-ignore

    await expect(
      store.succeed(draft.id, 1, run.id, at, [], async (scope) => {
        await suggestions.propose(sections, { userId, sites: 'all' }, scope);
        throw new Error('revoked');
      }),
    ).rejects.toThrow('revoked');

    expect(await keptOf(prisma, run.id)).toBe(0);
    expect(await store.ofVersion(encounter.id, draft.transcriptVersion)).toMatchObject({ status: 'RUNNING' }); // prettier-ignore
  });
});
