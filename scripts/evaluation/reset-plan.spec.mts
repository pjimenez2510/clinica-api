import { describe, expect, it } from 'vitest';

import { Cedula } from '../../src/shared/domain/value-objects/cedula.vo.ts';

import {
  ADMIN_CEDULA,
  backupFileName,
  clinicToday,
  databaseOf,
  refusalToReset,
  staffAccounts,
  syntheticCedula,
} from './reset-plan.mts';

const ok = {
  host: 'localhost',
  database: 'clinica_reinicio',
  sriEnvironment: '1',
  confirmed: true,
};

describe('refusalToReset', () => {
  it('lets a confirmed local clinic base be reset', () => {
    expect(refusalToReset(ok)).toBeNull();
    expect(refusalToReset({ ...ok, database: 'clinica' })).toBeNull();
  });

  it('refuses a remote host, clinica_sri, a foreign base, SRI production and no confirmation', () => {
    expect(refusalToReset({ ...ok, host: 'db.example.com' })).toMatch(/esta máquina/); // prettier-ignore
    expect(refusalToReset({ ...ok, database: 'clinica_sri' })).toMatch(/clinica_sri/); // prettier-ignore
    expect(refusalToReset({ ...ok, database: 'postgres' })).toMatch(/no es una base/); // prettier-ignore
    expect(refusalToReset({ ...ok, sriEnvironment: '2' })).toMatch(/SRI_ENVIRONMENT/); // prettier-ignore
    expect(refusalToReset({ ...ok, confirmed: false })).toMatch(/confirmación/);
  });
});

describe('databaseOf', () => {
  it('reads host and database from a PostgreSQL URL', () => {
    expect(databaseOf('postgresql://u:p@localhost:5432/clinica_x?schema=public')).toEqual({ host: 'localhost', database: 'clinica_x' }); // prettier-ignore
    expect(databaseOf('postgresql://u:p@localhost:5432/')).toBeNull();
    expect(databaseOf(undefined)).toBeNull();
  });
});

describe('backupFileName', () => {
  it('stamps the wall clock of Ecuador, not UTC', () => {
    // 03:30 UTC on the 27th is still 22:30 of the 26th in Guayaquil (UTC-5).
    const now = new Date(Date.UTC(2026, 9, 27, 3, 30, 7));
    expect(backupFileName('clinica', now)).toBe(
      'clinica-20261026-223007.sql.gz',
    );
    expect(clinicToday(now).toISOString()).toBe('2026-10-26T00:00:00.000Z');
  });
});

describe('staffAccounts', () => {
  it('numbers the four accounts of clinic N', () => {
    const accounts = staffAccounts(2);
    expect(accounts.map((a) => a.email)).toEqual([
      'medico2@clinica.ec',
      'enfermero2@clinica.ec',
      'recepcion2@clinica.ec',
      'caja2@clinica.ec',
    ]);
    expect(accounts.map((a) => `${a.firstName} ${a.lastName}`)).toContain('Médico 2'); // prettier-ignore
    expect(accounts.map((a) => `${a.firstName} ${a.lastName}`)).toContain('Enfermero 2'); // prettier-ignore
    expect(accounts.filter((a) => a.practitioner).map((a) => a.role)).toEqual(['MEDICO']); // prettier-ignore
  });

  it('gives every account a valid and distinct cedula', () => {
    const cedulas = [ADMIN_CEDULA, ...[1, 2, 999].flatMap((n) => staffAccounts(n).map((a) => a.cedula))]; // prettier-ignore
    for (const cedula of cedulas) expect(Cedula.isValid(cedula)).toBe(true);
    expect(new Set(cedulas).size).toBe(cedulas.length);
    expect(syntheticCedula(1, 1)).toHaveLength(10);
  });

  it('refuses a number out of range', () => {
    expect(() => staffAccounts(0)).toThrow();
    expect(() => staffAccounts(1.5)).toThrow();
    expect(() => staffAccounts(1000)).toThrow();
  });
});
