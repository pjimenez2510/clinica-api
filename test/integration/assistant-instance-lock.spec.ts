import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Client } from 'pg';
import { afterEach, describe, expect, inject, it, vi } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { PgAssistantInstanceLock } from '../../src/shared/infrastructure/assistant-instance/pg-assistant-instance.lock';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AS-619 (D-361 §6). The assistant runs in one process per database, and the
 * database says which: a session advisory lock. Proven with two real locks
 * and with two real boots of the API against the same PostgreSQL — the
 * second one serves everything but the assistant, and the first one,
 * booted the same way, is the positive control.
 */
describe('one instance runs the assistant (AS-619)', () => {
  const db = useDatabase();
  const url = inject('databaseUrl');
  const toClose: { close(): Promise<void> }[] = [];

  afterEach(async () => {
    // A test may have closed one already: closing twice is not a failure.
    for (const each of toClose.splice(0).reverse()) {
      await each.close().catch(() => undefined);
    }
  });

  function lock(): PgAssistantInstanceLock {
    const created = new PgAssistantInstanceLock(url, 100, 100);
    toClose.push({ close: () => created.onApplicationShutdown() });
    return created;
  }

  async function boot(): Promise<NestExpressApplication> {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db())
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }), // prettier-ignore
      })
      .overrideProvider(ASSISTANT_ENABLED)
      .useValue(true)
      .compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
    configureApp(app);
    await listenForTests(app);
    toClose.push({ close: () => closeApp(app) });
    return app;
  }

  it('AS-619: a second lock is not held while the first lives, and takes over when it stops', async () => {
    const first = lock();
    const second = lock();

    expect(await first.acquire()).toBe(true);
    expect(await second.acquire()).toBe(false);
    expect(second.isHeld()).toBe(false);

    const tookOver = new Promise<void>((resolve) => second.onceHeld(resolve));
    await first.onApplicationShutdown();
    await tookOver;
    expect(second.isHeld()).toBe(true);
    expect(first.isHeld()).toBe(false);
  });

  it('AS-619: of two boots of the API on one database, the second answers the assistant with 503 ASSISTANT_OTHER_INSTANCE and serves the rest', async () => {
    const route = `/api/v1/encounters/${randomUUID()}/assistant/diagnoses`;
    const first = await boot();
    const second = await boot();

    // Control: the first one lets the request through the switch — no session, 401.
    const fromFirst = await request(first.getHttpServer()).get(route);
    expect(fromFirst.status).toBe(401);

    const fromSecond = await request(second.getHttpServer()).get(route);
    expect(fromSecond.status).toBe(503);
    expect(fromSecond.body).toMatchObject({ code: 'ASSISTANT_OTHER_INSTANCE' });
    expect(fromSecond.headers['retry-after']).toBeDefined();

    // The rest of the API is there.
    const ping = await request(second.getHttpServer()).get('/api/v1/ping');
    expect(ping.status).toBe(200);
  });

  /** The backends the server lists as holding the assistant's lock. */
  async function holders(observer: Client): Promise<number[]> {
    const { rows } = await observer.query<{ pid: number }>(
      `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted`,
    );
    return rows.map((row) => row.pid);
  }

  it('AS-619: a holder whose connection is cut notices it and takes the lock again', async () => {
    const holder = lock();
    expect(await holder.acquire()).toBe(true);
    const observer = new Client({ connectionString: url });
    await observer.connect();
    toClose.push({ close: () => observer.end() });
    const [before] = await holders(observer);
    expect(before).toBeDefined();

    // The server drops the session, as a restart or a network cut would.
    await observer.query('SELECT pg_terminate_backend($1)', [before]);

    await vi.waitFor(
      async () => {
        const now = await holders(observer);
        expect(now).toHaveLength(1);
        expect(now[0]).not.toBe(before);
        expect(holder.isHeld()).toBe(true);
      },
      { timeout: 5_000, interval: 50 },
    );
  });

  it('AS-619: the second boot leaves the drafts of the first alone, and fails them only once it takes over', async () => {
    const prisma = db();
    const first = await boot();
    const site = await createSite(prisma);
    const practitioner = await createPractitioner(prisma);
    const patient = await createPatient(prisma);
    const encounter = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    // The first instance is drafting this one right now.
    const draft = await prisma.noteDraft.create({
      data: {
        encounterId: encounter.id,
        upToMs: 5_000,
        transcriptVersion: '0'.repeat(64),
        source: 'whole',
        status: 'RUNNING',
        requestedBy: practitioner.userId,
        requestedAt: new Date(),
        startedAt: new Date(),
      },
    });

    await boot();
    expect(
      (await prisma.noteDraft.findUniqueOrThrow({ where: { id: draft.id } }))
        .status,
    ).toBe('RUNNING');

    // Control: the first one stops; the second takes the lock (it asks every
    // 10 s) and only then fails what the first left in flight.
    await closeApp(first);
    await vi.waitFor(
      async () =>
        expect(
          await prisma.noteDraft.findUniqueOrThrow({ where: { id: draft.id } }),
        ).toMatchObject({
          status: 'FAILED',
          failureCode: 'ASSISTANT_DRAFT_INTERRUPTED',
        }),
      { timeout: 20_000, interval: 250 },
    );
  }, 40_000);
});
