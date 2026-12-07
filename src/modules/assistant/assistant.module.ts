import './infrastructure/assistant.constraints';
import express from 'express';
import {
  ASSISTANT_INSTANCE_LOCK,
  type AssistantInstanceLock,
} from '../../shared/contracts/assistant-instance-lock.port';
import {
  TRANSCRIPT_PURGE,
  TRANSCRIPT_SETTLING,
  type TranscriptPurge,
  type TranscriptSettling,
} from '../../shared/listening/listening.port';

import {
  type DynamicModule,
  Global,
  Inject,
  Logger,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
  type Type,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  AI_EXCHANGE_PURGE,
  type AiExchangePurge,
} from '../../shared/language-model/exchange-purge.port';
import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ASSISTANT_AT_SIGNING } from '../../shared/clinical/assistant-at-signing.port';
import { assistantEnabledProvider } from '../../shared/config/assistant-enabled';
import type { Env } from '../../shared/config/env.schema';
import { DomainError } from '../../shared/domain/errors/domain-error';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';

import { ChartContextService } from './application/chart-context.service';
import { ChartProposalService } from './application/chart-proposal.service';
import { ENCOUNTER_VITALS_READER } from './application/encounter-vitals.reader';
import {
  ASSISTANT_DEMO,
  DIAGNOSIS_PROPOSAL_CLOCK,
  DiagnosisProposalService,
} from './application/diagnosis-proposal.service';
import {
  ASSISTANT_STATUS_CLOCK,
  AssistantStatusService,
} from './application/assistant-status.service';
import { AssistantDiagnosisController } from './assistant-diagnosis.controller';
import { AssistantCertificateController } from './assistant-certificate.controller';
import { AssistantOrdersController } from './assistant-orders.controller';
import { AssistantPrescriptionController } from './assistant-prescription.controller';
import { OrderProposalService } from './application/order-proposal.service';
import { PrescriptionProposalService } from './application/prescription-proposal.service';
import { AssistantChartController } from './assistant-chart.controller';
import { AssistantNoteDraftController } from './assistant-note-draft.controller';
import { AssistantNoteQuestionsController } from './assistant-note-questions.controller';
import {
  NOTE_DRAFT_CLOCK,
  NoteDraftService,
} from './application/note-draft.service';
import { NOTE_DRAFT_STORE } from './application/note-draft.store';
import { NOTE_QUESTION_CHECK_STORE } from './application/note-question-check.store';
import { NoteQuestionService } from './application/note-question.service';
import { PrismaNoteDraftStore } from './infrastructure/prisma-note-draft.store';
import { PrismaNoteQuestionCheckStore } from './infrastructure/prisma-note-question-check.store';
import {
  SIGNING_REVIEW_CLOCK,
  SigningReviewService,
} from './application/signing-review.service';
import { SUGGESTION_REVIEW_STORE } from './application/suggestion-review.store';
import { PrismaSuggestionReviewStore } from './infrastructure/prisma-suggestion-review.store';
import { AssistantSwitchMiddleware } from '../../shared/http/assistant-switch.middleware';
import { SettledProposals } from './application/settled-proposals';
import { BACKGROUND_PRINCIPAL } from '../../shared/authorisation/background-principal.port';
import { PrismaBackgroundPrincipals } from '../../shared/infrastructure/authorisation/prisma-background-principal';
import { CLINICAL_HISTORY_CLOCK } from '../../shared/clinical/clinical-history.port';
import { PrismaEncounterVitalsReader } from './infrastructure/prisma-encounter-vitals.reader';
import { ASSISTANT_QUALITY_READER } from './application/assistant-quality.reader';
import { AssistantQualityService } from './application/assistant-quality.service';
import { AssistantQualityController } from './assistant-quality.controller';
import { PrismaAssistantQualityReader } from './infrastructure/prisma-assistant-quality.reader';
import { AssistantVitalsDictationController } from './assistant-vitals-dictation.controller';
import { MAX_DICTATION_BYTES } from './http/limits';
import {
  DICTATION_TRANSCRIBER,
  type DictationTranscriber,
} from './application/dictation-transcriber.port';
import { VitalsDictationService } from './application/vitals-dictation.service';
import {
  DICTATION_ASSISTANT_ON,
  DictationAssistant,
} from './application/dictation-assistant';
import { PATIENT_INSTRUCTIONS_CLOCK } from '../../shared/clinical/patient-sheet.port';
import { PatientInstructionsProposalService } from './application/patient-instructions-proposal.service';
import { PatientInstructionsProposalController } from './patient-instructions-proposal.controller';
import { dictationTranscriberFor } from './infrastructure/clinica-ai.dictation-transcriber';
import { AssistantConsultationVitalsController } from './assistant-consultation-vitals.controller';
import { AssistantPreparationController } from './assistant-preparation.controller';
import { AssistantStatusController } from './assistant-status.controller';
import {
  PREPARATION_ASSISTANT,
  PreparationReadingService,
} from './application/preparation-reading.service';
import {
  CONSULTATION_VITALS_ASSISTANT,
  CONSULTATION_VITALS_ON,
  ConsultationVitalsReadingService,
} from './application/consultation-vitals-reading.service';
import {
  SUGGESTION_CLOCK,
  SuggestionService,
} from './application/suggestion.service';
import { SUGGESTION_STORE } from './application/suggestion.store';
import { PrismaSuggestionStore } from './infrastructure/prisma-suggestion.store';
import { consultationVitalsSwitches } from './consultation-vitals-switches';
import { asEverySite } from '../../shared/authorisation/database-site-scope';

