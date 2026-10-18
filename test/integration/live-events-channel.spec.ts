import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { createClient } from 'redis';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LiveEventBus } from '../../src/shared/events/live-event-bus';
import { RedisLiveEventBus } from '../../src/shared/events/redis-live-event-bus';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';

/**
 * THE INTEGRATION SUITE NEVER PUBLISHES ON THE INSTALLATION'S CHANNEL (AU-058).
 *
 * 18-10-2026: a run of this suite registered test critical results while the
 * `.env` of the worktree named the development Redis and no channel, so the
 * `AppModule` of every spec published on `clinica:live-events` — the channel
 * of the author's own API — and the author's screen received each warning.
 * `setup/test-env.ts` now gives every run a channel of its own.
 *
 * Here the `AppModule` is booted with that environment against a throwaway
 * Redis, with one listener on the default channel and one on the run's.
 */
const DEFAULT_CHANNEL = 'clinica:live-events';
const SITE = '01990000-0000-7000-8000-0000000000c1';

describe('el canal en vivo de la integración', () => {
  const db = useDatabase();
  let redis: StartedTestContainer;
  let moduleRef: TestingModule;
  let listener: ReturnType<typeof createClient>;
  let channel: string;
  const heard: Record<string, string[]> = {};
  const previousRedisUrl = process.env.REDIS_URL;

  beforeAll(async () => {
    redis = await new GenericContainer('redis:8-alpine')
      .withExposedPorts(6379)
      .start();
    process.env.REDIS_URL = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;

    // Imported here and not at the top: `ConfigModule.forRoot()` reads the
    // environment when `app.module.ts` is evaluated, and REDIS_URL is the
    // container's only from the line above.
    const { AppModule } = await import('../../src/app.module.js');
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db())
      .compile();
    // What the bus was built with: the process, then the worktree's `.env`.
    channel = moduleRef.get(ConfigService).get<string>('LIVE_EVENTS_CHANNEL')!;

    listener = createClient({ url: process.env.REDIS_URL });
    await listener.connect();
    for (const name of new Set([DEFAULT_CHANNEL, channel])) {
      heard[name] = [];
      await listener.subscribe(name, (message) => heard[name]!.push(message));
    }
  });

  afterAll(async () => {
    // Each step on its own: one that throws must not leave the others undone.
    await Promise.allSettled([moduleRef?.close(), listener?.quit()]);
    await redis?.stop();
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  });

  it('AU-058: el archivo tiene un canal propio, nunca el de la instalación', () => {
    expect(channel).toMatch(/^clinica:live-events:integracion-[0-9a-f]{12}$/);
  });

  it('AU-058: un aviso de la integración llega a su canal y no al de la instalación', async () => {
    const bus = moduleRef.get(LiveEventBus);
    // Through Redis, as in development: an in-process bus would prove nothing.
    expect(bus).toBeInstanceOf(RedisLiveEventBus);
    await (bus as RedisLiveEventBus).whenReady();

    bus.publish({ kind: 'critical-results', siteId: SITE });

    // Control positivo: llega al canal de la corrida, así que tuvo tiempo de
    // llegar también al de la instalación si se publicara allí.
    const own = heard[channel]!;
    const deadline = Date.now() + 3_000;
    while (own.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(own.map((message) => JSON.parse(message) as unknown)).toEqual([
      { kind: 'critical-results', siteId: SITE },
    ]);
    expect(heard[DEFAULT_CHANNEL]).toEqual([]);
  });
});
