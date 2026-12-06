import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * ADR-014 E1. What the database guarantees about the temporary audio of the
 * listening, against PostgreSQL: the index of the chunks (never the audio,
 * AS-053), its pending erasures (AS-579) and the trail that cannot be
 * rewritten (AS-580). Each refusal with its positive control.
 */
const db = useDatabase();
const owner = useOwnerDatabase();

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

function chunk(
  encounterId: string,
  over: Partial<{
    scope: string;
    startMs: number;
    endMs: number;
    eraseReason: string | null;
    eraseRequestedAt: Date | null;
  }> = {},
) {
  return {
    encounterId,
    scope: 'CONSULTATION',
    startMs: 0,
    endMs: 30_000,
    storedAt: new Date(),
    ...over,
  };
}

function event(
  encounterId: string,
  over: Partial<{
    action: string;
    reason: string | null;
    audioMs: number;
  }> = {},
) {
  return {
    encounterId,
    scope: 'CONSULTATION',
    action: 'STORED',
    reason: null,
    audioMs: 30_000,
    occurredAt: new Date(),
    ...over,
  };
}

describe('listening_audio_chunk (AS-575, AS-579)', () => {
  it('AS-575: indexes a chunk once per attention, scope and start', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    await prisma.listeningAudioChunk.create({ data: chunk(encounter.id) });

    // Positive control: the same start in the other scope is another chunk.
    await prisma.listeningAudioChunk.create({
      data: chunk(encounter.id, { scope: 'PREPARATION' }),
    });

    await expect(
      prisma.listeningAudioChunk.create({ data: chunk(encounter.id) }),
    ).rejects.toThrow(
      /listening_audio_chunk_once|listening_audio_chunk_no_overlap|Unique constraint|conflicting key/,
    );
  });

  it.each([
    ['ends where it starts', { startMs: 1_000, endMs: 1_000 }],
    ['starts before the clock', { startMs: -1, endMs: 1_000 }],
    ['lasts more than 30 s', { startMs: 0, endMs: 30_001 }],
  ])('AS-575: refuses a chunk that %s', async (_, span) => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    // Positive control: exactly 30 s is a chunk.
    await prisma.listeningAudioChunk.create({
      data: chunk(encounter.id, { startMs: 60_000, endMs: 90_000 }),
    });

    await expect(
      prisma.listeningAudioChunk.create({ data: chunk(encounter.id, span) }),
    ).rejects.toThrow(/listening_audio_chunk_span/);
  });

  it('AS-575: refuses a scope that is not a listening', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    await expect(
      prisma.listeningAudioChunk.create({
        data: chunk(encounter.id, { scope: 'BILLING' }),
      }),
    ).rejects.toThrow(/listening_audio_chunk_scope/);
  });

  it('AS-579: a pending erasure carries its reason and its instant, together', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    // Positive control: both.
    await prisma.listeningAudioChunk.create({
      data: chunk(encounter.id, {
        eraseReason: 'listening-stopped',
        eraseRequestedAt: new Date(),
      }),
    });

    await expect(
      prisma.listeningAudioChunk.create({
        data: chunk(encounter.id, {
          startMs: 30_000,
          endMs: 31_000,
          eraseReason: 'listening-stopped',
        }),
      }),
    ).rejects.toThrow(/listening_audio_chunk_erasure_whole/);
    await expect(
      prisma.listeningAudioChunk.create({
        data: chunk(encounter.id, {
          startMs: 30_000,
          endMs: 31_000,
          eraseRequestedAt: new Date(),
        }),
      }),
    ).rejects.toThrow(/listening_audio_chunk_erasure_whole/);
  });

  it('AS-579: refuses a reason that is not one of the erasures', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    await expect(
      prisma.listeningAudioChunk.create({
        data: chunk(encounter.id, {
          eraseReason: 'because',
          eraseRequestedAt: new Date(),
        }),
      }),
    ).rejects.toThrow(/listening_audio_chunk_erasure_reason/);
  });
});

