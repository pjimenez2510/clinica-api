import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

import { ClinicalRecordModule } from './clinical-record.module';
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
