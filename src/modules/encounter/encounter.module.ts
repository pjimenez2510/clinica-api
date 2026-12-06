import './infrastructure/encounter.constraints';
import { type DynamicModule, Global, Module, type Type } from '@nestjs/common';
import { NOTE_DRAFT_WRITER } from '../../shared/clinical/note-draft-writer.port';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import {
  ACTIVE_ALLERGY_READER,
  SURVIVING_CHART_ALLERGY_READER,
} from '../../shared/clinical/patient-allergy.port';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';
import { PrismaActiveAllergyReader } from '../../shared/infrastructure/clinical/prisma-active-allergy.reader';

import {
  ChartSummaryController,
  VisitSequenceProposalController,
} from './chart-summary.controller';
import { ChartSummaryService } from './application/chart-summary.service';
import { AllergyInquiryService } from './application/allergy-inquiry.service';
import { ALLERGY_INQUIRY_REPOSITORY } from './domain/allergy-inquiry.repository';
import { PrismaAllergyInquiryRepository } from './infrastructure/prisma-allergy-inquiry.repository';
import { ClinicalCodingController } from './clinical-coding.controller';
import { ProcedureConsentController } from './procedure-consent.controller';
import { DentalIndexController } from './dental-index.controller';
import { ProgramBlocksController } from './program-blocks.controller';
import { HivTestController } from './hiv-test.controller';
import { HivTestService } from './application/hiv-test.service';
import { HIV_TEST_REPOSITORY } from './domain/hiv-test.repository';
import { PrismaHivTestRepository } from './infrastructure/prisma-hiv-test.repository';
import { ProgramBlocksService } from './application/program-blocks.service';
import { PROGRAM_BLOCKS_REPOSITORY } from './domain/program-blocks.repository';
import { PrismaProgramBlocksRepository } from './infrastructure/prisma-program-blocks.repository';
import { DentalIndexService } from './application/dental-index.service';
import { DENTAL_INDEX_REPOSITORY } from './domain/dental-index.repository';
import { PrismaDentalIndexRepository } from './infrastructure/prisma-dental-index.repository';
import { ClinicalCodingService } from './application/clinical-coding.service';
import { ProcedureConsentService } from './application/procedure-consent.service';
import { ClinicalNoteController } from './clinical-note.controller';
import { NoteTemplateController } from './note-template.controller';
import { NoteTemplateService } from './application/note-template.service';
import { BackgroundSnapshotReader } from './application/background-snapshot.reader';
import { NOTE_TEMPLATE_REPOSITORY } from './domain/note-template.repository';
import { PrismaNoteTemplateRepository } from './infrastructure/prisma-note-template.repository';
import { ClinicalNoteService } from './application/clinical-note.service';
import { ClinicalNoteDraftWriter } from './application/clinical-note-draft.writer';
import { EncounterController } from './encounter.controller';
import { EncounterExitController } from './encounter-exit.controller';
import { EncounterExitService } from './application/encounter-exit.service';
import { EncounterService } from './application/encounter.service';
import { PatientAllergyController } from './patient-allergy.controller';
import { NoKnownAllergiesService } from './application/no-known-allergies.service';
import { PatientAllergyService } from './application/patient-allergy.service';
import { EncounterAllergiesService } from './application/encounter-allergies.service';
import { PatientHistoryController } from './patient-history.controller';
import { PatientVitalsController } from './patient-vitals.controller';
import { VitalsHistoryService } from './application/vitals-history.service';
import { VITALS_HISTORY_REPOSITORY } from './domain/vitals-history.repository';
import { PrismaVitalsHistoryRepository } from './infrastructure/prisma-vitals-history.repository';
import { PatientHistoryService } from './application/patient-history.service';
import { PATIENT_HISTORY_REPOSITORY } from './domain/patient-history.repository';
import { PATIENT_BACKGROUND_READER } from '../../shared/contracts/patient-background.port';
import { PatientBackgroundService } from './application/patient-background.reader';
import { PrismaPatientHistoryRepository } from './infrastructure/prisma-patient-history.repository';
import { CHART_SUMMARY_REPOSITORY } from './domain/chart-summary.repository';
import { CLINICAL_CODING_REPOSITORY } from './domain/clinical-coding.repository';
import { PROCEDURE_CONSENT_REPOSITORY } from './domain/procedure-consent.repository';
import { CLINICAL_NOTE_REPOSITORY } from './domain/clinical-note.repository';
import { ENCOUNTER_REPOSITORY } from './domain/encounter.repository';
import { ENCOUNTER_EXIT_REPOSITORY } from './domain/encounter-exit.repository';
import { PATIENT_ALLERGY_REPOSITORY } from './domain/patient-allergy.repository';
import { PrismaChartSummaryRepository } from './infrastructure/prisma-chart-summary.repository';
import { PrismaClinicalCodingRepository } from './infrastructure/prisma-clinical-coding.repository';
import { PrismaProcedureConsentRepository } from './infrastructure/prisma-procedure-consent.repository';
import { PrismaClinicalNoteRepository } from './infrastructure/prisma-clinical-note.repository';
import { PrismaEncounterRepository } from './infrastructure/prisma-encounter.repository';
import { PrismaEncounterExitRepository } from './infrastructure/prisma-encounter-exit.repository';
import { PrismaPatientAllergyRepository } from './infrastructure/prisma-patient-allergy.repository';
import { ReferralController } from './referral.controller';
import { ReferralService } from './application/referral.service';
import { REFERRAL_REPOSITORY } from './domain/referral.repository';
import { PrismaReferralRepository } from './infrastructure/prisma-referral.repository';
import { ViolenceScreeningController } from './violence-screening.controller';
import { ViolenceScreeningService } from './application/violence-screening.service';
import { VIOLENCE_SCREENING_REPOSITORY } from './domain/violence-screening.repository';
import { PrismaViolenceScreeningRepository } from './infrastructure/prisma-violence-screening.repository';

