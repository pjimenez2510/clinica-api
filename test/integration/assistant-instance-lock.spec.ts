import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, inject, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { ASSISTANT_ENABLED } from '../../src/modules/assistant/assistant-diagnosis.controller';
import { PgAssistantInstanceLock } from '../../src/modules/assistant/infrastructure/pg-assistant-instance.lock';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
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
    for (const each of toClose.splice(0).reverse()) await each.close();
  });

  function lock(): PgAssistantInstanceLock {
    const created = new PgAssistantInstanceLock(url, 100);
    toClose.push({ close: () => created.onModuleDestroy() });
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
    await first.onModuleDestroy();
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
});
