import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { HeadObjectCommand } from '@aws-sdk/client-s3';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { FinalPassStore } from '../../src/modules/assistant/application/final-pass.port';
import { FinalPassService } from '../../src/modules/assistant/application/final-pass.service';
import { ListeningAudioService } from '../../src/modules/assistant/application/listening-audio.service';
import {
  FINAL_PASS_CHUNK_MS,
  type TimedWord,
} from '../../src/modules/assistant/domain/final-pass';
import { AudioChunker } from '../../src/modules/assistant/domain/listening-audio';
import { ConversationService } from '../../src/modules/assistant/application/conversation.service';
import { ClinicaAiFinalPass } from '../../src/modules/assistant/infrastructure/clinica-ai.final-pass';
import { PrismaFinalPassStore } from '../../src/modules/assistant/infrastructure/prisma-final-pass.store';
import { PrismaListeningAudioStore } from '../../src/modules/assistant/infrastructure/prisma-listening-audio.store';
import { S3ListeningAudioVault } from '../../src/modules/assistant/infrastructure/s3-listening-audio.vault';
import { PrismaRecordingAuthorization } from '../../src/shared/infrastructure/clinical/prisma-recording-authorization';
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
 * ADR-014 E4a end to end: the final pass driven over the temporary audio in
 * a real MinIO, its words and progress in PostgreSQL, and `clinica-ai`'s
 * `POST /v1/speech/final-pass` answered by a double over HTTP that follows
 * its contract (CAI-036, CAI-038): it confirms what is heard up to 1.5 s
 * before the end of the audio —all of it when final—, one word a second,
 * and asks the next request from 3 s before what it confirmed.
 */
const db = useDatabase();
const minio = useMinio();
const SECRET = 'f'.repeat(64);

interface Asked {
  audioStartMs: number;
  audioMs: number;
  confirmedUntilMs: number;
  context: string;
  lastWords: TimedWord[];
  final: boolean;
  voices?: { sessionId: string; voiceprint?: number[]; model?: string };
}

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
  /** AS-591. The sessions whose voices were asked to go. */
  forgotten: [] as string[],
  /** AS-589. Whether layer C answers who said each word. */
  voices: false,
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
      // AS-591 (CAI-046). The voices of a session go: 204 either way.
      if (request.method === 'DELETE') {
        double.forgotten.push(request.url ?? '');
        response.writeHead(204).end();
        return;
      }
      if (double.down) {
        response.writeHead(503).end();
        return;
      }
      const ask = JSON.parse(body) as Omit<Asked, 'audioMs'> & { audio: string }; // prettier-ignore
      const audioMs = Buffer.from(ask.audio, 'base64').length / 32;
      double.asked.push({ ...ask, audioMs });
      // CAI-036: its 422s, before hearing anything.
      if (
        ask.audioStartMs > ask.confirmedUntilMs ||
        (ask.audioStartMs < ask.confirmedUntilMs && ask.lastWords.length === 0)
      ) {
        response.writeHead(422).end();
        return;
      }
      const end = ask.audioStartMs + audioMs;
      const upTo = ask.final ? end : Math.max(ask.confirmedUntilMs, end - 1_500); // prettier-ignore
      const words: TimedWord[] = [];
      for (
        let s = Math.max(
          double.silentUntil,
          Math.ceil(ask.confirmedUntilMs / 1_000) * 1_000,
        );
        s + 500 < upTo;
        s += 1_000
      ) {
        // prettier-ignore
        words.push({ text: `w${s}`, startMs: s, endMs: s + 500, ...(double.voices && ask.voices ? { voice: 'profesional' } : {}) });
      }
      // A stretch with nothing said still moves what is confirmed (CAI-037).
      const confirmed = words.at(-1)?.endMs ?? upTo;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          words,
          tail: [],
          confirmedUntilMs: confirmed,
          resumeFromMs: Math.max(ask.audioStartMs, confirmed - 3_000),
          // AS-589 (CAI-042). Layer C on: who said each word.
          ...(double.voices && ask.voices
            ? { voices: { available: true, fromMs: 0, found: 1, professional: true }, voiceChanges: [] } // prettier-ignore
            : {}),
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
  it('AS-582 AS-583 AS-584: a listening of 40 s is asked every 5 s, and at the stop its last words are kept and its audio goes', async () => {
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

    // One for each chunk, and the closing one.
    expect(double.asked).toHaveLength(9);
    expect(double.asked.slice(0, 8).every((a) => !a.final)).toBe(true);
    expect(double.asked[8]).toMatchObject({ final: true, audioMs: 40_000 - double.asked[8]!.audioStartMs }); // prettier-ignore
    // Each request from where the one before said, with what it confirmed.
    for (let i = 1; i < double.asked.length; i++) {
      const before = double.asked[i - 1]!;
      const ask = double.asked[i]!;
      expect(ask.confirmedUntilMs).toBeGreaterThanOrEqual(before.confirmedUntilMs); // prettier-ignore
      expect(ask.lastWords.at(-1)?.endMs ?? 0).toBe(ask.confirmedUntilMs);
    }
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
    await listen(api, attention.encounterId, attention.userId, 0, 10_000);
    const kept = await wordsOf(api.prisma, attention.encounterId);
    expect(kept.length).toBeGreaterThan(0);
    double.asked = [];

    await attention.revoke();
    await listen(api, attention.encounterId, attention.userId, 10_000, 15_000);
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
    labelSpan: store.labelSpan.bind(store),
    labelTurn: store.labelTurn.bind(store),
    lastWords: store.lastWords.bind(store),
    owed: store.owed.bind(store),
    subject: store.subject.bind(store),
  };
}