/**
 * The assistant (PLAN-ASISTENTE-IA.md): its readings, the listening, the
 * draft and the proposals. The one door to a language model is `ai-gateway`
 * (audit A11), received through `withOwners({ aiGateway })`.
 *
 * Its controllers are the CIE-10 of Diagnósticos (D1), the receta of
 * Receta (D2) and the exams of Exámenes (D3), behind
 * `ASSISTANT_ENABLED` and `assistant:use` (AS-026, D-244 §3).
 */
/** AS-015. Once a day: the retention is counted in days. */
const PURGE_EVERY_MS = 86_400_000;

const consultationVitalsSwitchesOf = (config: ConfigService<Env, true>) =>
  consultationVitalsSwitches({
    ASSISTANT_CONSULTATION_VITALS: config.get('ASSISTANT_CONSULTATION_VITALS', { infer: true }) === true, // prettier-ignore
    ASSISTANT_CONSULTATION_VITALS_REMOTE: config.get('ASSISTANT_CONSULTATION_VITALS_REMOTE', { infer: true }) === true, // prettier-ignore
    ASSISTANT_ALLOW_REMOTE: config.get('ASSISTANT_ALLOW_REMOTE', { infer: true }) === true, // prettier-ignore
    ASSISTANT_FAKE_PROVIDER: config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true, // prettier-ignore
  });

/**
 * `@Global` FOR ONE TOKEN, `ASSISTANT_AT_SIGNING` (E1): `encounter` asks it
 * before a signature and tells it after, without importing this module — the
 * shape `billing` gives `CONSULTATION_REPRICER`.
 */
