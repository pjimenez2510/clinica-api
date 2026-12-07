import { describe, expect, it } from 'vitest';

import {
  LOCKOUT_WINDOW_MS,
  MAX_WRONG_PASSWORDS,
} from '../domain/practitioner-signing';
import { InMemorySignatureLockout } from './in-memory.signature-lockout';

describe('DOC-143 el bloqueo por claves erradas', () => {
  it('DOC-143 cinco fallos en la ventana bloquean; al salir de la ventana, se desbloquea', () => {
    const lockout = new InMemorySignatureLockout();
    const start = new Date();
    const at = (ms: number) => new Date(start.getTime() + ms);

    for (let i = 0; i < MAX_WRONG_PASSWORDS - 1; i++) lockout.recordFailure('u', at(i)); // prettier-ignore
    expect(lockout.isLocked('u', at(10))).toBe(false);
    lockout.recordFailure('u', at(10));
    expect(lockout.isLocked('u', at(11))).toBe(true);
    // Another user is not affected.
    expect(lockout.isLocked('v', at(11))).toBe(false);
    // The first failure leaves the window: four remain, unlocked.
    expect(lockout.isLocked('u', at(LOCKOUT_WINDOW_MS + 1))).toBe(false);
  });

  it('DOC-143 limpiar borra la cuenta del usuario', () => {
    const lockout = new InMemorySignatureLockout();
    const now = new Date();
    for (let i = 0; i < MAX_WRONG_PASSWORDS; i++) lockout.recordFailure('u', now); // prettier-ignore
    lockout.clear('u');
    expect(lockout.isLocked('u', now)).toBe(false);
  });
});
