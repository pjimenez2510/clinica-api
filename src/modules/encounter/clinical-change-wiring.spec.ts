import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import {
  ANNOUNCES_CLINICAL_CHANGE_KEY,
  type ClinicalChangeTarget,
} from '../../shared/events/announces-clinical-change';

import { ClinicalCodingController } from './clinical-coding.controller';
import { ClinicalNoteController } from './clinical-note.controller';
import { HivTestController } from './hiv-test.controller';
import { PatientAllergyController } from './patient-allergy.controller';
import { ViolenceScreeningController } from './violence-screening.controller';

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

describe('qué rutas de la atención anuncian su cambio', () => {
  it('EN-285: los diagnósticos y la codificación anuncian la atención de la ruta', () => {
    expect(targetOf(ClinicalCodingController, 'correctEncounterCoding')).toEqual({ subject: 'encounter', param: 'encounterId' }); // prettier-ignore
  });

  it('EN-285: enmendar y retirar la nota anuncian; el borrador, que se guarda solo, no', () => {
    expect(targetOf(ClinicalNoteController, 'amend')).toEqual({ subject: 'encounter', param: 'encounterId' }); // prettier-ignore
    expect(targetOf(ClinicalNoteController, 'retract')).toEqual({ subject: 'encounter', param: 'encounterId' }); // prettier-ignore
    expect(targetOf(ClinicalNoteController, 'update')).toBeUndefined();
  });

  it('EN-285: el tamizaje de violencia y la prueba de VIH no anuncian nada', () => {
    for (const controller of [ViolenceScreeningController, HivTestController]) {
      expect(Reflect.getMetadata(ANNOUNCES_CLINICAL_CHANGE_KEY, controller)).toBeUndefined(); // prettier-ignore
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const member: unknown = Reflect.get(controller.prototype, name); // prettier-ignore
        if (typeof member !== 'function') continue;
        expect(Reflect.getMetadata(ANNOUNCES_CLINICAL_CHANGE_KEY, member)).toBeUndefined(); // prettier-ignore
      }
    }
  });

  it('EN-286: las alergias anuncian la ficha de la ruta', () => {
    expect(targetOf(PatientAllergyController, 'assertNoKnownAllergies')).toEqual({ subject: 'patient', param: 'patientId' }); // prettier-ignore
  });
});
