import { Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  type ThrottlerStorage,
  ThrottlerStorageService,
} from '@nestjs/throttler';
import { createClient } from 'redis';

type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

/**
 * One window per key and throttler, counted and blocked atomically. Returns
 * hits, milliseconds left in the window, whether it is blocked, and
 * milliseconds left in the block. A blocked key does not count — as the
 * library's own storage does — so a client hammering a 429 does not extend
 * its own sentence.
 */
const INCREMENT = `
local blocked = redis.call('PTTL', KEYS[2])
if blocked > 0 then
  local hits = tonumber(redis.call('GET', KEYS[1]) or '0')
  return { hits, redis.call('PTTL', KEYS[1]), 1, blocked }
end
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  return { hits, ttl, 1, tonumber(ARGV[3]) }
end
return { hits, ttl, 0, 0 }
`;

/** Longer than this, Redis is treated as away for that request. */
export const REDIS_RATE_LIMIT_TIMEOUT_MS = 250;

/**
 * AU-067 (BT-13, BC-06). The rate limit counted in Redis, so two processes of
 * the API add up their attempts: with the default in-memory storage, ten
 * logins a minute per address were ten per PROCESS, and a restart forgave
 * them all.
 *
 * `prefix` names the installation: Redis is shared by the author's API, the
 * branches and the walks, which all log in from 127.0.0.1 — one bucket for
 * all of them would have the walks refused by the author's mistyped password.
 *
 * NEVER STOPS LIMITING, NEVER STOPS ANSWERING. If Redis is down or slow, the
 * count falls back to this process's memory — a weaker limit for a while,
 * not none — and the log says so once per outage, not once per request.
 */
export class RedisThrottlerStorage
  implements ThrottlerStorage, OnModuleDestroy
{
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly client: ReturnType<typeof createClient>;
  private readonly memory = new ThrottlerStorageService();
  private degraded = false;

  constructor(
    url: string,
    private readonly prefix: string,
  ) {
    this.client = createClient({ url, disableOfflineQueue: true });
    // An unheard `error` on a node-redis client crashes the process.
    this.client.on('error', () => this.degrade());
    this.client.connect().catch(() => this.degrade());
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    try {
      const reply = await withTimeout(
        this.client.eval(INCREMENT, {
          keys: [
            `${this.prefix}:${throttlerName}:${key}:hits`,
            `${this.prefix}:${throttlerName}:${key}:block`,
          ],
          arguments: [String(ttl), String(limit), String(blockDuration)],
        }),
        REDIS_RATE_LIMIT_TIMEOUT_MS,
      );
      const [hits, ttlLeft, blocked, blockLeft] = (reply as number[]).map(
        Number,
      );
      this.recover();
      return {
        totalHits: hits ?? 0,
        timeToExpire: Math.ceil(Math.max(ttlLeft ?? 0, 0) / 1000),
        isBlocked: blocked === 1,
        timeToBlockExpire: Math.ceil(Math.max(blockLeft ?? 0, 0) / 1000),
      };
    } catch {
      this.degrade();
      return this.memory.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.memory.onApplicationShutdown();
    // `destroy`, not `quit`: a counter has nothing to flush, and `quit` on a
    // client still trying to reach a Redis that is away waits forever — it
    // held the API's shutdown in the test that takes Redis away.
    if (this.client.isOpen) this.client.destroy();
  }

  private degrade(): void {
    if (this.degraded) return;
    this.degraded = true;
    this.logger.warn(
      { dependency: 'redis', error_code: 'RATE_LIMIT_IN_MEMORY' },
      'the rate limit cannot reach Redis: counting in this process until it is back',
    );
  }

  private recover(): void {
    if (!this.degraded) return;
    this.degraded = false;
    this.logger.log(
      { dependency: 'redis' },
      'the rate limit counts in Redis again',
    );
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('redis timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
