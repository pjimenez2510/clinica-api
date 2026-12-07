import type { AddressInfo } from 'node:net';

import type { ConfigService } from '@nestjs/config';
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
import {
  AI_RUN_STORE,
  type AiRunStore,
} from '../../src/modules/ai-gateway/application/ai-run.store';
import { LLM_CLIENT } from '../../src/shared/language-model/llm-client.port';
import { PREPARATION_ASSISTANT } from '../../src/modules/vitals-capture/application/preparation-reading.service';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../src/shared/language-model/pseudonymizer.port';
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
import {
  LISTENING_AUDIO,
  PREPARATION_LISTENING_AUDIO,
  type ListeningAudio,
} from '../../src/modules/listening/application/listening-audio.port';
import type { FinalPassMissing } from '../../src/modules/listening/domain/final-pass';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { buildLlmClient } from '../../src/modules/ai-gateway/ai-gateway.module';
import { DemoLlmProvider } from '../../src/modules/assistant/infrastructure/demo/demo-llm.provider';
import { VITALS_DEMO_ANSWERS } from '../../src/modules/vitals-capture/infrastructure/demo/vitals-demo-answers';
import { PseudonymizerFailedError } from '../../src/modules/assistant/domain/assistant.errors';
import { BYTES_PER_MS } from '../../src/modules/listening/domain/listening';
import {
  LISTENING_GATEWAY_OPTIONS,
  LISTENING_PATH,
} from '../../src/modules/listening/infrastructure/listening.gateway';
import { DemoPseudonymizer } from '../../src/shared/language-model/demo.pseudonymizer';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import type { Env } from '../../src/shared/config/env.schema';
import { PrismaTranscriptErasureStore } from '../../src/modules/listening/infrastructure/prisma-transcript-erasure.store';
import { PrismaTranscriptExchangeErasure } from '../../src/modules/ai-gateway/infrastructure/prisma-transcript-exchange-erasure';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import { sayLines, type SaidLine } from '../support/transcript-words';

