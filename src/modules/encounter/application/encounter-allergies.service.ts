import { Inject, Injectable } from '@nestjs/common';

import {
  SURVIVING_CHART_ALLERGY_READER,
  type ActiveAllergy,
  type SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';

/**
 * EN-081, EN-237. The active allergies the opening of an attention carries,
 * read through the shared port, so `encounter` never learns where an allergy
 * is stored (BA-3: the allergies belong to `clinical-record`).
 *
 * ⚠️ NOT AUDITED HERE. Opening the attention is the accountable read and it
 * is already recorded; a second entry for a payload that arrived as part of
 * the first would double every consultation's trail (EN-123).
 */
@Injectable()
export class EncounterAllergiesService {
  constructor(
    @Inject(SURVIVING_CHART_ALLERGY_READER)
    private readonly allergies: SurvivingChartAllergyReader,
  ) {}

  /** EN-237. From the SURVIVING chart of `patientId`. */
  activeForSurvivorOf(patientId: string): Promise<readonly ActiveAllergy[]> {
    return this.allergies.activeForSurvivorOf(patientId);
  }
}
