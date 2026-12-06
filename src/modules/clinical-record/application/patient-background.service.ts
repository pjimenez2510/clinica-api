import { Inject, Injectable } from '@nestjs/common';

import type {
  AllergyAbsenceAssertion,
  HistoryView,
  PatientBackgroundReader,
} from '../../../shared/contracts/patient-background.port';
import {
  PATIENT_ALLERGY_REPOSITORY,
  type PatientAllergyRepository,
} from '../domain/patient-allergy.repository';
import {
  PATIENT_HISTORY_REPOSITORY,
  type PatientHistoryRepository,
} from '../domain/patient-history.repository';

/**
 * `PATIENT_BACKGROUND_READER` answered by the owner of the tables (BA-3): the
 * same two repository reads the chart summary and the signed snapshot made
 * before, nothing added. Read-only by construction: it holds the ports, never
 * calls their writes, and audits nothing (EN-123).
 */
@Injectable()
export class PatientBackgroundService implements PatientBackgroundReader {
  constructor(
    @Inject(PATIENT_ALLERGY_REPOSITORY)
    private readonly allergies: PatientAllergyRepository,
    @Inject(PATIENT_HISTORY_REPOSITORY)
    private readonly history: PatientHistoryRepository,
  ) {}

  standingAbsenceFor(chartId: string): Promise<AllergyAbsenceAssertion | null> {
    return this.allergies.standingAbsenceFor(chartId);
  }

  activeHistoryFor(chartId: string): Promise<HistoryView[]> {
    return this.history.activeFor(chartId);
  }
}
