import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { configureApp } from '../../src/bootstrap';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import { RedisThrottlerStorage } from '../../src/shared/infrastructure/rate-limit/redis-throttler.storage';

import { useDatabase } from './setup/database';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AU-067 (BT-13, BC-06). The rate limit is counted in Redis, so two processes
 * of the API add up the attempts of one address: proven with two real boots
 * of the API against one real Redis, logging in wrong five times on each.
 * Alone, neither would have reached the ten of the login.
 */
describe('the rate limit is shared through Redis (AU-067)', () => {
  const db = useDatabase();
  let redis: StartedTestContainer;
  let redisUrl: string;
  const apps: INestApplication[] = [];
  const storages: RedisThrottlerStorage[] = [];
  const previousRedisUrl = process.env.REDIS_URL;

  beforeAll(async () => {
    redis = await new GenericContainer('redis:8-alpine')
      .withExposedPorts(6379)
      .start();
    redisUrl = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
    process.env.REDIS_URL = redisUrl;
  });

  afterAll(async () => {
    await Promise.allSettled([
      ...apps.map((app) => closeApp(app)),
      ...storages.map((storage) => storage.onModuleDestroy()),
    ]);
    await redis?.stop();
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  });

  function storage(prefix: string, url = redisUrl): RedisThrottlerStorage {
    const created = new RedisThrottlerStorage(url, prefix);
    storages.push(created);
    return created;
  }

  async function boot(): Promise<NestExpressApplication> {
    // Imported here: `ConfigModule.forRoot()` reads REDIS_URL when
    // `app.module.ts` is evaluated, and it is the container's only now.
    const { AppModule } = await import('../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db())
      .compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
    configureApp(app);
    await listenForTests(app);
    apps.push(app);
    return app;
  }

  it('AU-067: ten wrong logins split across two processes are ten, and the eleventh is refused', async () => {
    const [first, second] = [await boot(), await boot()];
    const attempt = (app: INestApplication) =>
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'nadie@clinica.ec', password: 'no-es-la-clave-1' });

    // Control: five on each, all answered as a wrong login, none refused.
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push((await attempt(first)).status);
      statuses.push((await attempt(second)).status);
    }
    expect(statuses.every((status) => status !== 429)).toBe(true);

    expect((await attempt(first)).status).toBe(429);
    expect((await attempt(second)).status).toBe(429);
  });

  it('AU-067: two installations on one Redis do not share a bucket', async () => {
    const mine = storage('clinica:throttle:a');
    const theirs = storage('clinica:throttle:b');
    for (let i = 0; i < 3; i += 1) await mine.increment('k', 60_000, 2, 60_000, 'short'); // prettier-ignore

    const blockedHere = await mine.increment('k', 60_000, 2, 60_000, 'short');
    expect(blockedHere.isBlocked).toBe(true);
    const there = await theirs.increment('k', 60_000, 2, 60_000, 'short');
    expect(there).toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('AU-067: with Redis away it keeps limiting in memory and keeps answering', async () => {
    // A port nobody listens on: Redis is away from the start.
    const away = storage('clinica:throttle:away', 'redis://127.0.0.1:1');
    const records = [];
    for (let i = 0; i < 3; i += 1) {
      records.push(await away.increment('k', 60_000, 2, 60_000, 'short'));
    }
    expect(records.map((record) => record.isBlocked)).toEqual([
      false,
      false,
      true,
    ]);
  });
});