/**
 * The attention: the module everything else in Fase 1 hangs off.
 *
 * Composition root: the only place where the application's ports meet concrete
 * infrastructure. Neither service ever sees Prisma, which is what lets the
 * state machine, the closure policy and the note's amendment rules be
 * exercised with in-memory doubles while the guarantees that matter — the
 * frozen age, the BMI, the immutability of a signed note — are exercised
 * against a real PostgreSQL.
 *
 * `CurrentUserService` is PROVIDED here rather than imported from
 * `AuthModule`: no module imports another, and the service itself lives in
 * `shared/authorisation` because every module needs to know who is asking. It
 * reads `ClsService`, which is global, so providing it twice costs nothing.
 *
 * ⚠️ IT *DOES* WIRE AN ACCESS AUDIT RECORDER, and that is the difference from
 * `AgendaModule`, which deliberately does not. The agenda serves no clinical
 * content, so a recorder there would eventually be called once per listed row;
 * here, opening an attention and reading a note ARE the accountable acts the
 * LOPDP asks us to be able to reconstruct (EN-017, EN-122). What is NOT
 * audited is every listing (EN-123) — that decision lives in the services,
 * beside the reads it applies to.
 *
 * ⚠️ THREE SERVICES AND THREE REPOSITORIES BECAUSE THERE ARE THREE
 * AGGREGATES. The note chain has a lifecycle the attention does not have,
 * invariants of its own and an immutability that is the whole point of the
 * module; they share exactly one identifier. And block K — the diagnoses and
 * the procedures — asks a different KIND of question altogether: everything
 * about it is a question about a catalogue concept, so the day the CIE-10
 * edition is replaced or the tariff republished, that pair moves and neither
 * of the other two does. ADR-008 §2 splits on exactly those three limits.
 */
/**
 * `@Global` FOR ONE TOKEN, `NOTE_DRAFT_WRITER` (AS-549): `assistant` accepts
 * the sections of its draft in the transaction that writes the note.
 */
