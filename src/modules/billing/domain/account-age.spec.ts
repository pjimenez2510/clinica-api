import { describe, expect, it } from 'vitest';

import {
  addDays,
  atWallClock,
  clinicalDateOf,
  WallClockTime,
} from '../../../shared/domain/clinic-time';

import { pendingAgeDays } from './account-age';

describe('pendingAgeDays', () => {
  const today = clinicalDateOf(new Date());
  const yesterday = addDays(today, -1);

  it('BI-327 lo de ayer a las 21:00 de Guayaquil tiene un día a las 08:00 de hoy, aunque no hayan pasado 24 horas', () => {
    const reached = atWallClock(yesterday, WallClockTime.of(21, 0));
    const now = atWallClock(today, WallClockTime.of(8, 0));

    expect(pendingAgeDays('AWAITING', reached, now)).toBe(1);
  });

  it('BI-327 el mismo día de Ecuador es 0, aunque en UTC ya sea el día siguiente', () => {
    // 19:30 in Guayaquil is 00:30 UTC of the next day.
    const reached = atWallClock(today, WallClockTime.of(8, 0));
    const now = atWallClock(today, WallClockTime.of(19, 30));

    expect(pendingAgeDays('OPEN', reached, now)).toBe(0);
  });

  it('BI-327 una cuenta liquidada o anulada no tiene antigüedad', () => {
    const reached = atWallClock(addDays(today, -10), WallClockTime.of(10, 0));
    const now = atWallClock(today, WallClockTime.of(10, 0));

    expect(pendingAgeDays('OPEN', reached, now)).toBe(10);
    expect(pendingAgeDays('SETTLED', reached, now)).toBeNull();
    expect(pendingAgeDays('CANCELLED', reached, now)).toBeNull();
  });
});
