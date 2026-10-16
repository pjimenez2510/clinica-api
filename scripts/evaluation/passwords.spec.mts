import { describe, expect, it } from 'vitest';

import { DEV_PASSWORD } from '../../prisma/seed.mts';

import { passwordsFor } from './passwords.mts';

const EMAILS = ['admin@clinica.ec', 'medico@clinica.ec', 'caja@clinica.ec'];

describe('evaluation passwords', () => {
  it('DATA-EVAL-5 production: a different random password per account, never the development one', () => {
    const result = passwordsFor(EMAILS, {
      production: true,
      development: false,
      shared: undefined,
    });
    expect(result.kind).toBe('random');
    const values = [...result.byEmail.values()];
    expect(new Set(values).size).toBe(EMAILS.length);
    for (const value of values) {
      expect(value).not.toBe(DEV_PASSWORD);
      expect(value.length).toBeGreaterThanOrEqual(16);
    }
  });

  it('DATA-EVAL-5 production refuses the development password and a shared one', () => {
    expect(() => passwordsFor(EMAILS, { production: true, development: true, shared: undefined })).toThrow(); // prettier-ignore
    expect(() => passwordsFor(EMAILS, { production: true, development: false, shared: 'una clave larga de prueba' })).toThrow(); // prettier-ignore
  });

  it('DATA-EVAL-5 control: outside production the development or shared password is allowed', () => {
    const dev = passwordsFor(EMAILS, { production: false, development: true, shared: undefined }); // prettier-ignore
    expect([...dev.byEmail.values()]).toEqual(EMAILS.map(() => DEV_PASSWORD));
    const shared = passwordsFor(EMAILS, { production: false, development: false, shared: 'una clave larga de prueba' }); // prettier-ignore
    expect(shared.kind).toBe('shared');
    expect(() => passwordsFor(EMAILS, { production: false, development: false, shared: 'corta' })).toThrow(); // prettier-ignore
    expect(passwordsFor(EMAILS, { production: false, development: false, shared: undefined }).kind).toBe('random'); // prettier-ignore
  });
});
