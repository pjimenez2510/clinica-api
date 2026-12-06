import { describe, expect, it } from 'vitest';

import {
  newVerification,
  reactivatedVerification,
} from './allergy-verification';
import { AllergyInformantRequiredError } from './clinical-record.errors';

describe('newVerification', () => {
  it('EN-323 lo que registra quien no prescribe nace sin confirmar, con quién lo dijo', () => {
    expect(newVerification(false, 'COMPANION')).toEqual({
      status: 'UNCONFIRMED',
      informant: 'COMPANION',
    });
  });

  it('EN-323 quien no prescribe tiene que decir quién lo dijo', () => {
    expect(() => newVerification(false, undefined)).toThrow(
      AllergyInformantRequiredError,
    );
  });

  it('EN-323 quien prescribe la registra confirmada, y quién lo dijo es opcional', () => {
    expect(newVerification(true, undefined)).toEqual({
      status: 'CONFIRMED',
      informant: null,
    });
    expect(newVerification(true, 'PATIENT')).toEqual({
      status: 'CONFIRMED',
      informant: 'PATIENT',
    });
  });
});

describe('reactivatedVerification', () => {
  const confirmed = { status: 'CONFIRMED', informant: null } as const;

  it('EN-330 sin record:write, una confirmada vuelve sin confirmar con quién lo dijo ahora', () => {
    expect(reactivatedVerification(confirmed, false, 'COMPANION')).toEqual({
      status: 'UNCONFIRMED',
      informant: 'COMPANION',
    });
    // Sin enviarlo, el que ya tenía.
    expect(
      reactivatedVerification({ status: 'CONFIRMED', informant: 'PATIENT' }, false, undefined), // prettier-ignore
    ).toEqual({ status: 'UNCONFIRMED', informant: 'PATIENT' });
  });

  it('EN-330 sin record:write y sin nadie que lo haya dicho, ALLERGY_INFORMANT_REQUIRED', () => {
    expect(() => reactivatedVerification(confirmed, false, undefined)).toThrow(
      AllergyInformantRequiredError,
    );
  });

  it('EN-330 con record:write, o si ya estaba sin confirmar, no cambia (control)', () => {
    expect(reactivatedVerification(confirmed, true, 'PATIENT')).toBeNull();
    expect(
      reactivatedVerification({ status: 'UNCONFIRMED', informant: 'PATIENT' }, false, 'COMPANION'), // prettier-ignore
    ).toBeNull();
  });
});
