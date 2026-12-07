import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

import { CLINICAL_HISTORY_READER } from '../../shared/clinical/clinical-history.port';

import { ClinicalRecordModule } from './clinical-record.module';
import { AssistantHistoryController } from './http/clinical-history.controller';
import { NoKnownAllergiesController } from './http/no-known-allergies.controller';
import { PatientAllergyController } from './http/patient-allergy.controller';

describe('el orden de los controladores del módulo', () => {
  it('EN-325 «sin alergias conocidas» se registra antes que las alergias, o none-known/confirm caería en :allergyId/confirm', () => {
    const controllers = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      ClinicalRecordModule,
    ) as unknown[];

    expect(
      controllers.indexOf(NoKnownAllergiesController),
    ).toBeGreaterThanOrEqual(0);
    expect(controllers.indexOf(NoKnownAllergiesController)).toBeLessThan(
      controllers.indexOf(PatientAllergyController),
    );
  });
});

describe('la historia sin modelo, traída del asistente (A11, corte 2)', () => {
  it('AS-200 AS-539 la sirve este módulo y da su lector al asistente', () => {
    const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, ClinicalRecordModule) as unknown[]; // prettier-ignore
    const exported = Reflect.getMetadata(MODULE_METADATA.EXPORTS, ClinicalRecordModule) as unknown[]; // prettier-ignore

    expect(controllers).toContain(AssistantHistoryController);
    expect(exported).toContain(CLINICAL_HISTORY_READER);
  });
});