import { useDatabase } from './setup/database';
import {
  authorizeRecording,
  createEncounter,
  createPatient,
  createSite,
  enableAssistant,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import { ASSISTANT_DEMO } from '../../src/shared/config/assistant-demo';

/**
 * AS-240 to AS-244 (B3) by HTTP and over the audio channel, with real
 * sessions, the seed's roles and PostgreSQL. AS-644: nothing is transcribed
 * live; each scope's final pass is a fake that records what it was told, and
 * the words it would write are seeded with `sayLines`.
 */
const PASSWORD = 'el caballo come alfalfa';
const ORIGIN = 'http://localhost:3391';

/** AS-254. The demonstration's script answers, as with `ASSISTANT_FAKE_PROVIDER`. */
const demoConfig = {
  get: (key: keyof Env) =>
    ({
      ASSISTANT_FAKE_PROVIDER: true,
      ASSISTANT_ALLOW_REMOTE: false,
      ASSISTANT_PROVIDER_TIMEOUT_MS: 60_000,
      ASSISTANT_EXCHANGE_LOG: false,
    })[key as string],
} as unknown as ConfigService<Env, true>;

const pseudonymizer: Pseudonymizer & { current: Pseudonymizer } = {
  current: new DemoPseudonymizer(),
  pseudonymize: (input, signal) => pseudonymizer.current.pseudonymize(input, signal), // prettier-ignore
};

/** AS-582, AS-583, AS-588. One scope's final pass, as the listening tells it. */
class ToldFinalPass implements ListeningFinalPass {
  readonly closed: { encounterId: string; untilMs: number; actorId: string | null }[] = []; // prettier-ignore
  readonly ended: { encounterId: string; missing: FinalPassMissing | null; untilMs: number; forgetFromMs?: number }[] = []; // prettier-ignore
  heardUntilMs = 0;

  heard(_encounterId: string, untilMs: number): void {
    this.heardUntilMs = Math.max(this.heardUntilMs, untilMs);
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
    this.closed.length = 0;
    this.ended.length = 0;
    this.heardUntilMs = 0;
  }
}

/** AS-575. The temporary audio: nothing to keep in these tests. */
const noAudio: ListeningAudio = {
  keep: () => undefined,
  erase: () => undefined,
  settled: () => Promise.resolve(),
};

/**
 * AS-593. The GET shows `final` and the readers read the words with the
 * final pass on, whatever the developer's `.env` says.
 */
const conversationOf = (scope: 'CONSULTATION' | 'PREPARATION') => ({
  inject: [FINAL_PASS_STORE],
  factory: (store: FinalPassStore) => new ConversationService(scope, store),
});

describe('la escucha de la preparación (AS-240 a AS-244)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let wsBase: string;
  const consultationPass = new ToldFinalPass();
  const preparationPass = new ToldFinalPass();

  let siteId: string;
  let doctor: { token: string; userId: string; practitionerId: string };
  let nurse: { token: string; userId: string };
  let receptionToken: string;
  let patientId: string;
  let encounterId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    pseudonymizer.current = new DemoPseudonymizer();
    consultationPass.reset();
    preparationPass.reset();

    if (!app) {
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
        .useValue(noAudio)
        .overrideProvider(PREPARATION_LISTENING_AUDIO)
        .useValue(noAudio)
        .overrideProvider(LISTENING_FINAL_PASS)
        .useValue(consultationPass)
        .overrideProvider(PREPARATION_LISTENING_FINAL_PASS)
        .useValue(preparationPass)
        .overrideProvider(LISTENING_CONVERSATION)
        .useFactory(conversationOf('CONSULTATION'))
        .overrideProvider(PREPARATION_LISTENING_CONVERSATION)
        .useFactory(conversationOf('PREPARATION'))
        .overrideProvider(LISTENING_GATEWAY_OPTIONS)
        .useValue({ origins: [ORIGIN], helloWaitMs: 300, liveCheckMs: 200 })
        .overrideProvider(ASSISTANT_DEMO)
        .useValue(true)
        .overrideProvider(PREPARATION_ASSISTANT)
        .useValue(true)
        .overrideProvider(PSEUDONYMIZER)
        .useValue(pseudonymizer)
        .overrideProvider(LLM_CLIENT)
        .useFactory({
          factory: (store: AiRunStore) =>
            buildLlmClient(
              demoConfig,
              store,
              () => new DemoLlmProvider(VITALS_DEMO_ANSWERS),
            ),
          inject: [AI_RUN_STORE],
        })
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
      const { port } = app.getHttpServer().address() as AddressInfo;
      wsBase = `ws://127.0.0.1:${port}`;
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    await enableAssistant(prisma, siteId);
    patientId = (await createPatient(prisma)).id;
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    nurse = await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283');
    receptionToken = (await signIn('RECEPCION', 'recepcion@clinica.ec', '0602910945')).token; // prettier-ignore
    encounterId =
      (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId })) // prettier-ignore
      .id;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(roleCode: string, email: string, cedula: string) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Carmen',
        lastName: 'Salazar',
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

  const discharge = (id: string) =>
    prisma.$executeRaw`UPDATE encounter SET status = 'DISCHARGED', ended_at = ${new Date()}, "dischargeCondition" = 'ALIVE' WHERE id = ${id}::uuid`; // prettier-ignore

  const url = (id: string, path: string) => `/api/v1/encounters/${id}/assistant/${path}`; // prettier-ignore
  const ticketFor = (id: string, token: string) =>
    request(app.getHttpServer()).post(url(id, 'preparation-listening/ticket')).set('Authorization', `Bearer ${token}`); // prettier-ignore
  const readAs = (id: string, token: string, path = 'preparation-listening') =>
    request(app.getHttpServer()).get(url(id, path)).set('Authorization', `Bearer ${token}`); // prettier-ignore

  /** A channel as the browser opens it, with the messages it receives. */
  async function channel() {
    const socket = new WebSocket(`${wsBase}${LISTENING_PATH}`, { origin: ORIGIN }); // prettier-ignore
    const inbox: Record<string, unknown>[] = [];
    const waiters: { type: string; resolve: (m: Record<string, unknown>) => void; reject: (e: Error) => void }[] = []; // prettier-ignore
    let closed: number | null = null;
    // A message the channel will never send any more fails at once instead
    // of waiting for the test's own timeout without saying why.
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
      const index = waiters.findIndex((w) => w.type === message.type);
      if (index >= 0) waiters.splice(index, 1)[0]!.resolve(message);
      else inbox.push(message);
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
        else waiters.push({ type, resolve, reject });
      });
    return {
      socket,
      next,
      closing,
      send: (message: object) => socket.send(JSON.stringify(message)),
      speak: (fromMs: number, ms: number) => {
        for (let at = fromMs; at < fromMs + ms; at += 100) {
          const frame = Buffer.alloc(4 + 100 * BYTES_PER_MS, 1);
          frame.writeUInt32LE(at, 0);
          socket.send(frame);
        }
      },
    };
  }

  async function listen(ticket: string) {
    const ch = await channel();
    ch.send({ type: 'hello', ticket });
    await ch.next('ready');
    ch.send({ type: 'start', device: 'computador' });
    await ch.next('listening');
    return ch;
  }

  /**
   * AS-644. What a scope's final pass wrote: its words, and a progress that
   * confirmed them —without it the screen shows no turn—, still OPEN so a
   * later run may add its own (AS-635).
   */
  async function heardIn(
    scope: 'CONSULTATION' | 'PREPARATION',
    lines: readonly SaidLine[],
  ) {
    await sayLines(prisma, encounterId, lines, { scope });
    const untilMs = Math.max(...lines.map((line) => line.endMs));
    await prisma.listeningFinalPass.upsert({
      where: { encounterId_scope: { encounterId, scope } },
      create: { encounterId, scope, phase: 'OPEN', confirmedUntilMs: untilMs, resumeFromMs: untilMs, heardUntilMs: untilMs, updatedAt: new Date() }, // prettier-ignore
      update: { confirmedUntilMs: untilMs, resumeFromMs: untilMs, heardUntilMs: untilMs, updatedAt: new Date() }, // prettier-ignore
    });
  }
  type Final = { turns: { startMs: number; text: string }[] };
  const TAKEN = { startMs: 0, endMs: 2_000, text: 'Le tomo la presión.' };

  async function preparationTicket(token = nurse.token) {
    const response = await ticketFor(encounterId, token).expect(200);
    return (response.body as { ticket: string }).ticket;
  }

  describe('quién escucha la preparación (AS-240)', () => {
    it('AS-240 gives the nurse a ticket without being the attention’s professional, and trails it apart', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);

      await ticketFor(encounterId, nurse.token).expect(200);

      expect(
        await prisma.accessAudit.count({ where: { resourceType: 'assistant_preparation_listening', resourceId: encounterId, action: 'CREATE', userId: nurse.userId } }), // prettier-ignore
      ).toBe(1);
      // Control: the consultation's ticket is still its professional's only.
      await request(app.getHttpServer()).post(url(encounterId, 'listening/ticket')).set('Authorization', `Bearer ${nurse.token}`).expect(403); // prettier-ignore
    });

    it('AS-240 refuses without the authorization to record, and gives it with it', async () => {
      const refused = await ticketFor(encounterId, nurse.token).expect(409);
      expect((refused.body as { code: string }).code).toBe(
        'ASSISTANT_RECORDING_NOT_AUTHORIZED',
      );

      await authorizeRecording(prisma, patientId, doctor.userId);
      await ticketFor(encounterId, nurse.token).expect(200);
    });

    it('AS-240 refuses reception (no dictation permission), another site, and an attention that no longer takes content', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      await ticketFor(encounterId, receptionToken).expect(403);
      // Control: the doctor takes the vitals too.
      await ticketFor(encounterId, doctor.token).expect(200);

      const elsewhere = await createSite(prisma, 'Sede Norte');
      await enableAssistant(prisma, elsewhere.id);
      const other = await createEncounter(prisma, { siteId: elsewhere.id, practitionerId: doctor.practitionerId, patientId }); // prettier-ignore
      const missing = await ticketFor(other.id, nurse.token).expect(404);
      expect((missing.body as { code: string }).code).toBe('ASSISTANT_ENCOUNTER_NOT_FOUND'); // prettier-ignore

      await discharge(encounterId);
      const closed = await ticketFor(encounterId, nurse.token).expect(409);
      expect((closed.body as { code: string }).code).toBe('ASSISTANT_ENCOUNTER_CLOSED'); // prettier-ignore
    });
  });

  describe('la preparación termina donde empieza la consulta (AS-240, AS-244)', () => {
    it('AS-240 once the consultation is listened to, the preparation answers ASSISTANT_PREPARATION_OVER (409)', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      // Control: before the consultation, the ticket is given.
      await ticketFor(encounterId, nurse.token).expect(200);
      const now = new Date();
      await prisma.listeningSession.create({ data: { encounterId, state: 'STOPPED', offsetMs: 1_000, device: 'computador', startedBy: doctor.userId, startedAt: now, updatedAt: now } }); // prettier-ignore

      const over = await ticketFor(encounterId, nurse.token).expect(409);
      expect(over.body).toMatchObject({ code: 'ASSISTANT_PREPARATION_OVER', title: 'La consulta ya empezó a escucharse: dicte o escriba los signos' }); // prettier-ignore
    });

    it('AS-243 once the attention is closed, only its professional reads the preparation', async () => {
      await discharge(encounterId);
      const closed = await readAs(encounterId, nurse.token).expect(409);
      expect((closed.body as { code: string }).code).toBe('ASSISTANT_ENCOUNTER_CLOSED'); // prettier-ignore
      // Control: the attention's professional still reads it.
      await readAs(encounterId, doctor.token).expect(200);
    });
  });

  describe('lo oído, aparte de la consulta (AS-241 a AS-243)', () => {
    it('AS-241 AS-243 AS-644 hands what the preparation heard to its own final pass, and shows its words to whoever prepares', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      const ch = await listen(await preparationTicket());
      ch.speak(0, 3_000);
      ch.send({ type: 'stop' });
      expect(await ch.next('stopped')).toMatchObject({ offsetMs: 3_000 });
      ch.socket.close();
      // The preparation's pass closes its run; the consultation's hears nothing.
      expect(preparationPass.closed).toEqual([{ encounterId, untilMs: 3_000, actorId: nurse.userId }]); // prettier-ignore
      expect(preparationPass.heardUntilMs).toBe(3_000);
      expect(consultationPass.closed).toEqual([]);
      expect(consultationPass.heardUntilMs).toBe(0);
      await heardIn('PREPARATION', [TAKEN]);

      const read = await readAs(encounterId, nurse.token).expect(200);
      expect(read.headers['cache-control']).toBe('no-store');
      const body = read.body as { final: Final; recordingAuthorized: boolean; session: { state: string } }; // prettier-ignore
      expect(body.session.state).toBe('STOPPED');
      expect(body.recordingAuthorized).toBe(true);
      expect(body.final.turns.map((t) => t.text)).toEqual([TAKEN.text]);
      expect(body).not.toHaveProperty('segments');
      expect(
        await prisma.accessAudit.count({ where: { resourceType: 'assistant_preparation_listening', resourceId: encounterId, action: 'READ' } }), // prettier-ignore
      ).toBe(1);
    });

    it('AS-525 after an erasure the preparation says when, and shows no turn', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      await heardIn('PREPARATION', [TAKEN]);
      // Positive control: before any erasure, the turn and no date.
      const before = await readAs(encounterId, nurse.token).expect(200);
      expect(before.body).toMatchObject({ erasedAt: null });
      expect((before.body as { final: Final }).final.turns).toHaveLength(1);

      // AS-530: only an attention that no longer admits content is erased.
      const { startedAt } = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId } }); // prettier-ignore
      await prisma.encounter.update({ where: { id: encounterId }, data: { status: 'DISCHARGED', endedAt: new Date(startedAt.getTime() + 3_600_000), dischargeCondition: 'ALIVE' } }); // prettier-ignore
      const at = new Date();
      await new PrismaTranscriptErasureStore(prisma as unknown as PrismaService, new PrismaTranscriptExchangeErasure()).erase(siteId, at, { userId: doctor.userId }); // prettier-ignore

      // Closed, only its professional reads it (AS-243).
      const after = await readAs(encounterId, doctor.token).expect(200);
      expect(after.body).toMatchObject({ erasedAt: at.toISOString(), final: { turns: [] } }); // prettier-ignore
      expect(await prisma.transcriptWord.count({ where: { encounterId } })).toBe(0); // prettier-ignore
    });

    it('AS-461 AS-620 «Cancelar» over the channel deletes the words of the cancelled run, keeps the earlier one, and trails a DELETE', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      const first = await listen(await preparationTicket());
      first.speak(0, 2_000);
      first.send({ type: 'stop' });
      await first.next('stopped');
      first.socket.close();
      await heardIn('PREPARATION', [TAKEN]);

      const cancelled = await listen(await preparationTicket());
      cancelled.speak(2_000, 2_000);
      // What the final pass wrote of the run being cancelled.
      await heardIn('PREPARATION', [{ startMs: 2_000, endMs: 4_000, text: 'Presión ciento veinte.' }]); // prettier-ignore
      // The consultation's words of the same attention are not the run's.
      await sayLines(prisma, encounterId, [{ startMs: 2_000, endMs: 3_000, text: '¿Desde cuándo?' }]); // prettier-ignore
      cancelled.send({ type: 'discard' });
      const stopped = await cancelled.next('stopped');
      expect(stopped).toMatchObject({ discarded: true });
      cancelled.socket.close();

      // AS-588. The pass is ended forgetting from where the run began.
      expect(preparationPass.ended).toEqual([{ encounterId, missing: 'listening-discarded', untilMs: stopped.offsetMs, forgetFromMs: 2_000 }]); // prettier-ignore
      const read = await readAs(encounterId, nurse.token).expect(200);
      expect((read.body as { final: Final }).final.turns.map((t) => t.text)).toEqual([TAKEN.text]); // prettier-ignore
      expect(await prisma.transcriptWord.count({ where: { encounterId, scope: 'PREPARATION', startMs: { gte: 2_000 } } })).toBe(0); // prettier-ignore
      // Positive control: the earlier run's words and the consultation's stay.
      expect(await prisma.transcriptWord.count({ where: { encounterId, scope: 'PREPARATION' } })).toBe(4); // prettier-ignore
      expect(await prisma.transcriptWord.count({ where: { encounterId, scope: 'CONSULTATION' } })).toBe(2); // prettier-ignore
      expect(
        await prisma.accessAudit.count({ where: { resourceType: 'assistant_preparation_listening', resourceId: encounterId, action: 'DELETE', userId: nurse.userId } }), // prettier-ignore
      ).toBe(1);
    });

    it('AS-461 the consultation’s channel never discards: it answers ASSISTANT_LISTENING_NOT_OPEN and keeps what it heard', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      const ticket = (await request(app.getHttpServer()).post(url(encounterId, 'listening/ticket')).set('Authorization', `Bearer ${doctor.token}`).expect(200)).body as { ticket: string }; // prettier-ignore
      const ch = await listen(ticket.ticket);
      ch.speak(0, 2_000);
      ch.send({ type: 'discard' });
      expect(await ch.next('error')).toMatchObject({ code: 'ASSISTANT_LISTENING_NOT_OPEN' }); // prettier-ignore
      // Control: the same channel still stops, and what it heard is kept.
      ch.send({ type: 'stop' });
      await ch.next('stopped');
      ch.socket.close();
      // Closed for its closing pass (AS-583), never ended as discarded.
      expect(consultationPass.closed).toEqual([{ encounterId, untilMs: 2_000, actorId: doctor.userId }]); // prettier-ignore
      expect(consultationPass.ended).toEqual([]);
      expect(preparationPass.closed).toEqual([]);
      expect(await prisma.accessAudit.count({ where: { resourceId: encounterId, action: 'DELETE' } })).toBe(0); // prettier-ignore
    });

    it('AS-242 the consultation does not see the preparation, nor its listening continues it, nor a draft is asked for', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      const prep = await listen(await preparationTicket());
      prep.speak(0, 2_000);
      prep.send({ type: 'stop' });
      await prep.next('stopped');
      prep.socket.close();
      await heardIn('PREPARATION', [TAKEN]);

      const consultation = await readAs(encounterId, doctor.token, 'listening').expect(200); // prettier-ignore
      expect(consultation.body).toMatchObject({ session: null, final: { turns: [] } }); // prettier-ignore
      // Positive control: the preparation's own read has the turn.
      const preparation = await readAs(encounterId, doctor.token).expect(200);
      expect((preparation.body as { final: Final }).final.turns).toHaveLength(1); // prettier-ignore

      // Control: the consultation's own listening starts at zero and is seen.
      const ticket = (await request(app.getHttpServer()).post(url(encounterId, 'listening/ticket')).set('Authorization', `Bearer ${doctor.token}`).expect(200)).body as { ticket: string }; // prettier-ignore
      const ch = await channel();
      ch.send({ type: 'hello', ticket: ticket.ticket });
      expect(await ch.next('ready')).toMatchObject({
        offsetMs: 0,
        state: null,
      });
      ch.socket.close();
      expect(await prisma.noteDraft.count({ where: { encounterId } })).toBe(0);
    });

    it('AS-243 answers 404 to a nurse of another site and 403 to reception', async () => {
      const elsewhere = await createSite(prisma, 'Sede Sur');
      await enableAssistant(prisma, elsewhere.id);
      const other = await createEncounter(prisma, { siteId: elsewhere.id, practitionerId: doctor.practitionerId, patientId }); // prettier-ignore
      await readAs(other.id, nurse.token).expect(404);
      await readAs(encounterId, receptionToken).expect(403);
      // Control: the same nurse reads the attention of her site.
      const own = await readAs(encounterId, nurse.token).expect(200);
      expect(own.body).toMatchObject({ recordingAuthorized: false, final: { turns: [] } }); // prettier-ignore
    });
  });

  describe('se detiene sola (AS-244)', () => {
    it('AS-244 revoking the authorization with the preparation open stops it and closes the channel', async () => {
      const authorization = await authorizeRecording(prisma, patientId, doctor.userId); // prettier-ignore
      const ch = await listen(await preparationTicket());
      ch.speak(0, 1_000);

      await prisma.patientAuthorizationRevocation.create({
        data: { authorizationId: authorization.id, revokedAt: new Date(), revokedBy: doctor.userId }, // prettier-ignore
      });

      expect(await ch.next('stopped')).toMatchObject({ reason: 'ASSISTANT_RECORDING_NOT_AUTHORIZED' }); // prettier-ignore
      expect(await ch.closing).toBe(4409);
    });

    it('AS-244 discharging the attention stops the preparation', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      const ch = await listen(await preparationTicket());

      await discharge(encounterId);

      expect(await ch.next('stopped')).toMatchObject({ reason: 'ASSISTANT_ENCOUNTER_CLOSED' }); // prettier-ignore
      expect(await ch.closing).toBe(4409);
    });
  });

  describe('leer la preparación (AS-245 a AS-252)', () => {
    const SAID = [
      'Buenos días, ¿qué le trae por aquí?',
      'Me duele la espalda y el pecho desde ayer.',
      'Presión sistólica 120, presión diastólica 100.',
      'Talla 160, se lo midió de pie.',
    ];
    // Each sentence its own turn: more than TURN_GAP_MS apart (AS-596).
    const heard = () =>
      sayLines(prisma, encounterId, SAID.map((text, at) => ({ startMs: at * 4_000, endMs: at * 4_000 + 2_500, text })), { scope: 'PREPARATION' }); // prettier-ignore
    const readFor = (id: string, token: string) =>
      request(app.getHttpServer()).post(url(id, 'preparation-reading')).set('Authorization', `Bearer ${token}`); // prettier-ignore

    it('AS-245 AS-252 AS-467 proposes each value with its phrase and who said it, and no reason for the visit; writes nothing in the taking, keeps nothing, and trails the export', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      await heard();

      const response = await readFor(encounterId, nurse.token).expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toMatchObject({
        reader: 'assistant',
        demo: true,
        upToMs: 14_500,
        values: {
          systolicBp: { value: 120, startMs: 8_000 },
          diastolicBp: { value: 100, startMs: 8_000 },
          heightCm: { value: 160, startMs: 12_000 },
        },
        heightPosition: { value: 'STANDING', startMs: 12_000 },
      });
      // AS-467 (D-292 §1): the patient said why they came; the reading does not propose it.
      expect(response.body).not.toHaveProperty('complaint');
      const body = response.body as { lines: { speaker: string }[] };
      expect(body.lines.map((line) => line.speaker)).toEqual(['nursing', 'nursing', 'patient', 'nursing', 'nursing']); // prettier-ignore
      expect(await prisma.encounterVitals.findUnique({ where: { encounterId } })).toBeNull(); // prettier-ignore
      expect(await prisma.aiSuggestion.count({ where: { encounterId } })).toBe(0); // prettier-ignore
      expect(
        await prisma.accessAudit.count({ where: { resourceType: 'assistant_preparation_reading', resourceId: encounterId, action: 'EXPORT', userId: nurse.userId } }), // prettier-ignore
      ).toBe(1);

      // Control: the nurse's «Guardar», by the taking's route, does write.
      await request(app.getHttpServer()).put(`/api/v1/encounters/${encounterId}/vitals`).set('Authorization', `Bearer ${nurse.token}`).send({ systolicBp: 120, diastolicBp: 100 }).expect(200); // prettier-ignore
      expect(await prisma.encounterVitals.findUnique({ where: { encounterId } })).not.toBeNull(); // prettier-ignore
    });

    it('AS-251 reads with the rules when the pseudonymizer fails, and says so', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      await heard();
      pseudonymizer.current = { pseudonymize: () => Promise.reject(new PseudonymizerFailedError('unavailable')) }; // prettier-ignore

      const response = await readFor(encounterId, nurse.token).expect(200);

      expect(response.body).toMatchObject({
        reader: 'rules',
        demo: false,
        values: { systolicBp: { value: 120 }, diastolicBp: { value: 100 }, heightCm: { value: 160 } }, // prettier-ignore
      });
    });

    it('AS-245 refuses an empty transcript, a patient without the authorization, reception and another site', async () => {
      await authorizeRecording(prisma, patientId, doctor.userId);
      const empty = await readFor(encounterId, nurse.token).expect(422);
      expect((empty.body as { code: string }).code).toBe('ASSISTANT_TRANSCRIPT_EMPTY'); // prettier-ignore
      await heard();
      await readFor(encounterId, receptionToken).expect(403);
      // Control: the same nurse reads it once there is something said.
      await readFor(encounterId, nurse.token).expect(200);

      const unauthorized = (await createEncounter(prisma, { siteId, practitionerId: doctor.practitionerId, patientId: (await createPatient(prisma)).id })).id; // prettier-ignore
      const refused = await readFor(unauthorized, nurse.token).expect(409);
      expect((refused.body as { code: string }).code).toBe('ASSISTANT_RECORDING_NOT_AUTHORIZED'); // prettier-ignore

      const elsewhere = await createSite(prisma, 'Sede Este');
      await enableAssistant(prisma, elsewhere.id);
      const other = await createEncounter(prisma, { siteId: elsewhere.id, practitionerId: doctor.practitionerId, patientId }); // prettier-ignore
      await readFor(other.id, nurse.token).expect(404);
    });
  });
});
