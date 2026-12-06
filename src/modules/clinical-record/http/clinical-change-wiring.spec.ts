import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import {
  ANNOUNCES_CLINICAL_CHANGE_KEY,
  type ClinicalChangeTarget,
} from '../../../shared/events/announces-clinical-change';

import { NoKnownAllergiesController } from './no-known-allergies.controller';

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
  it('EN-286: las alergias anuncian la ficha de la ruta', () => {
    expect(targetOf(NoKnownAllergiesController, 'assertNoKnownAllergies')).toEqual({ subject: 'patient', param: 'patientId' }); // prettier-ignore
  });
});