@Global()
@Module({
  controllers: [
    // Before `EncounterController`: its literal path would otherwise be
    // swallowed by `GET /encounters/:id` (EN-185).
    VisitSequenceProposalController,
    EncounterController,
    EncounterExitController,
    ClinicalNoteController,
    ClinicalCodingController,
    ProcedureConsentController,
    DentalIndexController,
    ProgramBlocksController,
    HivTestController,
    ViolenceScreeningController,
    ReferralController,
    PatientAllergyController,
    PatientHistoryController,
    PatientVitalsController,
    ChartSummaryController,
    NoteTemplateController,
  ],
  providers: [
    EncounterService,
    EncounterExitService,
    ClinicalNoteService,
    ClinicalCodingService,
    ProcedureConsentService,
    DentalIndexService,
    ProgramBlocksService,
    HivTestService,
    ViolenceScreeningService,
    ReferralService,
    PatientAllergyService,
    NoKnownAllergiesService,
    PatientHistoryService,
    ChartSummaryService,
    AllergyInquiryService,
    EncounterAllergiesService,
    VitalsHistoryService,
    NoteTemplateService,
    BackgroundSnapshotReader,
    CurrentUserService,
    { provide: ENCOUNTER_REPOSITORY, useClass: PrismaEncounterRepository },
    {
      provide: ENCOUNTER_EXIT_REPOSITORY,
      useClass: PrismaEncounterExitRepository,
    },
    {
      provide: CLINICAL_NOTE_REPOSITORY,
      useClass: PrismaClinicalNoteRepository,
    },
    {
      provide: CLINICAL_CODING_REPOSITORY,
      useClass: PrismaClinicalCodingRepository,
    },
    {
      provide: PROCEDURE_CONSENT_REPOSITORY,
      useClass: PrismaProcedureConsentRepository,
    },
    {
      provide: DENTAL_INDEX_REPOSITORY,
      useClass: PrismaDentalIndexRepository,
    },
    { provide: HIV_TEST_REPOSITORY, useClass: PrismaHivTestRepository },
    {
      provide: PROGRAM_BLOCKS_REPOSITORY,
      useClass: PrismaProgramBlocksRepository,
    },
    {
      provide: VIOLENCE_SCREENING_REPOSITORY,
      useClass: PrismaViolenceScreeningRepository,
    },
    { provide: REFERRAL_REPOSITORY, useClass: PrismaReferralRepository },
    {
      provide: PATIENT_ALLERGY_REPOSITORY,
      useClass: PrismaPatientAllergyRepository,
    },
    {
      provide: ALLERGY_INQUIRY_REPOSITORY,
      useClass: PrismaAllergyInquiryRepository,
    },
    {
      provide: PATIENT_HISTORY_REPOSITORY,
      useClass: PrismaPatientHistoryRepository,
    },
    /** BA-3. What `encounter` reads of the background, by its contract. */
    PatientBackgroundService,
    {
      provide: PATIENT_BACKGROUND_READER,
      useExisting: PatientBackgroundService,
    },
    {
      provide: CHART_SUMMARY_REPOSITORY,
      useClass: PrismaChartSummaryRepository,
    },
    {
      provide: VITALS_HISTORY_REPOSITORY,
      useClass: PrismaVitalsHistoryRepository,
    },
    {
      provide: NOTE_TEMPLATE_REPOSITORY,
      useClass: PrismaNoteTemplateRepository,
    },
    /**
     * EN-084. The SHARED reader, wired here and — identically — by
     * `PrescriptionModule` when it exists.
     *
     * ⚠️ IT IS NOT A REPOSITORY OF THIS MODULE, and that is the point. «Las
     * alergias activas de una ficha» is the one question two modules ask, and
     * no module may import another, so the statement lives in `shared` and
     * both wire the same class. The alternative — each module writing its own
     * `patientAllergy.findMany` — is two statements of one predicate, and the
     * one that would eventually be wrong is the one that forgets `chartScope`
     * and hides the penicillin allergy of an absorbed chart.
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
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    ClinicalNoteDraftWriter,
    { provide: NOTE_DRAFT_WRITER, useExisting: ClinicalNoteDraftWriter },
  ],
  exports: [NOTE_DRAFT_WRITER],
})
export class EncounterModule {
  /**
   * The tables this module changes but does not own (ADR-011): whoever
   * composes the application hands in their owners, so this file never names
   * them (no module imports another) and no new `@Global` appears (M7).
   * AG-215 (D-361 §1): the agenda provides `APPOINTMENT_FLOW`. Audit A1,
   * EN-218: `prescription` and `orders` provide the discard of the drafts an
   * annulment takes with it.
   */
  static withOwners(owners: {
    appointments: Type | DynamicModule;
    prescriptions: Type | DynamicModule;
    orders: Type | DynamicModule;
    charts: Type | DynamicModule;
  }): DynamicModule {
    return {
      module: EncounterModule,
      imports: [
        owners.appointments,
        owners.prescriptions,
        owners.orders,
        owners.charts,
      ],
    };
  }
}
