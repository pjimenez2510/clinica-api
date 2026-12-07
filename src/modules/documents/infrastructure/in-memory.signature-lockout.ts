import { Injectable } from '@nestjs/common';

import {
  LOCKOUT_WINDOW_MS,
  MAX_WRONG_PASSWORDS,
  type SignatureLockout,
} from '../domain/practitioner-signing';

/**
 * DOC-143. Wrong passwords per user in a sliding window, held IN THE PROCESS.
 *
 * ⚠️ A KNOWN LIMIT, NOT AN OVERSIGHT: with several replicas of the API each
 * counts on its own, and a restart forgets. The clinic runs ONE API process;
 * the lock is there to stop a guesser at the keyboard of an open session, and
 * the accredited entity's own .p12 is what makes guessing slow. The
 * throttler's storage was weighed and does not fit: it cannot be read
 * without counting a hit.
 */
@Injectable()
export class InMemorySignatureLockout implements SignatureLockout {
  private readonly failures = new Map<string, number[]>();

  isLocked(userId: string, now: Date): boolean {
    return this.recent(userId, now).length >= MAX_WRONG_PASSWORDS;
  }

  recordFailure(userId: string, now: Date): void {
    this.failures.set(userId, [...this.recent(userId, now), now.getTime()]);
  }

  clear(userId: string): void {
    this.failures.delete(userId);
  }

  private recent(userId: string, now: Date): number[] {
    const since = now.getTime() - LOCKOUT_WINDOW_MS;
    const kept = (this.failures.get(userId) ?? []).filter((at) => at > since);
    if (kept.length === 0) this.failures.delete(userId);
    else this.failures.set(userId, kept);
    return kept;
  }
}