describe('listening_audio_chunk keeps the audio once (AS-575, AS-580)', () => {
  it('AS-575: refuses a chunk that overlaps another of the same listening', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    await prisma.listeningAudioChunk.create({
      data: chunk(encounter.id, { startMs: 0, endMs: 30_000 }),
    });

    // Positive controls: right after it, and the same span in the other scope.
    await prisma.listeningAudioChunk.create({
      data: chunk(encounter.id, { startMs: 30_000, endMs: 35_000 }),
    });
    await prisma.listeningAudioChunk.create({
      data: chunk(encounter.id, { scope: 'PREPARATION', startMs: 10_000, endMs: 20_000 }), // prettier-ignore
    });

    await expect(
      prisma.listeningAudioChunk.create({
        data: chunk(encounter.id, { startMs: 25_000, endMs: 40_000 }),
      }),
    ).rejects.toThrow(/listening_audio_chunk_no_overlap|conflicting key/);
  });

  it('AS-580: who asked for an erasure only goes with the erasure', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);

    // Positive control: with its reason.
    await prisma.listeningAudioChunk.create({
      data: {
        ...chunk(encounter.id),
        eraseReason: 'listening-stopped',
        eraseRequestedAt: new Date(),
        eraseRequestedBy: userId,
      },
    });

    await expect(
      prisma.listeningAudioChunk.create({
        data: { ...chunk(encounter.id, { startMs: 30_000, endMs: 31_000 }), eraseRequestedBy: userId }, // prettier-ignore
      }),
    ).rejects.toThrow(/listening_audio_chunk_requester_with_erasure/);
  });
});

describe('listening_audio_event (AS-580)', () => {
  it('AS-580: keeps what was stored and what was erased (positive control)', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);

    await prisma.listeningAudioEvent.create({
      data: { ...event(encounter.id), actorId: userId },
    });
    await prisma.listeningAudioEvent.create({
      data: event(encounter.id, { action: 'ERASED', reason: 'expired' }),
    });

    expect(
      await prisma.listeningAudioEvent.count({
        where: { encounterId: encounter.id },
      }),
    ).toBe(2);
  });

  it('AS-580: an erasure says why, and a storing does not', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    await expect(
      prisma.listeningAudioEvent.create({
        data: event(encounter.id, { action: 'ERASED', reason: null }),
      }),
    ).rejects.toThrow(/listening_audio_event_reason/);
    await expect(
      prisma.listeningAudioEvent.create({
        data: event(encounter.id, { reason: 'expired' }),
      }),
    ).rejects.toThrow(/listening_audio_event_reason/);
    await expect(
      prisma.listeningAudioEvent.create({
        data: event(encounter.id, { action: 'PLAYED' }),
      }),
    ).rejects.toThrow(/listening_audio_event_action/);
  });

  it('AS-580: refuses negative milliseconds and a scope that is not a listening', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    // Positive control: zero milliseconds is a valid erasure of nothing.
    await prisma.listeningAudioEvent.create({
      data: event(encounter.id, { action: 'ERASED', reason: 'expired', audioMs: 0 }), // prettier-ignore
    });

    await expect(
      prisma.listeningAudioEvent.create({
        data: event(encounter.id, { audioMs: -1 }),
      }),
    ).rejects.toThrow(/listening_audio_event_audio_ms/);
    await expect(
      prisma.listeningAudioEvent.create({
        data: { ...event(encounter.id), scope: 'BILLING' },
      }),
    ).rejects.toThrow(/listening_audio_event_scope/);
  });

  it('AS-580: the trail is not changed, deleted nor truncated', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const row = await prisma.listeningAudioEvent.create({
      data: event(encounter.id),
    });

    await expect(
      prisma.listeningAudioEvent.update({
        where: { id: row.id },
        data: { audioMs: 1 },
      }),
    ).rejects.toThrow(/listening_audio_event_is_kept/);
    await expect(
      prisma.listeningAudioEvent.delete({ where: { id: row.id } }),
    ).rejects.toThrow(/listening_audio_event_is_kept/);
    await expect(
      owner().$executeRawUnsafe('TRUNCATE "listening_audio_event"'),
    ).rejects.toThrow(/listening_audio_event_is_kept/);

    // Positive control: the row is still there, as it was.
    expect(
      await prisma.listeningAudioEvent.findUniqueOrThrow({
        where: { id: row.id },
      }),
    ).toMatchObject({ audioMs: 30_000 });
  });
});

describe('the audio is never in the database (AS-053)', () => {
  it('AS-053: no table of the listening, nor of its audio, has a binary column', async () => {
    const prisma = db();
    const tables = [
      'listening_session',
      'transcript_word',
      'listening_audio_chunk',
      'listening_audio_event',
    ];

    const columns = await prisma.$queryRaw<
      { table_name: string; data_type: string }[]
    >`
      SELECT table_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY(${tables})`;

    // Positive control: the query does see every table.
    expect(new Set(columns.map((c) => c.table_name))).toEqual(new Set(tables));
    expect(columns.filter((c) => c.data_type === 'bytea')).toEqual([]);
  });
});
