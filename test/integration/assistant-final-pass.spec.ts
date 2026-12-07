import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { HeadObjectCommand } from '@aws-sdk/client-s3';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { FinalPassStore } from '../../src/modules/listening/application/final-pass.port';
import { FinalPassService } from '../../src/modules/listening/application/final-pass.service';
import { ListeningAudioService } from '../../src/modules/listening/application/listening-audio.service';
import { FINAL_PASS_CHUNK_MS } from '../../src/modules/listening/domain/final-pass';
import { type TimedWord } from '../../src/shared/listening/transcript';
import { AudioChunker } from '../../src/modules/listening/domain/listening-audio';
import { ConversationService } from '../../src/modules/listening/application/conversation.service';
import { ClinicaAiFinalPass } from '../../src/modules/listening/infrastructure/clinica-ai.final-pass';
import { PrismaFinalPassStore } from '../../src/modules/listening/infrastructure/prisma-final-pass.store';
import { PrismaListeningAudioStore } from '../../src/modules/listening/infrastructure/prisma-listening-audio.store';
import { S3ListeningAudioVault } from '../../src/modules/listening/infrastructure/s3-listening-audio.vault';
import { PrismaRecordingAuthorization } from '../../src/modules/privacy/infrastructure/prisma-recording-authorization';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { useMinio } from './setup/minio';

/**
 * ADR-014 E4a end to end, by stretches (ADR-017 annex): the final pass driven
 * over the temporary audio in a real MinIO, its words and progress in
 * PostgreSQL, and `clinica-ai`'s `POST /v1/speech/final-pass` answered by a
 * double over HTTP that follows its contract (CAI-061): while listening it
 * closes a stretch once a minute of audio is there —one word a second— and
 * says to ask again a minute later; at the close it hears all that is left.
 */
const db = useDatabase();
const minio = useMinio();
const SECRET = 'f'.repeat(64);

interface Asked {
  audioStartMs: number;
  audioMs: number;
  confirmedUntilMs: number;
  final: boolean;
}

/** CAI-059: the stretch the double closes, and when it says to ask again. */
const STRETCH_MS = 60_000;

/** The double of clinica-ai, and what it was asked. */
const double = {
  server: null as Server | null,
  url: '',
  asked: [] as Asked[],
  down: false,
  /** Nothing is said before this instant of the clock. */
  silentUntil: 0,
  /** While set, answers wait for it: a request in course. */
  gate: null as Promise<void> | null,
  waiting: 0,
};

