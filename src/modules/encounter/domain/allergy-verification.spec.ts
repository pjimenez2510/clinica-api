import { describe, expect, it } from 'vitest';

import { newVerification } from './allergy-verification';
import { AllergyInformantRequiredError } from './encounter.errors';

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
