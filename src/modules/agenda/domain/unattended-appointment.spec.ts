import { describe, expect, it } from 'vitest';

import {
  type AttendanceFacts,
  unattendedReason,
} from './unattended-appointment';

const SITE = 'site-norte';

const attending: AttendanceFacts = {
  accountActive: true,
  practitionerActive: true,
  schedulable: true,
  siteIds: [SITE],
  attendScopes: [SITE],
};

describe('unattendedReason', () => {
  it('AG-220 no da motivo a quien puede atender en la sede (control positivo)', () => {
    expect(unattendedReason(attending, SITE)).toBeNull();
    // A grant for the whole clinic is enough (AG-218).
    expect(
      unattendedReason({ ...attending, attendScopes: [null] }, SITE),
    ).toBeNull();
  });

  it('AG-220 da un motivo por cita, el primero que se cumple en su orden', () => {
    expect(
      unattendedReason(
        {
          accountActive: false,
          practitionerActive: false,
          schedulable: false,
          siteIds: [],
          attendScopes: [],
        },
        SITE,
      ),
    ).toBe('ACCOUNT_INACTIVE');
    expect(
      unattendedReason(
        { ...attending, practitionerActive: false, siteIds: [] },
        SITE,
      ),
    ).toBe('PRACTITIONER_INACTIVE');
    expect(
      unattendedReason(
        { ...attending, siteIds: ['other'], attendScopes: [] },
        SITE,
      ),
    ).toBe('NOT_AT_SITE');
    expect(
      unattendedReason(
        { ...attending, attendScopes: ['other'], schedulable: false },
        SITE,
      ),
    ).toBe('CANNOT_ATTEND');
    expect(unattendedReason({ ...attending, schedulable: false }, SITE)).toBe(
      'NOT_BOOKING',
    );
  });
});
