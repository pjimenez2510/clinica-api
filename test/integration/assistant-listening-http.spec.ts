import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { ConversationService } from '../../src/modules/listening/application/conversation.service';
import {
  LISTENING_CONVERSATION,
  PREPARATION_LISTENING_CONVERSATION,
} from '../../src/shared/listening/conversation.port';
import {
  FINAL_PASS_STORE,
  LISTENING_FINAL_PASS,
  PREPARATION_LISTENING_FINAL_PASS,
  type FinalPassStore,
  type ListeningFinalPass,
} from '../../src/modules/listening/application/final-pass.port';
import { ListeningAccess } from '../../src/modules/listening/application/listening-access';
import {
  LISTENING_AUDIO,
  PREPARATION_LISTENING_AUDIO,
  type ListeningAudio,
} from '../../src/modules/listening/application/listening-audio.port';
import type { FinalPassMissing } from '../../src/modules/listening/domain/final-pass';
import type { AudioChunk } from '../../src/modules/listening/domain/listening-audio';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { BYTES_PER_MS } from '../../src/modules/listening/domain/listening';
import {
  LISTENING_GATEWAY_OPTIONS,
  LISTENING_PATH,
} from '../../src/modules/listening/infrastructure/listening.gateway';
import { PrismaListeningStore } from '../../src/modules/listening/infrastructure/prisma-listening.store';
import { PrismaTranscriptErasureStore } from '../../src/modules/listening/infrastructure/prisma-transcript-erasure.store';
import { PrismaTranscriptExchangeErasure } from '../../src/modules/ai-gateway/infrastructure/prisma-transcript-exchange-erasure';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import { sayLines, type SaidLine } from '../support/transcript-words';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  authorizeRecording,
  createSite,
  enableAssistant,
} from './setup/fixtures';
import { expectPublicTariffCacheable } from './setup/no-store';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AS-045 to AS-057 by HTTP and over the audio channel, with real sessions,
 * the seed's roles and PostgreSQL. AS-644: nothing is transcribed live; the
 * audio goes to the temporary audio and the final pass, here fakes that
 * record what they were told. The words are the final pass's
 * (`transcript_word`), seeded with `sayLines` where a test reads them.
 */
const PASSWORD = 'el caballo come alfalfa';
const ORIGIN = 'http://localhost:3261';
/** E-031: where each of the six sentences starts, and where the last ends. */
const SENTENCES = [0, 4_100, 10_300, 16_700, 22_300, 28_000];
const END_MS = 32_300;

/** AS-582, AS-583, AS-587. The final pass as the listening tells it. */
class ToldFinalPass implements ListeningFinalPass {
  readonly heardUntil = new Map<string, number>();
  readonly closed: { encounterId: string; untilMs: number; actorId: string | null }[] = []; // prettier-ignore
  readonly ended: { encounterId: string; missing: FinalPassMissing | null; untilMs: number; forgetFromMs?: number }[] = []; // prettier-ignore

  heard(encounterId: string, untilMs: number): void {
    const before = this.heardUntil.get(encounterId) ?? 0;
    this.heardUntil.set(encounterId, Math.max(before, untilMs));
  }

  close(encounterId: string, untilMs: number, actorId: string | null): void {
    this.closed.push({ encounterId, untilMs, actorId });
  }

  end(
    encounterId: string,
    ending: { missing: FinalPassMissing | null; untilMs: number; forgetFromMs?: number }, // prettier-ignore
  ): Promise<void> {
    this.ended.push({ encounterId, ...ending });
    return Promise.resolve();
  }

  reset(): void {
    this.heardUntil.clear();
    this.closed.length = 0;
    this.ended.length = 0;
  }
}

/** AS-575. The temporary audio: the chunks it was handed, without the audio. */
class KeptAudio implements ListeningAudio {
  readonly kept: { encounterId: string; startMs: number; endMs: number }[] = [];

  keep(encounterId: string, chunk: AudioChunk): void {
    this.kept.push({ encounterId, startMs: chunk.startMs, endMs: chunk.endMs });
  }

  erase(): void {}

  settled(): Promise<void> {
    return Promise.resolve();
  }

  reset(): void {
    this.kept.length = 0;
  }
}

