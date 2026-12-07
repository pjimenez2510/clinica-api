import { Injectable } from '@nestjs/common';

import {
  LOCKOUT_WINDOW_MS,
  MAX_WRONG_PASSWORDS,
  type SignatureLockout,
} from '../domain/practitioner-signing';

/**
 * DOC-143. Attempts per user in a sliding window, held IN THE PROCESS. An
 * attempt is reserved before the password is tried and counts until settled:
 * Node runs `reserve` to the end before any other request, so a burst of
 * parallel signatures cannot all pass the check.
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
  private readonly attempts = new Map<string, number[]>();

  isLocked(userId: string, now: Date): boolean {
    return this.recent(userId, now).length >= MAX_WRONG_PASSWORDS;
  }

  reserve(userId: string, now: Date): boolean {
    if (this.isLocked(userId, now)) return false;
    this.attempts.set(userId, [...this.recent(userId, now), now.getTime()]);
    return true;
  }

  release(userId: string, at: Date): void {
    const kept = [...(this.attempts.get(userId) ?? [])];
    const index = kept.lastIndexOf(at.getTime());
    if (index === -1) return;
    kept.splice(index, 1);
    if (kept.length === 0) this.attempts.delete(userId);
    else this.attempts.set(userId, kept);
  }

  clear(userId: string): void {
    this.attempts.delete(userId);
  }

  private recent(userId: string, now: Date): number[] {
    const since = now.getTime() - LOCKOUT_WINDOW_MS;
    const kept = (this.attempts.get(userId) ?? []).filter((at) => at > since);
    if (kept.length === 0) this.attempts.delete(userId);
    else this.attempts.set(userId, kept);
    return kept;
  }
}
