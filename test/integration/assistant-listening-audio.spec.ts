import { randomBytes, randomUUID } from 'node:crypto';

import { HeadObjectCommand } from '@aws-sdk/client-s3';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import type { ListeningAudioVault } from '../../src/modules/assistant/application/listening-audio.port';
import { ListeningAudioService } from '../../src/modules/assistant/application/listening-audio.service';
import type { ListeningScope } from '../../src/modules/assistant/domain/listening';
import { AudioChunker } from '../../src/modules/assistant/domain/listening-audio';
import { PrismaListeningAudioStore } from '../../src/modules/assistant/infrastructure/prisma-listening-audio.store';
import { S3ListeningAudioVault } from '../../src/modules/assistant/infrastructure/s3-listening-audio.vault';
import { PrismaRecordingAuthorization } from '../../src/modules/privacy/infrastructure/prisma-recording-authorization';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';
import { useMinio } from './setup/minio';

/**
 * ADR-014 E1. The temporary audio of the listening against a real MinIO and
 * PostgreSQL: what is kept is read back by range (AS-575, AS-576), and every
 * erasure removes the object that was there and leaves what is another
 * attention's or the other scope's (AS-577 to AS-580).
 */
const db = useDatabase();
const minio = useMinio();
const HOUR = 3_600_000;

async function anAttention(
  prisma: PrismaClient,
  options: { siteId?: string; authorized?: boolean } = {},
) {
  const siteId = options.siteId ?? (await createSite(prisma)).id;
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  if (options.authorized ?? true) {
    await prisma.patientAuthorization.create({
      data: {
        patientId: patient.id,
        purpose: 'ASSISTANT_RECORDING',
        recordedAt: new Date(),
        recordedBy: practitioner.userId,
      },
    });
  }
  return { encounter, userId: practitioner.userId, siteId };
}

async function closeAttention(prisma: PrismaClient, encounterId: string) {
  const encounter = await prisma.encounter.findUniqueOrThrow({
    where: { id: encounterId },
  });
  await prisma.encounter.update({
    where: { id: encounterId },
    data: {
      status: 'DISCHARGED',
      endedAt: new Date(encounter.startedAt.getTime() + HOUR),
      dischargeCondition: 'ALIVE',
    },
  });
}

async function harness(
  options: { wrap?: (real: ListeningAudioVault) => ListeningAudioVault } = {},
) {
  const prisma = db();
  const { endpoint, accessKeyId, secretAccessKey } = minio();
  const bucket = `audio-${randomUUID()}`;
  const real = new S3ListeningAudioVault({
    endpoint,
    region: 'us-east-1',
    accessKeyId,
    secretAccessKey,
    bucket,
    key: randomBytes(32),
  });
  const clock = { at: Date.now() };
  const service = new ListeningAudioService(
    options.wrap ? options.wrap(real) : real,
    new PrismaListeningAudioStore(prisma as PrismaService),
    () => new Date(clock.at),
    new PrismaRecordingAuthorization(prisma as PrismaService),
  );
  await service.prepare();
  return { prisma, service, bucket, clock };
}

/** `ms` of audio whose bytes say where they are on the clock. */
function pcm(ms: number, from = 0): Buffer {
  const out = Buffer.alloc(ms * 32);
  for (let i = 0; i < out.length; i++) out[i] = (from * 32 + i) % 251;
  return out;
}

/** What the listening would hand over: a continuous run, cut by the chunker. */
async function listen(
  service: ListeningAudioService,
  encounterId: string,
  scope: ListeningScope,
  ms: number,
  actorId: string,
) {
  const chunker = new AudioChunker();
  const chunks = [];
  for (let at = 0; at < ms; at += 100) {
    chunks.push(...chunker.add({ offsetMs: at, pcm: pcm(100, at) }));
  }
  const last = chunker.flush();
  if (last) chunks.push(last);
  for (const chunk of chunks) {
    await service.keep(encounterId, scope, chunk, actorId);
  }
}

async function objectsOf(
  bucket: string,
  encounterId: string,
  scope: ListeningScope,
  starts: number[],
): Promise<boolean[]> {
  return Promise.all(
    starts.map(async (startMs) => {
      try {
        await minio().raw.send(
          new HeadObjectCommand({
            Bucket: bucket,
            Key: `${scope}/${encounterId}/${startMs}`,
          }),
        );
        return true;
      } catch {
        return false;
      }
    }),
  );
}