describe('the final pass with who said each word (ADR-014 E4b)', () => {
  it('AS-589 AS-593: with layer C on, every word keeps its voice, and the screen gets one turn of the professional, complete', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    double.voices = true;
    try {
      await listen(api, attention.encounterId, attention.userId, 0, 10_000);
      api.listening.close(attention.encounterId, 10_000, attention.userId);
      await api.finalPass.drain();
    } finally {
      double.voices = false;
    }

    const rows = await api.prisma.transcriptWord.findMany({
      where: { encounterId: attention.encounterId },
      select: { speaker: true, speakerSource: true },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.speaker === 'professional' && r.speakerSource === 'MODEL')).toBe(true); // prettier-ignore

    const conversation = new ConversationService(
      'CONSULTATION',
      { transcript: () => Promise.resolve([]) },
      new PrismaFinalPassStore(api.prisma as PrismaService),
      true,
    );
    const final = await conversation.final(attention.encounterId, { open: false }); // prettier-ignore
    expect(final).toMatchObject({ state: 'complete', reason: null, confirmedUntilMs: 10_000, voices: 'available' }); // prettier-ignore
    expect(final?.turns.map((t) => t.voice)).toEqual(['professional']);
    expect(final?.turns[0]?.text.split(' ')).toHaveLength(rows.length);
  });

  it('AS-589 AS-593: with layer C off there, the words say nobody and the voices are unavailable', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    await listen(api, attention.encounterId, attention.userId, 0, 5_000);
    const rows = await api.prisma.transcriptWord.findMany({
      where: { encounterId: attention.encounterId },
      select: { speaker: true },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.speaker === null)).toBe(true);
    expect(
      await api.prisma.listeningFinalPass.findFirst({ where: { encounterId: attention.encounterId } }), // prettier-ignore
    ).toMatchObject({ voicesAvailable: null });
  });

  it('AS-591: revoked, the voices of its session are asked to go', async () => {
    const { bucket, key } = aBucket();
    const api = await aProcess(bucket, key);
    const attention = await anAttention(api.prisma);
    await listen(api, attention.encounterId, attention.userId, 0, 5_000);
    double.forgotten = [];

    await attention.revoke();
    await listen(api, attention.encounterId, attention.userId, 5_000, 10_000);
    await api.audio.drain();
    // Not awaited by the pass: let the request land.
    await new Promise((resolve) => setImmediate(resolve));
    await api.finalPass.drain();

    expect(double.forgotten).toEqual([
      `/v1/speech/final-pass/consultation-${attention.encounterId}`,
    ]);
  });
});