/**
 * AS-593. The GET shows `final` with the final pass on, whatever the
 * developer's `.env` says: the conversation reads the real store.
 */
const conversationOf = (scope: 'CONSULTATION' | 'PREPARATION') => ({
  inject: [FINAL_PASS_STORE],
  factory: (store: FinalPassStore) => new ConversationService(scope, store),
});

describe('la escucha por HTTP y por su canal (AS-045 a AS-057)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let wsBase: string;
  const finalPass = new ToldFinalPass();
  const audio = new KeptAudio();

  let siteId: string;
  let doctor: { token: string; userId: string; practitionerId: string };
  let secondDoctor: { token: string; practitionerId: string };
  let nurseToken: string;
  let patientId: string;
  let encounterId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    finalPass.reset();
    audio.reset();
    if (!app) await boot(finalPass);

    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    await enableAssistant(prisma, siteId);
    patientId = (await createPatient(prisma)).id;
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    secondDoctor = await signIn('MEDICO', 'medico2@clinica.ec', '0602910945');
    nurseToken = (await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283')).token; // prettier-ignore
    encounterId =
      (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId })) // prettier-ignore
      .id;
    // AS-165. Listening needs it; A3's own spec covers its absence.
    await authorizeRecording(prisma, patientId, doctor.userId);
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /**
   * The real module, with the temporary audio and the final pass as fakes;
   * `null` for the final pass is the switch off (AS-644).
   */
  async function boot(pass: ListeningFinalPass | null) {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }), // prettier-ignore
      })
      .overrideProvider(ASSISTANT_ENABLED)
      .useValue(true)
      .overrideProvider(LISTENING_AUDIO)
      .useValue(audio)
      .overrideProvider(PREPARATION_LISTENING_AUDIO)
      .useValue(audio)
      .overrideProvider(LISTENING_FINAL_PASS)
      .useValue(pass)
      .overrideProvider(PREPARATION_LISTENING_FINAL_PASS)
      .useValue(pass)
      .overrideProvider(LISTENING_CONVERSATION)
      .useFactory(conversationOf('CONSULTATION'))
      .overrideProvider(PREPARATION_LISTENING_CONVERSATION)
      .useFactory(conversationOf('PREPARATION'))
      .overrideProvider(LISTENING_GATEWAY_OPTIONS)
      .useValue({ origins: [ORIGIN], helloWaitMs: 300, liveCheckMs: 200 })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
    configureApp(app);
    await listenForTests(app);
    registry = app.get(RolePermissionRegistry);
    const { port } = app.getHttpServer().address() as AddressInfo;
    wsBase = `ws://127.0.0.1:${port}`;
  }

  /**
   * AS-644. What the final pass wrote of a listening: its words, and a
   * progress that confirmed them —without it the screen shows no turn—,
   * still OPEN so a later run may add its own (AS-635).
   */
  async function heard(
    scope: 'CONSULTATION' | 'PREPARATION',
    lines: readonly SaidLine[],
    options: { createdAt?: Date } = {},
  ) {
    await sayLines(prisma, encounterId, lines, { scope, ...options });
    const untilMs = Math.max(...lines.map((line) => line.endMs));
    await prisma.listeningFinalPass.upsert({
      where: { encounterId_scope: { encounterId, scope } },
      create: { encounterId, scope, phase: 'OPEN', confirmedUntilMs: untilMs, resumeFromMs: untilMs, heardUntilMs: untilMs, updatedAt: new Date() }, // prettier-ignore
      update: { confirmedUntilMs: untilMs, resumeFromMs: untilMs, heardUntilMs: untilMs, updatedAt: new Date() }, // prettier-ignore
    });
  }

  type Final = { turns: { startMs: number; endMs: number; text: string }[] };
  const readListening = (token = doctor.token) =>
    request(app.getHttpServer()).get(url(encounterId)).set('Authorization', `Bearer ${token}`); // prettier-ignore

  async function signIn(roleCode: string, email: string, cedula: string) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Luis',
        lastName: 'Mora',
        cedula,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const practitioner = await prisma.practitioner.create({ data: { userId: user.id } }); // prettier-ignore
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id, siteId } }); // prettier-ignore
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      userId: user.id,
      practitionerId: practitioner.id,
    };
  }

  /** The attention no longer takes new clinical content (as D1's test does it). */
  const discharge = (id: string) =>
    prisma.$executeRaw`UPDATE encounter SET status = 'DISCHARGED', ended_at = ${new Date()}, "dischargeCondition" = 'ALIVE' WHERE id = ${id}::uuid`; // prettier-ignore

  const url = (id: string, path = '') => `/api/v1/encounters/${id}/assistant/listening${path}`; // prettier-ignore
  const ticketFor = (id: string, token: string) =>
    request(app.getHttpServer()).post(url(id, '/ticket')).set('Authorization', `Bearer ${token}`); // prettier-ignore

  async function ticket(id = encounterId, token = doctor.token) {
    const response = await ticketFor(id, token).expect(200);
    return (response.body as { ticket: string }).ticket;
  }

  /** A channel as the browser opens it, with the messages it receives. */
  async function channel(origin = ORIGIN) {
    const socket = new WebSocket(`${wsBase}${LISTENING_PATH}`, { origin });
    const inbox: Record<string, unknown>[] = [];
    const waiters: { type: string; resolve: (m: Record<string, unknown>) => void; reject: (e: Error) => void }[] = []; // prettier-ignore
    let closed: number | null = null;
    // A message the channel will never send any more fails at once: the
    // server closed it (a ticket that came too late, a 4401), and waiting
    // would only hit the test's own timeout without saying why.
    const closedWhileWaiting = (type: string, code: number) =>
      new Error(`the channel closed with ${code} while waiting for '${type}'`);
    const closing = new Promise<number>((resolve) =>
      socket.on('close', (code) => {
        closed = code;
        for (const w of waiters.splice(0)) w.reject(closedWhileWaiting(w.type, code)); // prettier-ignore
        resolve(code);
      }),
    );
    socket.on('message', (data: Buffer) => {
      const message = JSON.parse(data.toString()) as Record<string, unknown>;
      inbox.push(message);
      const index = waiters.findIndex((w) => w.type === message.type);
      if (index >= 0) waiters.splice(index, 1)[0]!.resolve(message);
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    const next = (type: string) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const index = inbox.findIndex((m) => m.type === type);
        if (index >= 0) resolve(inbox.splice(index, 1)[0]!);
        else if (closed !== null) reject(closedWhileWaiting(type, closed));
        else waiters.push({ type, reject, resolve: (m) => { inbox.splice(inbox.indexOf(m), 1); resolve(m); } }); // prettier-ignore
      });
    return {
      socket,
      inbox,
      next,
      closing,
      closed: () => closed,
      send: (message: object) => socket.send(JSON.stringify(message)),
      /** `ms` of audio from `fromMs`, a tenth of a second per frame. */
      speak: (fromMs: number, ms: number) => {
        for (let at = fromMs; at < fromMs + ms; at += 100) {
          const frame = Buffer.alloc(4 + 100 * BYTES_PER_MS, 1);
          frame.writeUInt32LE(at, 0);
          socket.send(frame);
        }
      },
    };
  }

  async function listening(id = encounterId) {
    // The ticket first: the channel closes with 4401 if it waits too long.
    const issued = await ticket(id);
    const ch = await channel();
    ch.send({ type: 'hello', ticket: issued });
    await ch.next('ready');
    ch.send({ type: 'start', device: 'computador' });
    const started = await ch.next('listening');
    return { ...ch, offsetMs: started.offsetMs as number };
  }

  describe('quién escucha (AS-045)', () => {
    it('AS-045 gives the attention own professional a single-use ticket and trails it', async () => {
      const response = await ticketFor(encounterId, doctor.token).expect(200);
      const body = response.body as { ticket: string; expiresAt: string };

      expect(body.ticket).toMatch(/^[\w-]{43}$/);
      expect(Date.parse(body.expiresAt) - Date.now()).toBeLessThanOrEqual(
        30_000,
      );
      expect(
        await prisma.accessAudit.count({ where: { resourceType: 'assistant_listening', resourceId: encounterId, action: 'CREATE' } }), // prettier-ignore
      ).toBe(1);
    });

    it('AS-045 refuses another doctor of the same site (M-02), and the nurse without assistant:use', async () => {
      const refused = await ticketFor(encounterId, secondDoctor.token).expect(
        403,
      );
      expect((refused.body as { code: string }).code).toBe(
        'ASSISTANT_NOT_ENCOUNTER_OWNER',
      );
      await ticketFor(encounterId, nurseToken).expect(403);
      // Control: the owner of the attention gets one by the same route.
      await ticketFor(encounterId, doctor.token).expect(200);
    });

    it('AS-045 answers 404 for an attention of another site, and 409 for one that no longer takes content', async () => {
      const elsewhere = await createSite(prisma, 'Sede Norte');
      await enableAssistant(prisma, elsewhere.id);
      const other = await createEncounter(prisma, { siteId: elsewhere.id, practitionerId: doctor.practitionerId, patientId }); // prettier-ignore
      const missing = await ticketFor(other.id, doctor.token).expect(404);
      expect((missing.body as { code: string }).code).toBe(
        'ASSISTANT_ENCOUNTER_NOT_FOUND',
      );

      await discharge(encounterId);
      const closed = await ticketFor(encounterId, doctor.token).expect(409);
      expect((closed.body as { code: string }).code).toBe(
        'ASSISTANT_ENCOUNTER_CLOSED',
      );
    });
  });

  describe('el canal sin credencial en la URL (AS-046, AS-047)', () => {
    it('AS-046 opens with the ticket as first message, and refuses it a second time', async () => {
      const issued = await ticket();
      const first = await channel();
      first.send({ type: 'hello', ticket: issued });
      expect(await first.next('ready')).toEqual({
        type: 'ready',
        offsetMs: 0,
        state: null,
      });
      first.socket.close();

      const second = await channel();
      second.send({ type: 'hello', ticket: issued });
      expect(await second.closing).toBe(4401);
    });

    it('AS-046 closes with 4401 an unknown ticket, and a channel that says nothing', async () => {
      const unknown = await channel();
      unknown.send({ type: 'hello', ticket: 'x'.repeat(43) });
      expect(await unknown.closing).toBe(4401);

      const silent = await channel();
      expect(await silent.closing).toBe(4401);
    });

    it('AS-046 answers 404 and closes an upgrade to any other path, which stays open otherwise', async () => {
      const socket = new WebSocket(`${wsBase}/api/v1/encounters`);
      await expect(
        new Promise((resolve, reject) => {
          socket.once('open', resolve);
          socket.once('error', reject);
        }),
      ).rejects.toThrow(/404/);
      // Control: the API still answers its routes.
      await request(app.getHttpServer()).get(url(encounterId)).expect(401);
    });

    it('AS-046 refuses a browser page of another origin before opening', async () => {
      await expect(channel('https://otro-sitio.example')).rejects.toThrow(
        /403/,
      );
      // Control: the clinic's own origin opens.
      (await channel(ORIGIN)).socket.close();
    });

    it('AS-047 closes the channel with 4401 when the token it was asked with expires, and the listening pauses', async () => {
      const access = app.get(ListeningAccess);
      const { ticket: short } = await access.issue(encounterId, {
        userId: doctor.userId,
        writeSites: [siteId],
        tokenExpiresAt: new Date(Date.now() + 400),
      });
      const ch = await channel();
      ch.send({ type: 'hello', ticket: short });
      await ch.next('ready');
      ch.send({ type: 'start', device: 'computador' });
      await ch.next('listening');

      expect(await ch.closing).toBe(4401);
      await expect.poll(async () => (await prisma.listeningSession.findUnique({ where: { encounterId_scope: { encounterId, scope: 'CONSULTATION' } } }))?.reason).toBe('device-lost'); // prettier-ignore
    });

    it('AS-045 asks again on start: an attention signed after the ticket is not listened to', async () => {
      const issued = await ticket();
      const ch = await channel();
      ch.send({ type: 'hello', ticket: issued });
      await ch.next('ready');
      await discharge(encounterId);

      ch.send({ type: 'start', device: 'computador' });
      expect(await ch.next('error')).toMatchObject({
        code: 'ASSISTANT_ENCOUNTER_CLOSED',
      });
      expect(await prisma.listeningSession.count()).toBe(0);
    });
  });

  describe('la atención se cierra con la escucha abierta (AS-045, D-247 §7)', () => {
    it('AS-045 discharging the attention stops the listening, tells the channel and keeps nothing more in it', async () => {
      const ch = await listening();
      ch.speak(0, 6_000);
      // A whole chunk went to the final pass; the last second is gathering.
      await expect.poll(() => finalPass.heardUntil.get(encounterId)).toBe(5_000); // prettier-ignore

      await discharge(encounterId);

      const stopped = await ch.next('stopped');
      expect(stopped).toMatchObject({ type: 'stopped', reason: 'ASSISTANT_ENCOUNTER_CLOSED' }); // prettier-ignore
      expect(await ch.closing).toBe(4409);
      const session = await prisma.listeningSession.findUnique({ where: { encounterId_scope: { encounterId, scope: 'CONSULTATION' } } }); // prettier-ignore
      expect(session?.state).toBe('STOPPED');
      // What was heard before the discharge went to the pass, nothing after
      // it, and the pass was ended with the attention closed (AS-587).
      expect(finalPass.heardUntil.get(encounterId)).toBe(5_000);
      expect(audio.kept).toEqual([{ encounterId, startMs: 0, endMs: 5_000 }]);
      // (A listening of an earlier test may end late: only this attention's.)
      expect(finalPass.ended.filter((e) => e.encounterId === encounterId)).toEqual([{ encounterId, missing: 'attention-closed', untilMs: stopped.offsetMs }]); // prettier-ignore
      expect(finalPass.closed.filter((c) => c.encounterId === encounterId)).toEqual([]); // prettier-ignore
    });
  });

  describe('sin pérdida ni duplicados (AS-049 a AS-053)', () => {
    it('AS-049 AS-051 AS-644 E-031: a pause, a cut mid-sentence, a reconnection that resends, and a stop — the audio reaches the final pass once, in order, without gaps', async () => {
      const lengthOf = (i: number) =>
        (SENTENCES[i + 1] ?? END_MS) - SENTENCES[i]!;
      const first = await listening();
      expect(first.offsetMs).toBe(0);

      first.speak(0, SENTENCES[2]!);
      first.send({ type: 'pause' });
      expect(await first.next('paused')).toEqual({
        type: 'paused',
        offsetMs: SENTENCES[2],
      });
      first.send({ type: 'start', device: 'computador' });
      await first.next('listening');
      first.speak(SENTENCES[2]!, lengthOf(2) + lengthOf(3));
      // The fourth sentence is still gathering when the channel dies.
      await expect.poll(async () => (await prisma.listeningSession.findUnique({ where: { encounterId_scope: { encounterId, scope: 'CONSULTATION' } } }))?.offsetMs).toBeGreaterThanOrEqual(20_000); // prettier-ignore
      first.socket.terminate();
      await expect.poll(async () => (await prisma.listeningSession.findUnique({ where: { encounterId_scope: { encounterId, scope: 'CONSULTATION' } } }))?.state).toBe('PAUSED'); // prettier-ignore

      const second = await listening();
      expect(second.offsetMs).toBe(SENTENCES[4]);
      // The page resends its last second, which the server already has.
      second.speak(SENTENCES[4]! - 1_000, 1_000 + lengthOf(4) + lengthOf(5));
      second.send({ type: 'stop' });
      expect(await second.next('stopped')).toEqual({
        type: 'stopped',
        offsetMs: END_MS,
      });

      // Every chunk starts where the one before ended: nothing lost, nothing
      // heard twice, though the page resent its last second.
      const kept = audio.kept.filter((c) => c.encounterId === encounterId);
      expect(kept[0]?.startMs).toBe(0);
      expect(kept.slice(1).map((c) => c.startMs)).toEqual(kept.slice(0, -1).map((c) => c.endMs)); // prettier-ignore
      expect(kept.at(-1)?.endMs).toBe(END_MS);
      expect(finalPass.heardUntil.get(encounterId)).toBe(END_MS);
      // AS-583. The stop asks for the closing pass up to the clock.
      expect(finalPass.closed.filter((c) => c.encounterId === encounterId)).toEqual([{ encounterId, untilMs: END_MS, actorId: doctor.userId }]); // prettier-ignore
      expect(await prisma.listeningSession.findUnique({ where: { encounterId_scope: { encounterId, scope: 'CONSULTATION' } } })).toMatchObject({ state: 'STOPPED', offsetMs: END_MS, reason: null }); // prettier-ignore
    });

    it('AS-053 closes with 1009 a frame of more than one second', async () => {
      const ch = await listening();
      const big = Buffer.alloc(4 + 1_001 * BYTES_PER_MS, 1);

      ch.socket.send(big);

      expect(await ch.closing).toBe(1009);
    });

    it('AS-054 another channel of the same doctor takes the capture over', async () => {
      const desk = await listening();
      desk.speak(0, 500);
      const phone = await listening();

      expect(await desk.next('taken-over')).toEqual({ type: 'taken-over' });
      expect(phone.offsetMs).toBeGreaterThan(0);
    });
  });

  describe('la transcripción y su purga (AS-056, AS-057)', () => {
    it('AS-056 AS-593 shows the listening and the final pass turns to its professional, and trails the read; not to another doctor', async () => {
      const ch = await listening();
      ch.speak(0, SENTENCES[1]!);
      ch.send({ type: 'stop' });
      await ch.next('stopped');
      await heard('CONSULTATION', [{ startMs: 0, endMs: SENTENCES[1]!, text: 'Me duele la garganta.', speaker: 'PATIENT' }]); // prettier-ignore

      const response = await readListening().expect(200);
      const body = response.body as { session: { state: string; capturing: boolean }; final: Final }; // prettier-ignore
      expect(body.session).toMatchObject({
        state: 'STOPPED',
        capturing: false,
      });
      expect(body.final.turns).toEqual([
        expect.objectContaining({ startMs: 0, endMs: SENTENCES[1], text: 'Me duele la garganta.' }), // prettier-ignore
      ]);
      // AS-644. No live lines any more.
      expect(body).not.toHaveProperty('segments');
      expect(
        await prisma.accessAudit.count({ where: { resourceType: 'assistant_listening', resourceId: encounterId, action: 'READ' } }), // prettier-ignore
      ).toBe(1);

      await readListening(secondDoctor.token).expect(403);
    });

    it('AS-525 after an erasure the listening says when, shows no turn, and keeps what is heard afterwards', async () => {
      await heard('CONSULTATION', [{ startMs: 0, endMs: SENTENCES[1]!, text: 'Me duele la garganta.', speaker: 'PATIENT' }]); // prettier-ignore
      const read = async () => (await readListening().expect(200)).body as { erasedAt: string | null; final: Final }; // prettier-ignore
      // Positive control: before any erasure, the turn and no date.
      expect(await read()).toMatchObject({ erasedAt: null, final: { turns: [{ startMs: 0 }] } }); // prettier-ignore

      // AS-530: only an attention that no longer admits content is erased.
      const { startedAt } = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } }); // prettier-ignore
      await prisma.encounter.update({ where: { id: encounterId }, data: { status: 'DISCHARGED', endedAt: new Date(startedAt.getTime() + 3_600_000), dischargeCondition: 'ALIVE' } }); // prettier-ignore
      const at = new Date();
      const erased = await new PrismaTranscriptErasureStore(prisma as unknown as PrismaService, new PrismaTranscriptExchangeErasure()).erase(siteId, at, { userId: doctor.userId }); // prettier-ignore
      expect(erased).toMatchObject({ words: 4 });

      expect(await read()).toMatchObject({ erasedAt: at.toISOString(), final: { turns: [] } }); // prettier-ignore
      await heard('CONSULTATION', [{ startMs: 60_000, endMs: 61_000, text: 'Frase de después.', speaker: 'PATIENT' }]); // prettier-ignore
      expect(await read()).toMatchObject({ erasedAt: at.toISOString(), final: { turns: [{ startMs: 60_000 }] } }); // prettier-ignore
    });

    it('AU-061 AS-045 AS-056 neither the ticket nor what was heard stays in a cache', async () => {
      const issued = await ticketFor(encounterId, doctor.token).expect(200);
      await heard('CONSULTATION', [{ startMs: 0, endMs: SENTENCES[1]!, text: 'Me duele la garganta.', speaker: 'PATIENT' }]); // prettier-ignore
      const read = await readListening().expect(200);

      // A single-use credential, and the consultation itself.
      expect((issued.body as { ticket: string }).ticket).toMatch(/^[\w-]{43}$/);
      expect((read.body as { final: Final }).final.turns).toHaveLength(1);
      expect(issued.headers['cache-control']).toBe('no-store');
      expect(read.headers['cache-control']).toBe('no-store');
      await expectPublicTariffCacheable(app.getHttpServer());
    });

    it('AS-057 deletes the words 45 days after the first signature and 90 from each word, and keeps what is younger', async () => {
      const day = 86_400_000;
      const now = new Date();
      const ago = (days: number) => new Date(now.getTime() - days * day);
      const signedLong = encounterId;
      const signedRecently = (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId })).id; // prettier-ignore
      const neverSigned = (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId })).id; // prettier-ignore
      for (const [id, signedAt] of [
        [signedLong, ago(46)],
        [signedRecently, ago(44)],
      ] as const) {
        const noteId = randomUUID();
        await prisma.clinicalNote.create({ data: { id: noteId, chainId: noteId, encounterId: id, formCode: '002', formVersion: '1', content: {}, authorId: doctor.practitionerId, status: 'SIGNED', signedById: doctor.practitionerId, contentHash: 'a'.repeat(64), signedAt } }); // prettier-ignore
      }
      const said = (startMs = 0) => [{ startMs, endMs: startMs + 1_000, text: 'garganta' }]; // prettier-ignore
      await sayLines(prisma, signedLong, said(), { createdAt: ago(50) });
      await sayLines(prisma, signedRecently, said(), { createdAt: ago(50) });
      await sayLines(prisma, neverSigned, said(), { createdAt: ago(91) });
      // The preparation is purged by the same rule (AS-242).
      await sayLines(prisma, neverSigned, said(1_000), { scope: 'PREPARATION', createdAt: ago(89) }); // prettier-ignore

      const purged = await new PrismaListeningStore(
        prisma as never,
        'CONSULTATION',
      ).purge(now);

      expect(purged).toBe(2);
      const left = await prisma.transcriptWord.findMany({ select: { encounterId: true, startMs: true } }); // prettier-ignore
      expect(left).toEqual(
        expect.arrayContaining([
          { encounterId: signedRecently, startMs: 0 },
          { encounterId: neverSigned, startMs: 1_000 },
        ]),
      );
      expect(left).toHaveLength(2);
    });
  });

  describe('quién dijo cada turno (AS-317, AS-594)', () => {
    const line = (scope: 'CONSULTATION' | 'PREPARATION') =>
      heard(scope, [{ startMs: 0, endMs: 1_000, text: '¿Desde cuándo le duele?', speaker: 'PATIENT' }]); // prettier-ignore
    const relabel = (
      path: string,
      startMs: number,
      token: string,
      speaker = 'PROFESSIONAL',
    ) =>
      request(app.getHttpServer())
        .put(
          `/api/v1/encounters/${encounterId}/assistant/${path}/lines/${startMs}/speaker`,
        )
        .set('Authorization', `Bearer ${token}`)
        .send({ speaker });
    const voices = (scope: 'CONSULTATION' | 'PREPARATION') =>
      prisma.transcriptWord.findMany({ where: { encounterId, scope }, select: { speaker: true, speakerSource: true }, distinct: ['speaker', 'speakerSource'] }); // prettier-ignore

    it('AS-317 AS-594 the attention own professional says who said a turn: its words by hand, shown, and trailed as an UPDATE', async () => {
      await line('CONSULTATION');

      await relabel('listening', 0, doctor.token).expect(204);

      expect(await voices('CONSULTATION')).toEqual([{ speaker: 'professional', speakerSource: 'PROFESSIONAL' }]); // prettier-ignore
      const body = (await readListening().expect(200)).body as { final: { turns: { voice: unknown }[] } }; // prettier-ignore
      expect(body.final.turns).toHaveLength(1);
      expect(
        await prisma.accessAudit.count({ where: { resourceType: 'assistant_listening', resourceId: encounterId, action: 'UPDATE' } }), // prettier-ignore
      ).toBe(1);
    });

    it('AS-317 AS-594 AS-683 refuses another doctor and a speaker outside the list; inside a turn but not its start is 409, past every turn 404', async () => {
      await line('CONSULTATION');

      await relabel('listening', 0, secondDoctor.token).expect(403);
      await relabel('listening', 0, doctor.token, 'NURSE').expect(422);
      // AS-683. Inside the turn (another correction merged it there): 409.
      const moved = await relabel('listening', 500, doctor.token).expect(409);
      expect(moved.body).toMatchObject({
        code: 'ASSISTANT_TRANSCRIPT_TURN_MOVED',
        title:
          'La conversación cambió: esa línea ahora es parte de otra. Revise la conversación y vuelva a tocar la línea',
      });
      const missing = await relabel('listening', 90_000, doctor.token).expect(404); // prettier-ignore
      expect((missing.body as { code: string }).code).toBe(
        'ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND',
      );
      expect(await voices('CONSULTATION')).toEqual([{ speaker: 'other-1', speakerSource: 'MODEL' }]); // prettier-ignore
      // Positive control: where the turn starts, the owner labels it.
      await relabel('listening', 0, doctor.token).expect(204);
    });

    it("AS-317 in the preparation, whoever takes the vitals labels its turns, never the consultation's", async () => {
      await line('PREPARATION');

      await relabel('preparation-listening', 0, nurseToken, 'PATIENT').expect(
        204,
      );
      await relabel('listening', 0, nurseToken).expect(403);

      expect(await voices('PREPARATION')).toEqual([{ speaker: 'other-1', speakerSource: 'PROFESSIONAL' }]); // prettier-ignore
    });

    it('AS-424 once the 002 is signed, no turn is labelled in either listening, and the transcript still reads', async () => {
      await line('CONSULTATION');
      await line('PREPARATION');
      // Positive control: before the signature, the label goes through.
      await relabel('listening', 0, doctor.token, 'PATIENT').expect(204);

      const noteId = crypto.randomUUID();
      await prisma.clinicalNote.create({ data: { id: noteId, chainId: noteId, encounterId, formCode: '002', formVersion: '1', content: {}, authorId: doctor.practitionerId, status: 'SIGNED', signedById: doctor.practitionerId, contentHash: 'a'.repeat(64), signedAt: new Date() } }); // prettier-ignore

      for (const [path, token] of [
        ['listening', doctor.token],
        ['preparation-listening', nurseToken],
      ] as const) {
        const refused = await relabel(path, 0, token).expect(409);
        expect(refused.body).toMatchObject({
          code: 'ASSISTANT_TRANSCRIPT_SIGNED',
          title: 'La atención ya está firmada: quién dijo cada línea ya no se corrige', // prettier-ignore
        });
      }
      expect(await voices('CONSULTATION')).toEqual([{ speaker: 'other-1', speakerSource: 'PROFESSIONAL' }]); // prettier-ignore
      expect(await voices('PREPARATION')).toEqual([{ speaker: 'other-1', speakerSource: 'MODEL' }]); // prettier-ignore
      const body = (await readListening().expect(200)).body as { final: Final }; // prettier-ignore
      expect(body.final.turns).toHaveLength(1);
    });
  });

  describe('sin la pasada definitiva no se escucha (AS-644)', () => {
    it('AS-644 without the final pass a start is answered ASSISTANT_LISTENING_UNAVAILABLE and nothing is written; with it, the same start listens', async () => {
      await closeApp(app);
      await boot(null);
      try {
        // The ticket first: the first one after a boot may outlast helloWaitMs.
        const issued = await ticket();
        const ch = await channel();
        ch.send({ type: 'hello', ticket: issued });
        await ch.next('ready');
        ch.send({ type: 'start', device: 'computador' });

        expect(await ch.next('error')).toMatchObject({
          code: 'ASSISTANT_LISTENING_UNAVAILABLE',
        });
        expect(await prisma.listeningSession.count()).toBe(0);
        ch.socket.close();
      } finally {
        await closeApp(app);
        await boot(finalPass);
      }

      // Positive control: the same module with the pass, the same start.
      const started = await listening();
      expect(started.offsetMs).toBe(0);
      expect(await prisma.listeningSession.count()).toBe(1);
    }, 90_000);
  });
});
