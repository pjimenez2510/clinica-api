import { describe, expect, it } from 'vitest';

import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../../shared/domain/clinic-time';

import { assertIssuerLicensed } from './issuer-licence';
import { OrderIssuerNotLicensedError } from './orders.errors';

/** A `date` column as Prisma hands it back: UTC midnight of the day it names. */
function dayColumn(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/**
 * ORD-192, ST-002, REQ-041, D-437 §1. Every case is anchored to the clinic's
 * day of the run, never to a date typed here.
 */
describe('assertIssuerLicensed', () => {
  const today = () => clinicalDateOf(new Date());
  const inForce = () => dayColumn(addDays(today(), 30));

  it('ORD-192 rechaza emitir sin número de registro ACESS, aunque tenga caducidad', () => {
    expect(() =>
      assertIssuerLicensed(
        { acessRegistration: null, acessExpiresOn: inForce() },
        new Date(),
      ),
    ).toThrow(OrderIssuerNotLicensedError);
  });

  it('ORD-192 rechaza emitir con el número de registro ACESS en blanco', () => {
    expect(() =>
      assertIssuerLicensed(
        { acessRegistration: '   ', acessExpiresOn: inForce() },
        new Date(),
      ),
    ).toThrow(OrderIssuerNotLicensedError);
  });

  it('ORD-192 rechaza emitir sin fecha de caducidad del registro ACESS (ST-002)', () => {
    expect(() =>
      assertIssuerLicensed(
        { acessRegistration: 'ACESS-1001', acessExpiresOn: null },
        new Date(),
      ),
    ).toThrow(OrderIssuerNotLicensedError);
  });

  it('ORD-192 rechaza emitir con el registro ACESS vencido ayer en Ecuador', () => {
    expect(() =>
      assertIssuerLicensed(
        {
          acessRegistration: 'ACESS-1001',
          acessExpiresOn: dayColumn(addDays(today(), -1)),
        },
        new Date(),
      ),
    ).toThrow(OrderIssuerNotLicensedError);
  });

  it('ORD-192 admite emitir el día en que caduca, también a las 23:30 de Guayaquil', () => {
    // At 23:30 in Guayaquil the UTC date is already tomorrow: judged in UTC the
    // registration would lapse a day early.
    const day = today();
    expect(() =>
      assertIssuerLicensed(
        { acessRegistration: 'ACESS-1001', acessExpiresOn: dayColumn(day) },
        atWallClock(day, WallClockTime.of(23, 30)),
      ),
    ).not.toThrow();
  });
});
