import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import {
  ANNOUNCES_CLINICAL_CHANGE_KEY,
  type ClinicalChangeTarget,
} from '../../../shared/events/announces-clinical-change';

import { NoKnownAllergiesController } from './no-known-allergies.controller';
import { PatientAllergyController } from './patient-allergy.controller';
import { PatientHistoryController } from './patient-history.controller';

const reflector = new Reflector();

/** What the interceptor will read for this handler, as Nest resolves it. */
function targetOf(
  controller: abstract new (...args: never[]) => unknown,
  handler: string,
): ClinicalChangeTarget | null | undefined {
  const method = (controller.prototype as Record<string, () => unknown>)[handler]!; // prettier-ignore
  return reflector.getAllAndOverride(ANNOUNCES_CLINICAL_CHANGE_KEY, [
    method,
    controller,
  ]);
}

describe('qué rutas de los antecedentes anuncian su cambio', () => {
  it('EN-286: las alergias, «sin alergias conocidas» y los antecedentes anuncian la ficha de la ruta', () => {
    const patient = { subject: 'patient', param: 'patientId' };
    expect(targetOf(NoKnownAllergiesController, 'assertNoKnownAllergies')).toEqual(patient); // prettier-ignore
    expect(targetOf(PatientAllergyController, 'record')).toEqual(patient);
    expect(targetOf(PatientAllergyController, 'refute')).toEqual(patient);
    expect(targetOf(PatientHistoryController, 'record')).toEqual(patient);
    expect(targetOf(PatientHistoryController, 'refute')).toEqual(patient);
  });
});