@Global()
@Module({
  controllers: [
    AssistantDiagnosisController,
    AssistantNoteDraftController,
    AssistantChartController,
    AssistantNoteQuestionsController,
    AssistantPrescriptionController,
    AssistantOrdersController,
    AssistantCertificateController,
    AssistantVitalsDictationController,
    AssistantPreparationController,
    AssistantConsultationVitalsController,
    // AS-345 (E19). Outside the switch too: it reads what was registered.
    AssistantQualityController,
    PatientInstructionsProposalController,
    // AS-548 (D-320 §1). Whether the assistant answers now.
    AssistantStatusController,
  ],
  providers: [
    // AS-020 to AS-024. The provenance of each proposal.
    { provide: SUGGESTION_STORE, useClass: PrismaSuggestionStore },
    { provide: SUGGESTION_CLOCK, useValue: () => new Date() },
    SuggestionService,
    { provide: ASSISTANT_STATUS_CLOCK, useValue: () => new Date() },
    AssistantStatusService,
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    { provide: DIAGNOSIS_PROPOSAL_CLOCK, useValue: () => new Date() },
    {
      provide: ASSISTANT_DEMO,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): boolean =>
        config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true,
    },
    assistantEnabledProvider,
    // AS-679. Who someone is now, for what proposes in their name in the background.
    { provide: BACKGROUND_PRINCIPAL, useClass: PrismaBackgroundPrincipals },
    // AS-165 to AS-168. The patient's authorization to record (D-221 §3).
    DiagnosisProposalService,
    // AS-063 to AS-078 (D2). The receta: the cuadro and the receta of the
    // attention, and the allergies through the SAME reader the receta checks
    // with (PR-062, PR-118), so the two cannot disagree.
    PrescriptionProposalService,
    // AS-103 to AS-113 (D3). The exams: the clinic's orderable catalogue and
    // the orders of the attention, read; the order is written by `orders`.
    OrderProposalService,
    CurrentUserService,
    // AS-245 to AS-252 (B3). The preparation read into a proposal.
    {
      provide: PREPARATION_ASSISTANT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): boolean =>
        config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true ||
        (config.get('ASSISTANT_ALLOW_REMOTE', { infer: true }) === true &&
          config.get('ASSISTANT_PREPARATION_REMOTE', { infer: true }) === true),
    },
    PreparationReadingService,
    // AS-427 to AS-435 (D-286). The consultation read for Signos.
    // AS-439. On only where the assistant reads: never the rules alone.
    {
      provide: CONSULTATION_VITALS_ON,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): boolean =>
        consultationVitalsSwitchesOf(config).on,
    },
    {
      provide: CONSULTATION_VITALS_ASSISTANT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): boolean =>
        consultationVitalsSwitchesOf(config).byAssistant,
    },
    ConsultationVitalsReadingService,
    // AS-086 to AS-097. The draft of the note (C2), told by the listening.
    { provide: NOTE_DRAFT_STORE, useClass: PrismaNoteDraftStore },
    { provide: NOTE_DRAFT_CLOCK, useValue: () => new Date() },
    NoteDraftService,
    SettledProposals,
    ChartProposalService,
    // AS-470. What the chart records, for the draft, the questions and the problems.
    ChartContextService,
    { provide: ENCOUNTER_VITALS_READER, useClass: PrismaEncounterVitalsReader },
    { provide: NOTE_QUESTION_CHECK_STORE, useClass: PrismaNoteQuestionCheckStore }, // prettier-ignore
    NoteQuestionService,
    // AS-140 to AS-146 (E1). What a signature asks and tells.
    { provide: SUGGESTION_REVIEW_STORE, useClass: PrismaSuggestionReviewStore },
    { provide: SIGNING_REVIEW_CLOCK, useValue: () => new Date() },
    SigningReviewService,
    { provide: ASSISTANT_AT_SIGNING, useExisting: SigningReviewService },
    {
      provide: ASSISTANT_QUALITY_READER,
      useClass: PrismaAssistantQualityReader,
    },
    AssistantQualityService,
    // AS-539. The chart context reads the history `clinical-record` gives
    // (`CLINICAL_HISTORY_READER`), on this module's clock.
    { provide: CLINICAL_HISTORY_CLOCK, useValue: () => new Date() },
    // AS-180 to AS-186 (B2). The dictated vital signs: clinica-ai transcribes,
    // the assistant reads (E27) and the rules when it cannot; nothing kept.
    {
      provide: DICTATION_TRANSCRIBER,
      inject: [ConfigService],
      useFactory: buildDictationTranscriber,
    },
    // AS-457, AS-458 (E27). The assistant reads the dictation first.
    {
      provide: DICTATION_ASSISTANT_ON,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): boolean =>
        config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true ||
        (config.get('ASSISTANT_ALLOW_REMOTE', { infer: true }) === true &&
          config.get('ASSISTANT_DICTATION_REMOTE', { infer: true }) === true),
    },
    DictationAssistant,
    VitalsDictationService,
    // AS-411, AS-574. The proposal reads the sheet `patient-instructions`
    // lends (`PATIENT_SHEET_SOURCE`), on this module's clock.
    { provide: PATIENT_INSTRUCTIONS_CLOCK, useValue: () => new Date() },
    PatientInstructionsProposalService,
  ],
  // Only the port `encounter` asks at a signature: `@Global` makes every
  // export injectable anywhere, and the model client is not for anyone else.
  exports: [ASSISTANT_AT_SIGNING],
})
export class AssistantModule
  implements NestModule, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AssistantModule.name);
  private timer: NodeJS.Timeout | undefined;

  /**
   * Audit A1/A2 (ADR-011). What the assistant reads of other modules' rows is
   * read by the module that owns them, and whoever composes the application
   * hands that module in, as `EncounterModule.withOwners` does:
   * - `privacy`: the authorization to record (AS-164 to AS-168),
   *   `RECORDING_AUTHORIZATION` over `patient_authorization`;
   * - `configuration`: the site switches (AS-161, AS-537),
   *   `ASSISTANT_SITE_SWITCH` and `HISTORY_SUMMARY_SWITCH` over `site_parameter`;
   * - `catalogs`: the CIE-10 codes a proposal may carry, `CIE10_LOOKUP`;
   * - `orders`: the orderable exams and the attention's orders,
   *   `ORDERING_CONTEXT_READER`;
   * - `prescriptions`: the CNMB and the attention's receta,
   *   `PRESCRIBING_CONTEXT_READER`;
   * - `clinicalRecord`: the allergies from the surviving chart and the
   *   standing «sin alergias conocidas», through the SAME readers the receta
   *   checks with (PR-062, PR-117, PR-118), what the conversation says of
   *   the chart, as records (AS-260 to AS-265), and the patient's history for
   *   the chart context (AS-538 to AS-545): `SURVIVING_CHART_ALLERGY_READER`,
   *   `ALLERGY_ABSENCE_READER`, `CHART_BACKGROUND_READER` and
   *   `CLINICAL_HISTORY_READER`;
   * - `encounterContext`: the attention, its diagnoses and its note
   *   (AS-027, AS-028, AS-035), the note's draft (AS-086 to AS-097) and the
   *   referral of the arrival —origin and reason, never the sheet— (AS-536):
   *   `CODING_CONTEXT_READER`, `NOTE_DRAFT_CONTEXT_READER` and
   *   `ARRIVAL_REFERRAL_READER`;
   * - `aiGateway`: the one door to a model (audit A11): `LLM_CLIENT`,
   *   `CONSULTATION_VITALS_LLM`, `LLM_HEADROOM`, `PSEUDONYMIZER`, the probe of
   *   `clinica-ai` and the purge of `ai_exchange` (AS-006, AS-015, AS-025,
   *   AS-439, AS-548);
   * - `patientSheets`: what the proposal of the patient's sheet reads of the
   *   attention (AS-411, AS-414, AS-574), `PATIENT_SHEET_SOURCE` — the sheet
   *   itself is `patient-instructions`' (audit A11, second cut).
   */
  static withOwners(owners: {
    privacy: Type | DynamicModule;
    configuration: Type | DynamicModule;
    catalogs: Type | DynamicModule;
    orders: Type | DynamicModule;
    prescriptions: Type | DynamicModule;
    clinicalRecord: Type | DynamicModule;
    encounterContext: Type | DynamicModule;
    aiGateway: Type | DynamicModule;
    patientSheets: Type | DynamicModule;
    listening: Type | DynamicModule;
  }): DynamicModule {
    return {
      module: AssistantModule,
      imports: [
        owners.privacy,
        owners.configuration,
        owners.catalogs,
        owners.orders,
        owners.prescriptions,
        owners.clinicalRecord,
        owners.encounterContext,
        owners.aiGateway,
        owners.patientSheets,
        owners.listening,
      ],
    };
  }

  constructor(
    @Inject(AI_EXCHANGE_PURGE) private readonly exchanges: AiExchangePurge,
    @Inject(TRANSCRIPT_PURGE) private readonly transcripts: TranscriptPurge,
    private readonly signing: SigningReviewService,
    // AS-619. The purge runs where the assistant runs (the lock `listening` lends).
    @Inject(ASSISTANT_INSTANCE_LOCK)
    private readonly lock: AssistantInstanceLock,
    // AS-678. The final pass, told what proposes once a run settles.
    @Optional()
    @Inject(TRANSCRIPT_SETTLING)
    private readonly settling?: TranscriptSettling | null,
    // AS-647. What proposes once a run's transcript settles.
    @Optional()
    @Inject(SettledProposals)
    private readonly proposals?: SettledProposals | null,
  ) {}

  /** AS-026. The switch answers before the session and the permission do. */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(AssistantSwitchMiddleware)
      .forRoutes(
        AssistantDiagnosisController,
        AssistantNoteDraftController,
        AssistantChartController,
        AssistantNoteQuestionsController,
        AssistantPrescriptionController,
        AssistantOrdersController,
        AssistantCertificateController,
        AssistantVitalsDictationController,
        AssistantPreparationController,
        AssistantConsultationVitalsController,
        PatientInstructionsProposalController,
      );
    // AS-186. The recording as raw bytes, whatever its type, capped at the
    // socket: a larger one is the parser's 413 before it reaches clinica-ai
    // (as DOC-052). Mounted after the switch, so an assistant that is off
    // still answers 404 first.
    consumer
      .apply(express.raw({ type: () => true, limit: MAX_DICTATION_BYTES }))
      .forRoutes(AssistantVitalsDictationController);
  }

  /**
   * AS-015. The purge runs at boot and then once a day, whether the exchange
   * log is on or not: text past its days goes even when nothing new is written
   * and the API is never restarted. A failure does not stop the API: it says
   * so, and the next run retries.
   */
  onModuleInit(): void {
    // AS-647. Wherever the listenings run: the final pass tells it, once.
    const proposals = this.proposals;
    // AS-678. Awaited by the final pass, which marks the run once it is asked.
    if (proposals) this.settling?.onSettled((listening) => proposals.propose(listening)); // prettier-ignore
    // AS-619. Started by the instance holding the assistant's lock — at boot,
    // or when it takes over from one that stopped — and every tick asks
    // again, so a holder that lost its connection does not purge alongside
    // the one that took the lock. Queued before the listening's sweeps
    // (`ListeningModule.onApplicationBootstrap`), as when they were one.
    // D-361 §8 (AU-100). The sweeps are the clinic's work, with no person:
    // every timer started here inherits the scope of every site.
    this.lock.onceHeld(() => {
      void asEverySite('background-timer', () => Promise.resolve(this.start()));
    });
  }

  private start(): void {
    const whileHeld = (work: () => Promise<void>) => () => {
      if (this.lock.isHeld()) void work();
    };
    void this.purge();
    this.timer = setInterval(
      whileHeld(() => this.purge()),
      PURGE_EVERY_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * AS-015, AS-057. The text of the exchanges and the transcripts past their
   * days, each on its own: one failing does not keep the other.
   */
  private async purge(): Promise<void> {
    await this.purgeTranscripts();
    await this.reviewSigned();
    try {
      await this.exchanges.purgeExchanges(new Date());
    } catch (error) {
      this.logger.warn(
        {
          dependency: 'ai_exchange',
          error_code: error instanceof Error ? error.name : 'unknown',
        },
        'assistant exchange purge failed',
      );
    }
  }

  /** AS-144. What a signature could not review, reviewed now. */
  private async reviewSigned(): Promise<void> {
    try {
      await this.signing.sweep();
    } catch (error) {
      this.logger.warn(
        {
          dependency: 'ai_suggestion_review',
          error_code: error instanceof DomainError ? error.code : 'unknown',
        },
        'signed notes could not be reviewed',
      );
    }
  }

  private async purgeTranscripts(): Promise<void> {
    try {
      await this.transcripts.purge(new Date());
    } catch (error) {
      this.logger.warn(
        {
          dependency: 'transcript_word',
          error_code: error instanceof Error ? error.name : 'unknown',
        },
        'transcript purge failed',
      );
    }
  }
}

type Config = ConfigService<Env, true>;

/** AS-186. Long enough for two minutes of speech on this machine's recogniser. */
const DICTATION_TIMEOUT_MS = 60_000;

/**
 * AS-186. `clinica-ai`'s short dictation with the shared secret; without the
 * secret nothing is sent and «Dictar» says the recogniser is not available.
 */
export function buildDictationTranscriber(
  config: Config,
): DictationTranscriber {
  return dictationTranscriberFor({
    url: config.get('ASSISTANT_AI_SERVICE_URL', { infer: true }),
    secret:
      config.get('ASSISTANT_AI_SERVICE_SECRET', { infer: true }) || undefined,
    timeoutMs: DICTATION_TIMEOUT_MS,
  });
}
