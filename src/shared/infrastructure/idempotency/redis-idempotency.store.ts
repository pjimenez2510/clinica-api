import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { createClient } from 'redis';

import {
  claimOf,
  IdempotencyStore,
  type IdempotencyClaim,
  type IdempotentRef,
  MemoryIdempotencyStore,
  pendingEntry,
  type StoredEntry,
} from '../../http/idempotency/idempotency.store';

/** Take the key if free; otherwise return what holds it. */
const CLAIM = `
local held = redis.call('GET', KEYS[1])
if held then return held end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return false
`;

/** Replace this request's own claim, and only it. */
const COMPLETE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
  return 1
end
return 0
`;

/** Delete this request's own claim, and only it. */
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

/** Longer than this, Redis is treated as away for that call. */
export const REDIS_IDEMPOTENCY_TIMEOUT_MS = 500;

/**
 * BI-361 to BI-367 (ADR-001 §5). The keys in Redis, so every process of the
 * API sees the same ones: a retry that lands on another instance still finds
 * the first request.
 *
 * `prefix` names the installation, as for the rate limit: Redis is shared by
 * the author's API, the branches and the test runs.
 *
 * NEVER STOPS ANSWERING (BI-367). If Redis is down or slow, the claim is made
 * in this process's memory — and completed or released there, because the
 * token says where it was made — and the log says so once per outage.
 */
export class RedisIdempotencyStore
  extends IdempotencyStore
  implements OnModuleDestroy
{
  private readonly logger = new Logger(RedisIdempotencyStore.name);
  private readonly client: ReturnType<typeof createClient>;
  private readonly memory = new MemoryIdempotencyStore();
  /** Claims made in Redis, by token → the exact string written there. */
  private readonly written = new Map<string, string>();
  private degraded = false;

  constructor(
    url: string,
    private readonly prefix: string,
  ) {
    super();
    this.client = createClient({ url, disableOfflineQueue: true });
    // An unheard `error` on a node-redis client crashes the process.
    this.client.on('error', () => this.degrade());
    this.client.connect().catch(() => this.degrade());
  }

  async claim(
    key: string,
    fingerprint: string,
    lockMs: number,
  ): Promise<IdempotencyClaim> {
    // What this process kept while Redis was away answers first: Redis back
    // does not know it, and a retry must not find the key free (clinical
    // review I1).
    const kept = this.memory.peek(key);
    if (kept) return kept;
    const entry = pendingEntry(fingerprint);
    const serialised = JSON.stringify(entry);
    try {
      const held = await withTimeout(
        this.client.eval(CLAIM, {
          keys: [this.redisKey(key)],
          arguments: [serialised, String(lockMs)],
        }),
        REDIS_IDEMPOTENCY_TIMEOUT_MS,
      );
      this.recover();
      if (typeof held === 'string') {
        return claimOf(JSON.parse(held) as StoredEntry);
      }
      this.written.set(entry.t, serialised);
      return { kind: 'claimed', token: entry.t };
    } catch {
      this.degrade();
      return this.memory.claim(key, fingerprint, lockMs);
    }
  }

  async complete(
    key: string,
    token: string,
    ref: IdempotentRef,
    ttlMs: number,
  ): Promise<void> {
    const pending = this.written.get(token);
    this.written.delete(token);
    if (pending === undefined) {
      return this.memory.complete(key, token, ref, ttlMs);
    }
    const { f } = JSON.parse(pending) as StoredEntry;
    const done: StoredEntry = { s: 'done', f, r: ref };
    try {
      await withTimeout(
        this.client.eval(COMPLETE, {
          keys: [this.redisKey(key)],
          arguments: [pending, JSON.stringify(done), String(ttlMs)],
        }),
        REDIS_IDEMPOTENCY_TIMEOUT_MS,
      );
    } catch {
      // The work is done and its answer goes out. Redis keeps the claim «in
      // progress» until its lock ends; this process remembers the success,
      // and `claim` reads it first, so a retry here gets the answer instead
      // of a second charge. Another instance after the lock is the gap
      // BI-367 accepts — said in the log.
      this.degrade();
      this.memory.remember(key, f, ref, ttlMs);
      this.logger.warn(
        { dependency: 'redis', error_code: 'IDEMPOTENCY_KEPT_IN_MEMORY' },
        'a request succeeded but its idempotency key could only be kept in this process',
      );
    }
  }

  async release(key: string, token: string): Promise<void> {
    const pending = this.written.get(token);
    this.written.delete(token);
    if (pending === undefined) return this.memory.release(key, token);
    try {
      await withTimeout(
        this.client.eval(RELEASE, {
          keys: [this.redisKey(key)],
          arguments: [pending],
        }),
        REDIS_IDEMPOTENCY_TIMEOUT_MS,
      );
    } catch {
      // The lock expires by itself; until then a retry hears «in progress».
      this.degrade();
    }
  }

  onModuleDestroy(): void {
    // `destroy`, not `quit`, as for the rate limit: `quit` on a client still
    // trying to reach a Redis that is away waits forever.
    if (this.client.isOpen) this.client.destroy();
  }

  /** The account and the key are already hashed by the interceptor. */
  private redisKey(key: string): string {
    return `${this.prefix}:${key}`;
  }

  private degrade(): void {
    if (this.degraded) return;
    this.degraded = true;
    this.logger.warn(
      { dependency: 'redis', error_code: 'IDEMPOTENCY_IN_MEMORY' },
      'idempotency keys cannot reach Redis: keeping them in this process until it is back',
    );
  }

  private recover(): void {
    if (!this.degraded) return;
    this.degraded = false;
    this.logger.log(
      { dependency: 'redis' },
      'idempotency keys are kept in Redis again',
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
