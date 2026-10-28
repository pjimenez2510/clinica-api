import { describe, expect, it } from 'vitest';

import { fieldsBeyondMinimal } from './minimal-registration';
import type { NewPatient } from './patient.repository';

const minimal: NewPatient = {
  familyName: 'Guamán',
  secondFamilyName: 'Andrade',
  givenName: 'María',
  secondGivenName: 'José',
  sex: 'FEMALE',
  birthDate: new Date('1990-03-01T00:00:00Z'), // fecha-fija: a birth date, a calendar fact
  birthDateEstimated: true,
  identifier: { type: 'CEDULA', issuingCountry: 'ECU', value: '1710034065' },
};

describe('PA-084 el alta mínima de quien registra llegadas', () => {
  it('PA-084 admite nombres, documento, sexo y fecha de nacimiento, aunque sea estimada', () => {
    expect(fieldsBeyondMinimal(minimal)).toEqual([]);
    expect(fieldsBeyondMinimal({ ...minimal, identifier: undefined })).toEqual([]); // prettier-ignore
  });

  it('PA-084 nombra lo que va más allá: el RDACAA, el contacto y el vínculo con la madre', () => {
    expect(
      fieldsBeyondMinimal({
        ...minimal,
        phone: '0991234567',
        ethnicityConceptId: 'x',
        motherPatientId: 'y',
      }),
    ).toEqual(['ethnicityConceptId', 'motherPatientId', 'phone']);
  });

  it('PA-084 un campo mandado vacío (null) no es un dato: no se rechaza', () => {
    expect(
      fieldsBeyondMinimal({ ...minimal, phone: null } as unknown as NewPatient),
    ).toEqual([]);
  });
});