describe('the temporary audio of the listening (AS-575 to AS-580)', () => {
  it('AS-575 AS-576: 70 s are three chunks in the bucket, read back by range', async () => {
    const { prisma, service, bucket } = await harness();
    const { encounter, userId } = await anAttention(prisma);

    await listen(service, encounter.id, 'CONSULTATION', 70_000, userId);

    expect(
      await objectsOf(
        bucket,
        encounter.id,
        'CONSULTATION',
        [0, 30_000, 60_000],
      ),
    ).toEqual([true, true, true]);
    const frames = await service.read(encounter.id, 'CONSULTATION', 25_000, 65_000); // prettier-ignore
    expect(frames.map((f) => f.offsetMs)).toEqual([25_000, 30_000, 60_000]);
    expect(Buffer.concat(frames.map((f) => f.pcm)).equals(pcm(40_000, 25_000))).toBe(true); // prettier-ignore
    const trail = await prisma.listeningAudioEvent.findMany({
      where: { encounterId: encounter.id },
    });
    expect(trail.map((t) => [t.action, t.audioMs, t.actorId])).toEqual([
      ['STORED', 30_000, userId],
      ['STORED', 30_000, userId],
      ['STORED', 10_000, userId],
    ]);
  });

  it('AS-577 AS-580: stopping removes what was there, and leaves the other scope and another attention', async () => {
    const { prisma, service, bucket } = await harness();
    const one = await anAttention(prisma);
    const two = await anAttention(prisma);
    await listen(service, one.encounter.id, 'CONSULTATION', 35_000, one.userId);
    await listen(service, one.encounter.id, 'PREPARATION', 1_000, one.userId);
    await listen(service, two.encounter.id, 'CONSULTATION', 1_000, two.userId);
    // Positive control: it was there.
    expect(await objectsOf(bucket, one.encounter.id, 'CONSULTATION', [0, 30_000])).toEqual([true, true]); // prettier-ignore

    await service.erase(one.encounter.id, 'CONSULTATION', 'listening-stopped', one.userId); // prettier-ignore

    expect(await objectsOf(bucket, one.encounter.id, 'CONSULTATION', [0, 30_000])).toEqual([false, false]); // prettier-ignore
    expect(await objectsOf(bucket, one.encounter.id, 'PREPARATION', [0])).toEqual([true]); // prettier-ignore
    expect(await objectsOf(bucket, two.encounter.id, 'CONSULTATION', [0])).toEqual([true]); // prettier-ignore
    expect(
      await prisma.listeningAudioChunk.count({
        where: { encounterId: one.encounter.id, scope: 'CONSULTATION' },
      }),
    ).toBe(0);
    const erased = await prisma.listeningAudioEvent.findMany({
      where: { encounterId: one.encounter.id, action: 'ERASED' },
    });
    expect(
      erased.map((e) => [e.scope, e.reason, e.audioMs, e.actorId]),
    ).toEqual([
      ['CONSULTATION', 'listening-stopped', 30_000, one.userId],
      ['CONSULTATION', 'listening-stopped', 5_000, one.userId],
    ]);
  });

  it('AS-579: a bucket that does not answer leaves the chunks pending and unread; the sweep erases them', async () => {
    const down = { on: false };
    const { prisma, service, bucket } = await harness({
      wrap: (real) => ({
        prepare: () => real.prepare(),
        put: (name, audio) => real.put(name, audio),
        get: (name) => real.get(name),
        remove: (names) =>
          down.on ? Promise.reject(new Error('down')) : real.remove(names),
      }),
    });
    const { encounter, userId } = await anAttention(prisma);
    await listen(service, encounter.id, 'CONSULTATION', 1_000, userId);
    down.on = true;

    await service.erase(encounter.id, 'CONSULTATION', 'listening-stopped', userId); // prettier-ignore

    expect(await objectsOf(bucket, encounter.id, 'CONSULTATION', [0])).toEqual([true]); // prettier-ignore
    expect(
      await prisma.listeningAudioChunk.findMany({
        where: { encounterId: encounter.id },
        select: { eraseReason: true },
      }),
    ).toEqual([{ eraseReason: 'listening-stopped' }]);
    expect(await service.read(encounter.id, 'CONSULTATION', 0, 1_000)).toEqual([]); // prettier-ignore

    down.on = false;
    await service.sweep();

    expect(await objectsOf(bucket, encounter.id, 'CONSULTATION', [0])).toEqual([false]); // prettier-ignore
    expect(await prisma.listeningAudioChunk.count({ where: { encounterId: encounter.id } })).toBe(0); // prettier-ignore
  });

  it('AS-578: the sweep erases what is older than 24 h by the application clock, and not what is younger', async () => {
    const { prisma, service, bucket, clock } = await harness();
    const old = await anAttention(prisma);
    const young = await anAttention(prisma);
    await listen(service, old.encounter.id, 'CONSULTATION', 1_000, old.userId);
    clock.at += 23 * HOUR;
    await listen(service, young.encounter.id, 'CONSULTATION', 1_000, young.userId); // prettier-ignore
    clock.at += HOUR + 1;

    await service.sweep();

    expect(await objectsOf(bucket, old.encounter.id, 'CONSULTATION', [0])).toEqual([false]); // prettier-ignore
    expect(await objectsOf(bucket, young.encounter.id, 'CONSULTATION', [0])).toEqual([true]); // prettier-ignore
    const erased = await prisma.listeningAudioEvent.findFirstOrThrow({
      where: { encounterId: old.encounter.id, action: 'ERASED' },
    });
    expect(erased).toMatchObject({ reason: 'expired', actorId: null });
  });

  it('AS-578: the sweep erases the audio of a closed attention and of a patient without the authorization', async () => {
    const { prisma, service, bucket } = await harness();
    const closed = await anAttention(prisma);
    const revoked = await anAttention(prisma, { authorized: false });
    const open = await anAttention(prisma);
    for (const one of [closed, revoked, open]) {
      await listen(service, one.encounter.id, 'PREPARATION', 1_000, one.userId);
    }
    await closeAttention(prisma, closed.encounter.id);

    await service.sweep();

    expect(await objectsOf(bucket, closed.encounter.id, 'PREPARATION', [0])).toEqual([false]); // prettier-ignore
    expect(await objectsOf(bucket, revoked.encounter.id, 'PREPARATION', [0])).toEqual([false]); // prettier-ignore
    // Control: open and authorized, it stays.
    expect(await objectsOf(bucket, open.encounter.id, 'PREPARATION', [0])).toEqual([true]); // prettier-ignore
    const reasons = await prisma.listeningAudioEvent.findMany({
      where: {
        action: 'ERASED',
        encounterId: { in: [closed.encounter.id, revoked.encounter.id] },
      },
      select: { encounterId: true, reason: true },
    });
    expect(reasons).toEqual(
      expect.arrayContaining([
        { encounterId: closed.encounter.id, reason: 'attention-closed' },
        { encounterId: revoked.encounter.id, reason: 'authorization-revoked' },
      ]),
    );
  });

  it('AS-577: erasing a site now takes its closed attentions, not its open ones nor another site', async () => {
    const { prisma, service, bucket } = await harness();
    const here = await anAttention(prisma);
    const openHere = await anAttention(prisma, { siteId: here.siteId });
    const there = await anAttention(prisma);
    for (const one of [here, openHere, there]) {
      await listen(
        service,
        one.encounter.id,
        'CONSULTATION',
        1_000,
        one.userId,
      );
    }
    await closeAttention(prisma, here.encounter.id);
    await closeAttention(prisma, there.encounter.id);
    const admin = await createUser(prisma);

    await service.eraseSite(here.siteId, admin.id);
    await service.drain();

    expect(await objectsOf(bucket, here.encounter.id, 'CONSULTATION', [0])).toEqual([false]); // prettier-ignore
    expect(await objectsOf(bucket, openHere.encounter.id, 'CONSULTATION', [0])).toEqual([true]); // prettier-ignore
    expect(await objectsOf(bucket, there.encounter.id, 'CONSULTATION', [0])).toEqual([true]); // prettier-ignore
    expect(
      await prisma.listeningAudioEvent.findFirstOrThrow({
        where: { encounterId: here.encounter.id, action: 'ERASED' },
      }),
    ).toMatchObject({ reason: 'transcripts-erased', actorId: admin.id });
  });

  it('AS-580: an erasure finished by the sweep is recorded as whoever asked for it', async () => {
    const down = { on: true };
    const { prisma, service } = await harness({
      wrap: (real) => ({
        prepare: () => real.prepare(),
        put: (name, audio) => real.put(name, audio),
        get: (name) => real.get(name),
        remove: (names) =>
          down.on ? Promise.reject(new Error('down')) : real.remove(names),
      }),
    });
    const { encounter, userId } = await anAttention(prisma);
    await listen(service, encounter.id, 'CONSULTATION', 1_000, userId);
    await service.erase(encounter.id, 'CONSULTATION', 'listening-stopped', userId); // prettier-ignore

    down.on = false;
    await service.sweep();

    expect(
      await prisma.listeningAudioEvent.findFirstOrThrow({
        where: { encounterId: encounter.id, action: 'ERASED' },
      }),
    ).toMatchObject({ reason: 'listening-stopped', actorId: userId });
  });

  it('AS-575: what a restart resends over audio already kept is not kept twice', async () => {
    const { prisma, service } = await harness();
    const { encounter, userId } = await anAttention(prisma);
    await listen(service, encounter.id, 'CONSULTATION', 30_000, userId);

    await service.keep(encounter.id, 'CONSULTATION', { startMs: 25_000, endMs: 40_000, pcm: pcm(15_000, 25_000) }, userId); // prettier-ignore

    const rows = await prisma.listeningAudioChunk.findMany({
      where: { encounterId: encounter.id },
      orderBy: { startMs: 'asc' },
      select: { startMs: true, endMs: true },
    });
    expect(rows).toEqual([
      { startMs: 0, endMs: 30_000 },
      { startMs: 30_000, endMs: 40_000 },
    ]);
    const frames = await service.read(encounter.id, 'CONSULTATION', 0, 40_000);
    expect(Buffer.concat(frames.map((f) => f.pcm)).equals(pcm(40_000))).toBe(
      true,
    );
  });
});
