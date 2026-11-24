import { randomUUID } from 'node:crypto';

/**
 * What a key remembers (BI-366): its request's fingerprint and, once it
 * succeeded, the ids of what it created. NEVER the response — it carries the
 * patient's name and identification, and this store has no trail.
 */
export type IdempotentRef = Readonly<Record<string, unknown>>;

/** The answer to «may I run this request?». */
export type IdempotencyClaim =
  | { readonly kind: 'claimed'; readonly token: string }
  | { readonly kind: 'pending'; readonly fingerprint: string }
  | {
      readonly kind: 'done';
      readonly fingerprint: string;
      readonly ref: IdempotentRef;
    };

/**
 * BI-361 to BI-365. Where the keys live. `key` already names the account
 * (BI-364); `token` tells a request's own claim apart from a later one's, so
 * a request that outlived its lock never completes or releases somebody
 * else's.
 */
export abstract class IdempotencyStore {
  /** Atomically: take the key for this request, or say what holds it. */
  abstract claim(
    key: string,
    fingerprint: string,
    lockMs: number,
  ): Promise<IdempotencyClaim>;

  /** The request succeeded: remember it for `ttlMs` (BI-361). */
  abstract complete(
    key: string,
    token: string,
    ref: IdempotentRef,
    ttlMs: number,
  ): Promise<void>;

  /** The request failed: forget the key, so a retry runs (BI-365). */
  abstract release(key: string, token: string): Promise<void>;
}

/** How a claim is written down, in memory or in Redis. */
export type StoredEntry =
  | { s: 'pending'; f: string; t: string }
  | { s: 'done'; f: string; r: IdempotentRef };

export function claimOf(entry: StoredEntry): IdempotencyClaim {
  return entry.s === 'pending'
    ? { kind: 'pending', fingerprint: entry.f }
    : { kind: 'done', fingerprint: entry.f, ref: entry.r };
}

export function pendingEntry(fingerprint: string): StoredEntry & {
  s: 'pending';
} {
  return { s: 'pending', f: fingerprint, t: randomUUID() };
}

/** Above this many keys, a claim sweeps the expired ones — once a minute. */
const SWEEP_ABOVE = 1_000;
const SWEEP_EVERY_MS = 60_000;

/**
 * BI-367. The keys in this process: for an installation without Redis, and
 * for the moments Redis is away. One process is then the whole world — a
 * second instance does not see these keys, which is the weaker guarantee
 * BI-367 accepts over a till that stops.
 */
export class MemoryIdempotencyStore extends IdempotencyStore {
  private readonly entries = new Map<
    string,
    { entry: StoredEntry; expiresAt: number }
  >();
  private sweptAt = 0;

  constructor(private readonly now: () => number = Date.now) {
    super();
  }

  claim(
    key: string,
    fingerprint: string,
    lockMs: number,
  ): Promise<IdempotencyClaim> {
    if (
      this.entries.size > SWEEP_ABOVE &&
      this.now() - this.sweptAt > SWEEP_EVERY_MS
    ) {
      this.sweep();
    }
    const held = this.live(key);
    if (held) return Promise.resolve(claimOf(held));
    const entry = pendingEntry(fingerprint);
    this.entries.set(key, { entry, expiresAt: this.now() + lockMs });
    return Promise.resolve({ kind: 'claimed', token: entry.t });
  }

  complete(
    key: string,
    token: string,
    ref: IdempotentRef,
    ttlMs: number,
  ): Promise<void> {
    const held = this.live(key);
    if (held?.s === 'pending' && held.t === token) {
      this.entries.set(key, {
        entry: { s: 'done', f: held.f, r: ref },
        expiresAt: this.now() + ttlMs,
      });
    }
    return Promise.resolve();
  }

  release(key: string, token: string): Promise<void> {
    const held = this.live(key);
    if (held?.s === 'pending' && held.t === token) this.entries.delete(key);
    return Promise.resolve();
  }

  /** What this process holds for the key, without claiming it. */
  peek(key: string): IdempotencyClaim | undefined {
    const held = this.live(key);
    return held ? claimOf(held) : undefined;
  }

  /**
   * A success whose claim was made elsewhere —in Redis, which then failed to
   * record it—: kept here, so this process still answers it (BI-367).
   */
  remember(
    key: string,
    fingerprint: string,
    ref: IdempotentRef,
    ttlMs: number,
  ): void {
    this.entries.set(key, {
      entry: { s: 'done', f: fingerprint, r: ref },
      expiresAt: this.now() + ttlMs,
    });
  }

  private live(key: string): StoredEntry | undefined {
    const found = this.entries.get(key);
    if (!found) return undefined;
    if (found.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return found.entry;
  }

  private sweep(): void {
    const now = this.now();
    this.sweptAt = now;
    for (const [key, { expiresAt }] of this.entries) {
      if (expiresAt <= now) this.entries.delete(key);
    }
  }
}
