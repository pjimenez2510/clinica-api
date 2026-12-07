import { type DynamicModule, Module, type Type } from '@nestjs/common';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ALLERGY_ABSENCE_READER } from '../../shared/clinical/allergy-absence.port';
import { CHART_BACKGROUND_READER } from '../../shared/clinical/chart-background.port';
import {
  CLINICAL_HISTORY_CLOCK,
  CLINICAL_HISTORY_READER,
} from '../../shared/clinical/clinical-history.port';
import {
  ACTIVE_ALLERGY_READER,
  SURVIVING_CHART_ALLERGY_READER,
} from '../../shared/clinical/patient-allergy.port';
import { PATIENT_BACKGROUND_READER } from '../../shared/contracts/patient-background.port';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';

import { ClinicalHistoryService } from './application/clinical-history.service';
import { NoKnownAllergiesService } from './application/no-known-allergies.service';
import { PatientAllergyService } from './application/patient-allergy.service';
import { PatientBackgroundService } from './application/patient-background.service';
import { PatientHistoryService } from './application/patient-history.service';
import { PATIENT_ALLERGY_REPOSITORY } from './domain/patient-allergy.repository';
import { PATIENT_HISTORY_REPOSITORY } from './domain/patient-history.repository';
import { AssistantHistoryController } from './http/clinical-history.controller';
import { NoKnownAllergiesController } from './http/no-known-allergies.controller';
import { PatientAllergyController } from './http/patient-allergy.controller';
import { PatientHistoryController } from './http/patient-history.controller';
import { PrismaActiveAllergyReader } from './infrastructure/prisma-active-allergy.reader';
import { PrismaChartBackgroundReader } from './infrastructure/prisma-chart-background.reader';
import { PrismaClinicalHistoryReader } from './infrastructure/prisma-clinical-history.reader';
import { PrismaPatientAllergyRepository } from './infrastructure/prisma-patient-allergy.repository';
import { PrismaPatientHistoryRepository } from './infrastructure/prisma-patient-history.repository';
import { PrismaAllergyAbsenceReader } from './infrastructure/standing-allergy-absence';

/**
 * The patient's background: allergies, «sin alergias conocidas» and the
 * personal and family history (EN-080 to EN-087, EN-224 to EN-226, EN-323,
 * EN-324). Cut out of `encounter` (audit BA-3, A11): none of it shares a
 * transaction with the attention, and it is a state of the PERSON, read in
 * every attention, not a piece of one.
 *
 * Owns `patient_allergy`, `patient_allergy_absence` and `patient_history`
 * (ADR-011). Its AG are still declared in `encounter/SPEC.md` as `EN-###`
 * (see `SPEC.md` here).
 *
 * WHAT IT GIVES OTHERS, by token and never by class (ADR-008 amendment of
 * 23-11, rule 6):
 *  - `PATIENT_BACKGROUND_READER` — «sin alergias conocidas» and the active
 *    history, for the chart summary and the snapshot a signed note freezes;
 *  - `SURVIVING_CHART_ALLERGY_READER` — the active allergies from the
 *    surviving chart (EN-237), the band of the attention, the receta's check
 *    (`prescription`) and the assistant;
 *  - `ALLERGY_ABSENCE_READER` — the standing «sin alergias conocidas»
 *    (EN-087), for the receta's screen (`prescription`), its paper
 *    (`documents`) and the assistant: one statement, never one per module
 *    (D-157.2);
 *  - `CHART_BACKGROUND_READER` — the chart's background as the assistant
 *    compares it with the conversation (AS-260 to AS-265);
 *  - `CLINICAL_HISTORY_READER` — the patient's results, medicines and
 *    earlier attentions, for the assistant's chart context (AS-539 to
 *    AS-545). The same reader serves «Historia» here (AS-200 to AS-207),
 *    moved out of `assistant` (A11, second cut): no model is called and
 *    nothing leaves the database.
 *
 * WHAT IT ASKS OF OTHERS: `PATIENT_CHART_LOOKUP`, from `patients`, the owner
 * of the chart — handed in by whoever composes the application, so this file
 * never names that module.
 *
 * ⚠️ IT WIRES AN ACCESS AUDIT RECORDER: reading the history and changing an
 * allergy are accountable acts (EN-319, EN-123), written by the use cases.
 */
@Module({
  controllers: [
    // Before `PatientAllergyController`: `allergies/none-known/confirm` would
    // otherwise reach `allergies/:allergyId/confirm`.
    NoKnownAllergiesController,
    PatientAllergyController,
    PatientHistoryController,
    // AS-200 to AS-207 (B1, D-256 §1). Outside the assistant's switch. The
    // class keeps its name: the `operationId` of the OpenAPI comes from it.
    AssistantHistoryController,
  ],
  providers: [
    PatientAllergyService,
    NoKnownAllergiesService,
    PatientHistoryService,
    PatientBackgroundService,
    ClinicalHistoryService,
    CurrentUserService,
    {
      provide: PATIENT_ALLERGY_REPOSITORY,
      useClass: PrismaPatientAllergyRepository,
    },
    {
      provide: PATIENT_HISTORY_REPOSITORY,
      useClass: PrismaPatientHistoryRepository,
    },
    {
      provide: PATIENT_BACKGROUND_READER,
      useExisting: PatientBackgroundService,
    },
    /**
     * EN-084. THE reader of the active allergies, for `encounter`,
     * `prescription` and `assistant`: «las alergias activas de una ficha» is
     * one statement, so the one that forgets `chartScope` and hides the
     * penicillin allergy of an absorbed chart cannot exist. Moved here from
     * `encounter` and then from `shared/` (audit A2); the others receive it
     * from this module.
     */
    { provide: ACTIVE_ALLERGY_READER, useClass: PrismaActiveAllergyReader },
    /**
     * EN-237. The band, the summary and the signed snapshot ask the
     * prescription's question —«from the surviving chart»— which the same
     * adapter answers: one statement for what is shown and what is checked.
     */
    {
      provide: SURVIVING_CHART_ALLERGY_READER,
      useExisting: ACTIVE_ALLERGY_READER,
    },
    // EN-087, PR-117, DOC-116. The standing «sin alergias conocidas».
    { provide: ALLERGY_ABSENCE_READER, useClass: PrismaAllergyAbsenceReader },
    // AS-260 to AS-265. The chart's background, for the assistant.
    { provide: CHART_BACKGROUND_READER, useClass: PrismaChartBackgroundReader }, // prettier-ignore
    // AS-200 to AS-207, AS-539. The history without a model, and for the assistant.
    { provide: CLINICAL_HISTORY_READER, useClass: PrismaClinicalHistoryReader }, // prettier-ignore
    { provide: CLINICAL_HISTORY_CLOCK, useValue: () => new Date() },
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
  ],
  exports: [
    PATIENT_BACKGROUND_READER,
    SURVIVING_CHART_ALLERGY_READER,
    ALLERGY_ABSENCE_READER,
    CHART_BACKGROUND_READER,
    CLINICAL_HISTORY_READER,
  ],
})
export class ClinicalRecordModule {
  /**
   * The table this module reads but does not own (ADR-011): `patient`, through
   * `PATIENT_CHART_LOOKUP`. Whoever composes the application hands in its
   * owner, so this file never names it and no `@Global` appears (M7).
   */
  static withOwners(owners: { charts: Type | DynamicModule }): DynamicModule {
    return {
      module: ClinicalRecordModule,
      imports: [owners.charts],
    };
  }
}
