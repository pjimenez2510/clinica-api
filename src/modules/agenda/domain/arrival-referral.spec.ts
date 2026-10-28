import { describe, expect, it } from 'vitest';

import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../../shared/domain/clinic-time';

import { ReferralDateInFutureError } from './agenda.errors';
import { planArrivalReferral } from './arrival-referral';

/** Every date here comes from the clock: no date is written by hand. */
const NOW = new Date();
const TODAY = clinicalDateOf(NOW);
const USER = '00000000-0000-4000-8000-000000000004';

describe('the referral of an arrival (AG-201)', () => {
  it('AG-201 records the origin, the date and the reason with who and when', () => {
    const record = planArrivalReferral(
      {
        origin: 'Centro de Salud Tipo C',
        referredOn: addDays(TODAY, -3),
        reason: 'Valoración por cardiología',
      },
      NOW,
      USER,
    );

    expect(record).toEqual({
      origin: 'Centro de Salud Tipo C',
      referredOn: addDays(TODAY, -3),
      reason: 'Valoración por cardiología',
      recordedById: USER,
      recordedAt: NOW,
    });
  });

  it('AG-201 takes the date and the reason as optional, and an empty reason as none', () => {
    const record = planArrivalReferral(
      { origin: 'Hospital del IESS', reason: '' },
      NOW,
      USER,
    );

    expect(record.referredOn).toBeNull();
    expect(record.reason).toBeNull();
  });

  it('AG-201 admits a referral dated the very day of the arrival', () => {
    expect(
      planArrivalReferral(
        { origin: 'Centro de Salud Tipo C', referredOn: TODAY },
        NOW,
        USER,
      ).referredOn,
    ).toBe(TODAY);
  });

  it('AG-201 refuses a referral dated after the clinical day of the arrival, per field', () => {
    let refusal: unknown;
    try {
      planArrivalReferral(
        { origin: 'Centro de Salud Tipo C', referredOn: addDays(TODAY, 1) },
        NOW,
        USER,
      );
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(ReferralDateInFutureError);
    expect((refusal as ReferralDateInFutureError).fieldErrors?.[0]?.field).toBe(
      'referral.referredOn',
    );
  });

  it('AG-201 reads the day of the arrival in America/Guayaquil: at 23:30 local it is still today', () => {
    // 23:30 in Guayaquil is already tomorrow in UTC. Judged in UTC, today's
    // date would pass and tomorrow's would too.
    const lateEvening = atWallClock(TODAY, WallClockTime.parse('23:30'));

    expect(
      planArrivalReferral(
        { origin: 'Centro de Salud Tipo C', referredOn: TODAY },
        lateEvening,
        USER,
      ).referredOn,
    ).toBe(TODAY);
    expect(() =>
      planArrivalReferral(
        { origin: 'Centro de Salud Tipo C', referredOn: addDays(TODAY, 1) },
        lateEvening,
        USER,
      ),
    ).toThrow(ReferralDateInFutureError);
  });
});