beforeAll(async () => {
  double.server = createServer((request, response) => {
    let body = '';
    request.on('data', (part: Buffer) => (body += part.toString()));
    request.on('end', () => {
      const gate = double.gate;
      if (gate) double.waiting++;
      void (gate ?? Promise.resolve()).then(() => {
        if (gate) double.waiting--;
        answer();
      });
    });
    const answer = () => {
      if (request.headers.authorization !== `Bearer ${SECRET}`) {
        response.writeHead(401).end();
        return;
      }
      if (double.down) {
        response.writeHead(503).end();
        return;
      }
      const { audio, ...ask } = JSON.parse(body) as Omit<Asked, 'audioMs'> & { audio: string }; // prettier-ignore
      const audioMs = Buffer.from(audio, 'base64').length / 32;
      double.asked.push({ ...ask, audioMs });
      // CAI-061: its 422, before hearing anything.
      if (ask.audioStartMs !== ask.confirmedUntilMs) {
        response.writeHead(422).end();
        return;
      }
      const end = ask.audioStartMs + audioMs;
      const closes = ask.audioStartMs + STRETCH_MS;
      const upTo = ask.final ? end : end >= closes ? closes : ask.confirmedUntilMs; // prettier-ignore
      const words: TimedWord[] = [];
      for (
        let s = Math.max(
          double.silentUntil,
          Math.ceil(ask.confirmedUntilMs / 1_000) * 1_000,
        );
        s + 500 < upTo;
        s += 1_000
      ) {
        words.push({ text: `w${s}`, startMs: s, endMs: s + 500 });
      }
      // A stretch with nothing said still moves what is confirmed (CAI-037).
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          words,
          confirmedUntilMs: upTo,
          resumeFromMs: upTo,
          nextAtMs: upTo + STRETCH_MS,
        }),
      );
    };
  });
  await new Promise<void>((resolve) => double.server!.listen(0, '127.0.0.1', resolve)); // prettier-ignore
  double.url = `http://127.0.0.1:${(double.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => double.server?.close(resolve));
});

async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  const authorization = await prisma.patientAuthorization.create({
    data: {
      patientId: patient.id,
      purpose: 'ASSISTANT_RECORDING',
      recordedAt: new Date(),
      recordedBy: practitioner.userId,
    },
  });
  return {
    encounterId: encounter.id,
    userId: practitioner.userId,
    revoke: () =>
      prisma.patientAuthorizationRevocation.create({
        data: {
          authorizationId: authorization.id,
          revokedAt: new Date(),
          revokedBy: practitioner.userId,
        },
      }),
  };
}

/** One process of the API: its audio service and its final pass. */
async function aProcess(
  bucket: string,
  key: Buffer,
  options: { store?: (real: FinalPassStore) => FinalPassStore } = {},
) {
  const prisma = db();
  const { endpoint, accessKeyId, secretAccessKey } = minio();
  const authorization = new PrismaRecordingAuthorization(prisma as PrismaService); // prettier-ignore
  const audio = new ListeningAudioService(
    new S3ListeningAudioVault({ endpoint, region: 'us-east-1', accessKeyId, secretAccessKey, bucket, key }), // prettier-ignore
    new PrismaListeningAudioStore(prisma as PrismaService),
    () => new Date(),
    authorization,
  );
  await audio.prepare();
  const real = new PrismaFinalPassStore(prisma as PrismaService);
  const finalPass = new FinalPassService(
    new ClinicaAiFinalPass(double.url, SECRET, 10_000),
    options.store ? options.store(real) : real,
    audio,
    () => new Date(),
    authorization,
  );
  return { prisma, audio, finalPass, listening: finalPass.of('CONSULTATION') };
}

/**
 * What the listening does (AS-575, AS-582): the audio from `fromMs` to
 * `toMs` in chunks of 5 s, each handed to the audio and then told to the
 * final pass, which is let settle after each.
 */
async function listen(
  api: Awaited<ReturnType<typeof aProcess>>,
  encounterId: string,
  userId: string,
  fromMs: number,
  toMs: number,
) {
  const chunker = new AudioChunker(FINAL_PASS_CHUNK_MS);
  const chunks = [];
  for (let at = fromMs; at < toMs; at += 100) {
    chunks.push(...chunker.add({ offsetMs: at, pcm: Buffer.alloc(100 * 32, 7) })); // prettier-ignore
  }
  const last = chunker.flush();
  if (last) chunks.push(last);
  for (const chunk of chunks) {
    await api.audio.keep(encounterId, 'CONSULTATION', chunk, userId);
    api.listening.heard(encounterId, chunk.endMs);
    await api.finalPass.drain();
  }
}

async function wordsOf(prisma: PrismaClient, encounterId: string) {
  const rows = await prisma.transcriptWord.findMany({
    where: { encounterId, scope: 'CONSULTATION' },
    orderBy: { seq: 'asc' },
    select: { text: true },
  });
  return rows.map((row) => row.text);
}

const everySecond = (toMs: number) =>
  Array.from({ length: toMs / 1_000 }, (_, s) => `w${s * 1_000}`);

async function objectThere(bucket: string, key: string): Promise<boolean> {
  try {
    await minio().raw.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch {
    return false;
  }
}

function aBucket() {
  return { bucket: `audio-${randomUUID()}`, key: randomBytes(32) };
}

describe('the final pass driven by the API (ADR-014 E4a)', () => {
  it('AS-670 AS-583 AS-584: a listening of 40 s is asked once, when it starts, and at the stop all its words are kept and its audio goes', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    const other = await anAttention(api.prisma);
    double.asked = [];
    await listen(api, other.encounterId, other.userId, 0, 5_000);
    double.asked = [];

    await listen(api, attention.encounterId, attention.userId, 0, 40_000);
    api.listening.close(attention.encounterId, 40_000, attention.userId);
    await api.finalPass.drain();
    await api.audio.drain();

    // The first chunk, told to ask again at a minute; and the closing one.
    expect(double.asked).toEqual([
      { audioStartMs: 0, audioMs: 5_000, confirmedUntilMs: 0, final: false },
      { audioStartMs: 0, audioMs: 40_000, confirmedUntilMs: 0, final: true },
    ]);
    expect(await wordsOf(api.prisma, attention.encounterId)).toEqual(everySecond(40_000)); // prettier-ignore
    expect(
      await api.prisma.listeningFinalPass.findUnique({
        where: { encounterId_scope: { encounterId: attention.encounterId, scope: 'CONSULTATION' } }, // prettier-ignore
      }),
    ).toMatchObject({ phase: 'DONE', confirmedUntilMs: 40_000, missingReason: null }); // prettier-ignore
    expect(await objectThere(bucket, `CONSULTATION/${attention.encounterId}/0`)).toBe(false); // prettier-ignore
    expect(
      await api.prisma.listeningAudioEvent.count({
        where: { encounterId: attention.encounterId, action: 'ERASED', reason: 'transcript-final', actorId: attention.userId }, // prettier-ignore
      }),
    ).toBe(8);
    // Control: the other attention's audio is still there, and its words.
    expect(await objectThere(bucket, `CONSULTATION/${other.encounterId}/0`)).toBe(true); // prettier-ignore
  });

  it('AS-670: a listening of 130 s is asked when it starts, at each minute it was told, and at the stop, each time from what is confirmed', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    double.asked = [];

    await listen(api, attention.encounterId, attention.userId, 0, 130_000);
    api.listening.close(attention.encounterId, 130_000, attention.userId);
    await api.finalPass.drain();
    await api.audio.drain();

    expect(double.asked).toEqual([
      { audioStartMs: 0, audioMs: 5_000, confirmedUntilMs: 0, final: false },
      { audioStartMs: 0, audioMs: 60_000, confirmedUntilMs: 0, final: false },
      { audioStartMs: 60_000, audioMs: 60_000, confirmedUntilMs: 60_000, final: false }, // prettier-ignore
      { audioStartMs: 120_000, audioMs: 10_000, confirmedUntilMs: 120_000, final: true }, // prettier-ignore
    ]);
    expect(await wordsOf(api.prisma, attention.encounterId)).toEqual(everySecond(130_000)); // prettier-ignore
    // Control: a stretch heard while listening already let its audio go.
    expect(await objectThere(bucket, `CONSULTATION/${attention.encounterId}/0`)).toBe(false); // prettier-ignore
  });

  it('AS-582: a listening that starts in silence loses nothing said after it', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    double.silentUntil = 20_000;
    try {
      await listen(api, attention.encounterId, attention.userId, 0, 40_000);
      api.listening.close(attention.encounterId, 40_000, attention.userId);
      await api.finalPass.drain();
    } finally {
      double.silentUntil = 0;
    }

    expect(await wordsOf(api.prisma, attention.encounterId)).toEqual(everySecond(40_000).slice(20)); // prettier-ignore
    expect(
      (await api.prisma.listeningFinalPass.findFirst({ where: { encounterId: attention.encounterId } }))?.missingReason, // prettier-ignore
    ).toBeNull();
  });

  it('AS-585 AS-584: the API restarted halfway, and a write lost after clinica-ai answered: nothing twice, nothing lost', async () => {
    const { bucket, key } = aBucket();
    const first = await aProcess(bucket, key);
    const attention = await anAttention(first.prisma);
    await listen(first, attention.encounterId, attention.userId, 0, 20_000);

    // The next process: its first write fails after clinica-ai answered.
    let lose = 1;
    const second = await aProcess(bucket, key, {
      store: (real) => ({
        ...bind(real),
        confirm: (...args: Parameters<FinalPassStore['confirm']>) =>
          lose-- > 0
            ? Promise.reject(new Error('the database went away'))
            : real.confirm(...args),
      }),
    });
    await listen(second, attention.encounterId, attention.userId, 20_000, 30_000); // prettier-ignore
    // Stopped, and the API went down before the closing was asked.
    await second.prisma.listeningSession.create({
      data: { encounterId: attention.encounterId, scope: 'CONSULTATION', state: 'STOPPED', offsetMs: 30_000, device: 'test', startedBy: attention.userId, startedAt: new Date(), updatedAt: new Date() }, // prettier-ignore
    });
    const third = await aProcess(bucket, key);
    await third.finalPass.retryOwed();
    await third.audio.drain();

    expect(lose).toBeLessThan(0);
    expect(await wordsOf(third.prisma, attention.encounterId)).toEqual(everySecond(30_000)); // prettier-ignore
    expect(await objectThere(bucket, `CONSULTATION/${attention.encounterId}/25000`)).toBe(false); // prettier-ignore
  });

  it('AS-586: clinica-ai down at the stop: the closing stays owed with the audio, and is kept once it answers', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    await listen(api, attention.encounterId, attention.userId, 0, 10_000);

    double.down = true;
    try {
      api.listening.close(attention.encounterId, 10_000, attention.userId);
      await api.finalPass.drain();
      expect(
        (await api.prisma.listeningFinalPass.findFirst({ where: { encounterId: attention.encounterId } }))?.phase, // prettier-ignore
      ).toBe('CLOSING');
      expect(await objectThere(bucket, `CONSULTATION/${attention.encounterId}/5000`)).toBe(true); // prettier-ignore
    } finally {
      double.down = false;
    }

    await api.finalPass.retryOwed();
    await api.audio.drain();

    expect(await wordsOf(api.prisma, attention.encounterId)).toEqual(everySecond(10_000)); // prettier-ignore
    expect(await objectThere(bucket, `CONSULTATION/${attention.encounterId}/5000`)).toBe(false); // prettier-ignore
  });

  it('AS-587: revoked, nothing more is asked nor kept, and the audio goes', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    await listen(api, attention.encounterId, attention.userId, 0, 65_000);
    const kept = await wordsOf(api.prisma, attention.encounterId);
    expect(kept).toEqual(everySecond(60_000));
    double.asked = [];

    await attention.revoke();
    await listen(api, attention.encounterId, attention.userId, 65_000, 125_000);
    await api.audio.drain();

    expect(double.asked).toEqual([]);
    expect(await wordsOf(api.prisma, attention.encounterId)).toEqual(kept);
    expect(
      await api.prisma.listeningFinalPass.findFirst({ where: { encounterId: attention.encounterId } }), // prettier-ignore
    ).toMatchObject({ phase: 'DONE', missingReason: 'authorization-revoked' });
    expect(await objectThere(bucket, `CONSULTATION/${attention.encounterId}/0`)).toBe(false); // prettier-ignore
  });

  it('AS-584 AS-587: revoked while the closing pass of a stopped listening is in course: its answer keeps nothing and the audio goes', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    await listen(api, attention.encounterId, attention.userId, 0, 10_000);
    const kept = await wordsOf(api.prisma, attention.encounterId);
    let open!: () => void;
    double.gate = new Promise((resolve) => (open = resolve));
    try {
      api.listening.close(attention.encounterId, 10_000, attention.userId);
      await expect.poll(() => double.waiting).toBe(1);
      await attention.revoke();
    } finally {
      double.gate = null;
      open();
    }
    await api.finalPass.drain();
    await api.audio.drain();

    expect(await wordsOf(api.prisma, attention.encounterId)).toEqual(kept);
    expect(
      await api.prisma.listeningFinalPass.findFirst({ where: { encounterId: attention.encounterId } }), // prettier-ignore
    ).toMatchObject({ phase: 'DONE', missingReason: 'authorization-revoked' });
    expect(await objectThere(bucket, `CONSULTATION/${attention.encounterId}/5000`)).toBe(false); // prettier-ignore
  });

  it('AS-587: the audio swept before its closing pass: nothing is asked, and it says `audio-missing`', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    double.down = true;
    try {
      await listen(api, attention.encounterId, attention.userId, 0, 10_000);
    } finally {
      double.down = false;
    }
    await api.audio.erase(attention.encounterId, 'CONSULTATION', 'expired', null); // prettier-ignore
    double.asked = [];

    api.listening.close(attention.encounterId, 10_000, attention.userId);
    await api.finalPass.drain();

    expect(double.asked).toEqual([]);
    expect(await wordsOf(api.prisma, attention.encounterId)).toEqual([]);
    expect(
      await api.prisma.listeningFinalPass.findFirst({ where: { encounterId: attention.encounterId } }), // prettier-ignore
    ).toMatchObject({ phase: 'DONE', confirmedUntilMs: 10_000, missingReason: 'audio-missing' }); // prettier-ignore
  });
});

/** The store's methods, bound, so one can be replaced. */
function bind(store: FinalPassStore): FinalPassStore {
  return {
    progress: store.progress.bind(store),
    heard: store.heard.bind(store),
    closing: store.closing.bind(store),
    confirm: store.confirm.bind(store),
    end: store.end.bind(store),
    starter: store.starter.bind(store),
    words: store.words.bind(store),
    snapshot: store.snapshot.bind(store),
    labelTurn: store.labelTurn.bind(store),
    owed: store.owed.bind(store),
    subject: store.subject.bind(store),
    proposed: store.proposed.bind(store),
    proposalsOwed: store.proposalsOwed.bind(store),
  };
}

describe('the final pass by stretches, without voices (ADR-017 annex)', () => {
  it('AS-671 AS-673: every word is kept without a voice, and without the whole pass the voices are unavailable once stopped', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    const conversation = new ConversationService(
      'CONSULTATION',
      new PrismaFinalPassStore(api.prisma as PrismaService),
    );
    await listen(api, attention.encounterId, attention.userId, 0, 10_000);
    // Control: while it listens, who speaks is still to come.
    expect(await conversation.final(attention.encounterId, { open: true })).toMatchObject({ voices: 'pending' }); // prettier-ignore

    api.listening.close(attention.encounterId, 10_000, attention.userId);
    await api.finalPass.drain();

    const rows = await api.prisma.transcriptWord.findMany({
      where: { encounterId: attention.encounterId },
      select: { speaker: true },
    });
    expect(rows).toHaveLength(10);
    expect(rows.every((r) => r.speaker === null)).toBe(true);
    const final = await conversation.final(attention.encounterId, { open: false }); // prettier-ignore
    expect(final).toMatchObject({ state: 'complete', reason: null, confirmedUntilMs: 10_000, voices: 'unavailable' }); // prettier-ignore
  });
});

describe('the proposal of a settled run survives the API going down (AS-678)', () => {
  it('AS-678: kept settled by a process that went down before telling it, the next process proposes it once at its retry; control: nothing more after', async () => {
    const { bucket, key } = aBucket();
    // The first process keeps the run settled and goes down before it tells
    // anyone: nothing of it proposes (no handler ran).
    const first = await aProcess(bucket, key);
    const attention = await anAttention(first.prisma);
    await listen(first, attention.encounterId, attention.userId, 0, 10_000);
    first.listening.close(attention.encounterId, 10_000, attention.userId);
    await first.finalPass.drain();
    const ref = { encounterId: attention.encounterId, scope: 'CONSULTATION' };
    expect(
      await first.prisma.listeningFinalPass.findUnique({ where: { encounterId_scope: ref } }), // prettier-ignore
    ).toMatchObject({ phase: 'DONE', heardUntilMs: 10_000, proposedUntilMs: null }); // prettier-ignore

    const second = await aProcess(bucket, key);
    const told: [string, string][] = [];
    second.finalPass.onSettled((listening, source) => {
      if (listening.encounterId === attention.encounterId) told.push([listening.scope, source]); // prettier-ignore
    });
    await second.finalPass.retryOwed();
    await second.finalPass.retryOwed();

    expect(told).toEqual([['CONSULTATION', 'listening']]);
    expect(
      await second.prisma.listeningFinalPass.findUnique({ where: { encounterId_scope: ref } }), // prettier-ignore
    ).toMatchObject({ proposedUntilMs: 10_000 });

    const third = await aProcess(bucket, key);
    third.finalPass.onSettled((listening) => {
      if (listening.encounterId === attention.encounterId) told.push(['again', '']); // prettier-ignore
    });
    await third.finalPass.retryOwed();
    expect(told).toHaveLength(1);
  });
});
