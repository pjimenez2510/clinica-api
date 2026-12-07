import { describe, expect, it } from 'vitest';

import {
  LOCKOUT_WINDOW_MS,
  MAX_WRONG_PASSWORDS,
} from '../domain/practitioner-signing';
import { InMemorySignatureLockout } from './in-memory.signature-lockout';

describe('DOC-143 el bloqueo por claves erradas', () => {
  it('DOC-143 cinco intentos en la ventana bloquean; al salir de la ventana, se desbloquea', () => {
    const lockout = new InMemorySignatureLockout();
    const start = new Date();
    const at = (ms: number) => new Date(start.getTime() + ms);

    for (let i = 0; i < MAX_WRONG_PASSWORDS - 1; i++) expect(lockout.reserve('u', at(i))).toBe(true); // prettier-ignore
    expect(lockout.isLocked('u', at(10))).toBe(false);
    expect(lockout.reserve('u', at(10))).toBe(true);
    expect(lockout.isLocked('u', at(11))).toBe(true);
    // Locked: the sixth is not reserved, and not counted either.
    expect(lockout.reserve('u', at(11))).toBe(false);
    // Another user is not affected.
    expect(lockout.reserve('v', at(11))).toBe(true);
    // The first attempt leaves the window: four remain, unlocked.
    expect(lockout.isLocked('u', at(LOCKOUT_WINDOW_MS + 1))).toBe(false);
  });

  it('DOC-140 DOC-143 devolver un intento lo descuenta; limpiar borra la cuenta', () => {
    const lockout = new InMemorySignatureLockout();
    const now = new Date();
    const at = (ms: number) => new Date(now.getTime() + ms);
    for (let i = 0; i < MAX_WRONG_PASSWORDS; i++) lockout.reserve('u', at(i)); // prettier-ignore
    expect(lockout.isLocked('u', at(9))).toBe(true);

    lockout.release('u', at(MAX_WRONG_PASSWORDS - 1));
    expect(lockout.isLocked('u', at(9))).toBe(false);
    // Releasing an attempt that was never reserved changes nothing.
    lockout.release('u', at(999));
    expect(lockout.reserve('u', at(10))).toBe(true);
    expect(lockout.isLocked('u', at(11))).toBe(true);

    lockout.clear('u');
    expect(lockout.isLocked('u', at(11))).toBe(false);
  });
});
