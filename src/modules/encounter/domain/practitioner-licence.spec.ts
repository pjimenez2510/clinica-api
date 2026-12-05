import { describe, expect, it } from 'vitest';

import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../../shared/domain/clinic-time';

import { PractitionerNotLicensedError } from './encounter.errors';
import {
  afterDischargeRefusalOf,
  assertLicensedOn,
} from './practitioner-licence';

/** A `date` column as Prisma hands it back: UTC midnight of the day it names. */
function dayColumn(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/**
 * EN-029, ST-002, REQ-041. Every case is anchored to the clinic's day of the
 * run, never to a date typed here.
 */
describe('assertLicensedOn', () => {
  const today = () => clinicalDateOf(new Date());

  it('EN-029 rechaza firmar sin fecha de caducidad del registro ACESS (ST-002)', () => {
    expect(() =>
      assertLicensedOn(
        { acessRegistration: 'ACESS-1001', acessExpiresOn: null },
        new Date(),
      ),
    ).toThrow(PractitionerNotLicensedError);
  });

  it('EN-029 rechaza firmar sin número de registro ACESS, aunque tenga caducidad', () => {
    const inForce = dayColumn(addDays(today(), 30));
    expect(() =>
      assertLicensedOn(
        { acessRegistration: null, acessExpiresOn: inForce },
        new Date(),
      ),
    ).toThrow(PractitionerNotLicensedError);
  });

  it('EN-029 rechaza firmar con el número de registro ACESS en blanco', () => {
    const inForce = dayColumn(addDays(today(), 30));
    expect(() =>
      assertLicensedOn(
        { acessRegistration: '   ', acessExpiresOn: inForce },
        new Date(),
      ),
    ).toThrow(PractitionerNotLicensedError);
  });

  it('EN-029 rechaza firmar con el registro ACESS vencido ayer en Ecuador', () => {
    const yesterday = dayColumn(addDays(today(), -1));
    expect(() =>
      assertLicensedOn(
        { acessRegistration: 'ACESS-1001', acessExpiresOn: yesterday },
        new Date(),
      ),
    ).toThrow(PractitionerNotLicensedError);
  });

  it('EN-029 admite firmar el día en que caduca, también a las 23:30 de Guayaquil', () => {
    // At 23:30 in Guayaquil the UTC date is already tomorrow: judged in UTC the
    // registration would lapse a day early.
    const day = today();
    const lateEvening = atWallClock(day, WallClockTime.of(23, 30));
    expect(() =>
      assertLicensedOn(
        { acessRegistration: 'ACESS-1001', acessExpiresOn: dayColumn(day) },
        lateEvening,
      ),
    ).not.toThrow();
  });
});

describe('afterDischargeRefusalOf', () => {
  it('EN-212 y EN-228 tratan la caducidad nula como registro no vigente (D-140.4)', () => {
    expect(
      afterDischargeRefusalOf(
        true,
        { acessRegistration: 'ACESS-1001', acessExpiresOn: null },
        new Date(),
      ),
    ).toBe('NOT_LICENSED');
  });

  it('EN-212 deja corregir a quien firma con registro vigente', () => {
    const inForce = dayColumn(addDays(clinicalDateOf(new Date()), 1));
    expect(
      afterDischargeRefusalOf(
        true,
        { acessRegistration: 'ACESS-1001', acessExpiresOn: inForce },
        new Date(),
      ),
    ).toBeUndefined();
  });
});
