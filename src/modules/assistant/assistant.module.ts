import './infrastructure/assistant.constraints';
import express from 'express';
import {
  ASSISTANT_INSTANCE_LOCK,
  type AssistantInstanceLock,
} from './application/assistant-instance-lock.port';
import { PgAssistantInstanceLock } from './infrastructure/pg-assistant-instance.lock';
import { randomUUID } from 'node:crypto';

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
  RequestMethod,
  type Type,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { CIE10_LOOKUP } from '../../shared/clinical/cie10-lookup.port';
import { ALLERGY_ABSENCE_READER } from '../../shared/clinical/allergy-absence.port';
import { CHART_BACKGROUND_READER } from '../../shared/clinical/chart-background.port';
import { ASSISTANT_AT_SIGNING } from '../../shared/clinical/assistant-at-signing.port';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../shared/clinical/assistant-site-switch.port';
import { HISTORY_SUMMARY_SWITCH } from '../../shared/clinical/history-summary-switch.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../shared/clinical/recording-authorization.port';
import { assistantEnabledProvider } from '../../shared/config/assistant-enabled';
import { CODING_CONTEXT_READER } from '../../shared/clinical/coding-context.port';
import { ARRIVAL_REFERRAL_READER } from '../../shared/clinical/arrival-referral.port';
import { NOTE_DRAFT_CONTEXT_READER } from '../../shared/clinical/note-draft-context.port';
import { SURVIVING_CHART_ALLERGY_READER } from '../../shared/clinical/patient-allergy.port';
import { ORDERING_CONTEXT_READER } from '../../shared/clinical/ordering-context.port';
import { PRESCRIBING_CONTEXT_READER } from '../../shared/clinical/prescribing-context.port';
import type { Env } from '../../shared/config/env.schema';
import { LiveEventBus } from '../../shared/events/live-event-bus';
import { DomainError } from '../../shared/domain/errors/domain-error';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';
import { PrismaCie10Lookup } from '../../shared/infrastructure/clinical/prisma-cie10.lookup';
import { PrismaActiveAllergyReader } from '../../shared/infrastructure/clinical/prisma-active-allergy.reader';
import { PrismaAssistantSiteSwitch } from '../../shared/infrastructure/clinical/prisma-assistant-site-switch';
import { PrismaHistorySummarySwitch } from '../../shared/infrastructure/clinical/prisma-history-summary-switch';
import { PrismaCodingContextReader } from '../../shared/infrastructure/clinical/prisma-coding-context.reader';
import { PrismaArrivalReferralReader } from '../../shared/infrastructure/clinical/prisma-arrival-referral.reader';
import { PrismaNoteDraftContextReader } from '../../shared/infrastructure/clinical/prisma-note-draft-context.reader';
import { PrismaOrderingContextReader } from '../../shared/infrastructure/clinical/prisma-ordering-context.reader';
import { PrismaPrescribingContextReader } from '../../shared/infrastructure/clinical/prisma-prescribing-context.reader';
import { PrismaAllergyAbsenceReader } from '../../shared/infrastructure/clinical/standing-allergy-absence';
import { PrismaChartBackgroundReader } from '../../shared/infrastructure/clinical/prisma-chart-background.reader';

import { AI_RUN_STORE, type AiRunStore } from './application/ai-run.store';
import { ChartContextService } from './application/chart-context.service';
import { ChartProposalService } from './application/chart-proposal.service';
import { ENCOUNTER_VITALS_READER } from './application/encounter-vitals.reader';
import {
  ASSISTANT_DEMO,
  DIAGNOSIS_PROPOSAL_CLOCK,
  DiagnosisProposalService,
} from './application/diagnosis-proposal.service';
import {
  ASSISTANT_SERVICE_PROBE,
  ASSISTANT_STATUS_CLOCK,
  AssistantStatusService,
} from './application/assistant-status.service';
import {
  LLM_CLIENT,
  LLM_HEADROOM,
  type LlmClient,
} from './application/llm-client.port';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from './application/pseudonymizer.port';
import { RoutingLlmClient } from './application/routing-llm.client';
import { AssistantDiagnosisController } from './assistant-diagnosis.controller';
import { AssistantCertificateController } from './assistant-certificate.controller';
import { AssistantOrdersController } from './assistant-orders.controller';
import { AssistantPrescriptionController } from './assistant-prescription.controller';
import { OrderProposalService } from './application/order-proposal.service';
import { PrescriptionProposalService } from './application/prescription-proposal.service';
import { AssistantListeningController } from './assistant-listening.controller';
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
import { AssistantSwitchMiddleware } from './assistant-switch.middleware';
import { AssistantTranscriptsController } from './assistant-transcripts.controller';
import { TRANSCRIPT_ERASURE_STORE } from './application/transcript-erasure.port';
import {
  TRANSCRIPT_ERASURE_CLOCK,
  TranscriptErasureService,
} from './application/transcript-erasure.service';
import { PrismaTranscriptErasureStore } from './infrastructure/prisma-transcript-erasure.store';
import { ListeningAudioService } from './application/listening-audio.service';
import {
  LISTENING_AUDIO,
  LISTENING_AUDIO_STORE,
  PREPARATION_LISTENING_AUDIO,
  type ListeningAudio,
  type ListeningAudioStore,
} from './application/listening-audio.port';
import { PrismaListeningAudioStore } from './infrastructure/prisma-listening-audio.store';
import { S3ListeningAudioVault } from './infrastructure/s3-listening-audio.vault';
import {
  ConversationService,
  LISTENING_CONVERSATION,
  PREPARATION_LISTENING_CONVERSATION,
} from './application/conversation.service';
import { FinalPassService } from './application/final-pass.service';
import { SettledProposals } from './application/settled-proposals';
import { BACKGROUND_PRINCIPAL } from '../../shared/authorisation/background-principal.port';
import { PrismaBackgroundPrincipals } from '../../shared/infrastructure/authorisation/prisma-background-principal';
import {
  FINAL_PASS_AUDIO,
  FINAL_PASS_CLOCK,
  FINAL_PASS_RECOGNIZER,
  FINAL_PASS_STORE,
  LISTENING_FINAL_PASS,
  PREPARATION_LISTENING_FINAL_PASS,
  type FinalPassAudio,
  type FinalPassRecognizer,
  type FinalPassStore,
  type ListeningFinalPass,
  type WholePassStore,
} from './application/final-pass.port';
import { WholePass } from './application/whole-pass.service';
import { ClinicaAiFinalPass } from './infrastructure/clinica-ai.final-pass';
import { ClinicaAiWholePass } from './infrastructure/clinica-ai.whole-pass';
import { PrismaFinalPassStore } from './infrastructure/prisma-final-pass.store';
import { AssistantHistoryController } from './assistant-history.controller';
import {
  CLINICAL_HISTORY_CLOCK,
  CLINICAL_HISTORY_READER,
} from './application/clinical-history.reader';
import { ClinicalHistoryService } from './application/clinical-history.service';
import { PrismaClinicalHistoryReader } from './infrastructure/prisma-clinical-history.reader';
import { PrismaEncounterVitalsReader } from './infrastructure/prisma-encounter-vitals.reader';
import { ASSISTANT_QUALITY_READER } from './application/assistant-quality.reader';
import { AssistantQualityService } from './application/assistant-quality.service';
import { AssistantQualityController } from './assistant-quality.controller';
import { PrismaAssistantQualityReader } from './infrastructure/prisma-assistant-quality.reader';
import { AssistantVitalsDictationController } from './assistant-vitals-dictation.controller';
import { MAX_DICTATION_BYTES, MAX_VOICEPRINT_BYTES } from './http/limits';
import {
  DICTATION_TRANSCRIBER,
  type DictationTranscriber,
} from './application/dictation-transcriber.port';
import { VitalsDictationService } from './application/vitals-dictation.service';
import {
  DICTATION_ASSISTANT_ON,
  DictationAssistant,
} from './application/dictation-assistant';
import {
  LISTENING_VOICEPRINTS,
  VOICEPRINT_ENROLLER,
  VOICEPRINT_STORE,
  type ListeningVoiceprints,
  type VoiceprintEnroller,
} from './application/voiceprint.port';
import {
  VOICEPRINT_CLOCK,
  VoiceprintService,
} from './application/voiceprint.service';
import { AssistantTranscriptSpeakerController } from './assistant-transcript-speaker.controller';
import { AssistantVoiceprintController } from './assistant-voiceprint.controller';
import {
  ClinicaAiVoiceprintEnroller,
  MissingVoiceprintEnroller,
} from './infrastructure/clinica-ai.voiceprint-enroller';
import { PrismaVoiceprintStore } from './infrastructure/prisma-voiceprint.store';
import { PATIENT_INSTRUCTIONS_STORE } from './application/patient-instructions.port';
import {
  PATIENT_INSTRUCTIONS_CLOCK,
  PatientInstructionsService,
} from './application/patient-instructions.service';
import { PrismaPatientInstructionsStore } from './infrastructure/prisma-patient-instructions.store';
import { PatientInstructionsController } from './patient-instructions.controller';
import { PatientInstructionsProposalService } from './application/patient-instructions-proposal.service';
import { PatientInstructionsProposalController } from './patient-instructions-proposal.controller';
import { dictationTranscriberFor } from './infrastructure/clinica-ai.dictation-transcriber';
import { ListeningAccess } from './application/listening-access';
import {
  LISTENING_CLOCK,
  ListeningService,
  PREPARATION_LISTENING,
  type ListeningClock,
} from './application/listening.service';
import {
  LISTENING_STORE,
  PREPARATION_LISTENING_STORE,
  type ListeningStore,
} from './application/listening.store';
import type { ListeningScope } from './domain/listening';
import { ClinicaAiStatusProbe } from './infrastructure/clinica-ai.status-probe';
import {
  LISTENING_GATEWAY_OPTIONS,
  ListeningGateway,
} from './infrastructure/listening.gateway';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { AssistantConsultationVitalsController } from './assistant-consultation-vitals.controller';
import { AssistantPreparationController } from './assistant-preparation.controller';
import { AssistantStatusController } from './assistant-status.controller';
import {
  PREPARATION_ASSISTANT,
  PreparationReadingService,
} from './application/preparation-reading.service';
import {
  CONSULTATION_VITALS_ASSISTANT,
  CONSULTATION_VITALS_LLM,
  CONSULTATION_VITALS_ON,
  ConsultationVitalsReadingService,
} from './application/consultation-vitals-reading.service';
import { PrismaListeningStore } from './infrastructure/prisma-listening.store';
import {
  SUGGESTION_CLOCK,
  SuggestionService,
} from './application/suggestion.service';
import { SUGGESTION_STORE } from './application/suggestion.store';
import {
  DEMO_PRICES,
  DemoLlmProvider,
} from './infrastructure/demo/demo-llm.provider';
import { DemoPseudonymizer } from './infrastructure/demo/demo.pseudonymizer';
import { LLM_PRICES } from './infrastructure/llm-pricing';
import { PrismaAiRunStore } from './infrastructure/prisma-ai-run.store';
import { PrismaSuggestionStore } from './infrastructure/prisma-suggestion.store';
import { pseudonymizerFor } from './infrastructure/clinica-ai.pseudonymizer';
import { buildProviderChain } from './infrastructure/provider-chain';
import { consultationVitalsSwitches } from './consultation-vitals-switches';
import { CONSULTATION_VITALS_PROVIDERS } from './infrastructure/model-routing';
import { asEverySite } from '../../shared/authorisation/database-site-scope';

/**
 * The assistant (PLAN-ASISTENTE-IA.md). Composition root of the one door to a
 * language model: configuration decides which providers exist (AS-006), the
 * routing walks them (D-239 §5), and `ai_run` keeps every attempt.
 *
 * Its controllers are the CIE-10 of Diagnósticos (D1), the receta of
 * Receta (D2) and the exams of Exámenes (D3), behind
 * `ASSISTANT_ENABLED` and `assistant:use` (AS-026, D-244 §3).
 */
/** AS-015. Once a day: the retention is counted in days. */
const PURGE_EVERY_MS = 86_400_000;
/** AS-578. The temporary audio is swept every hour. */
const AUDIO_SWEEP_EVERY_MS = 3_600_000;
/** AS-585. How often what still owes its closing pass is asked again. */
const FINAL_PASS_RETRY_EVERY_MS = 300_000;
/** AS-651. How often the listenings lost and never resumed are looked for. */
const ABANDONED_SWEEP_EVERY_MS = 60_000;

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
    AssistantListeningController,
    AssistantNoteDraftController,
    AssistantChartController,
    AssistantNoteQuestionsController,
    AssistantPrescriptionController,
    AssistantOrdersController,
    AssistantCertificateController,
    // AS-200 (D-256 §1). Outside the switch: no model, nothing leaves.
    AssistantHistoryController,
    AssistantVitalsDictationController,
    AssistantPreparationController,
    AssistantConsultationVitalsController,
    AssistantVoiceprintController,
    AssistantTranscriptSpeakerController,
    // AS-345 (E19). Outside the switch too: it reads what was registered.
    AssistantQualityController,
    // AS-405 to AS-410 (E22). Outside the switch: the sheet works without it.
    PatientInstructionsController,
    PatientInstructionsProposalController,
    // AS-520 to AS-524 (E33). Outside the switch: what was kept is erased
    // even when the assistant is no longer used (AS-522).
    AssistantTranscriptsController,
    // AS-548 (D-320 §1). Whether the assistant answers now.
    AssistantStatusController,
  ],
  providers: [
    {
      provide: TRANSCRIPT_ERASURE_STORE,
      useClass: PrismaTranscriptErasureStore,
    },
    { provide: TRANSCRIPT_ERASURE_CLOCK, useValue: () => new Date() },
    TranscriptErasureService,
    // AS-575 to AS-580 (ADR-014 E1). The temporary audio of the listening:
    // `null` with `ASSISTANT_AUDIO_RETENTION` off, and then nothing is
    // written anywhere and no client of the store is made (AS-053).
    { provide: LISTENING_AUDIO_STORE, useClass: PrismaListeningAudioStore },
    {
      provide: ListeningAudioService,
      inject: [ConfigService, LISTENING_AUDIO_STORE, RECORDING_AUTHORIZATION],
      useFactory: buildListeningAudio,
    },
    {
      provide: LISTENING_AUDIO,
      inject: [ListeningAudioService],
      useFactory: (audio: ListeningAudioService | null) =>
        audio?.of('CONSULTATION') ?? null,
    },
    {
      provide: PREPARATION_LISTENING_AUDIO,
      inject: [ListeningAudioService],
      useFactory: (audio: ListeningAudioService | null) =>
        audio?.of('PREPARATION') ?? null,
    },
    // AS-581 to AS-588 (ADR-014 E4a). The final pass over that audio: `null`
    // with `ASSISTANT_FINAL_PASS` off, and then nothing is asked nor kept.
    { provide: FINAL_PASS_STORE, useClass: PrismaFinalPassStore },
    { provide: FINAL_PASS_CLOCK, useValue: () => new Date() },
    { provide: FINAL_PASS_AUDIO, useExisting: ListeningAudioService },
    {
      provide: FINAL_PASS_RECOGNIZER,
      inject: [ConfigService],
      useFactory: buildFinalPassRecognizer,
    },
    {
      provide: FinalPassService,
      inject: [
        ConfigService,
        FINAL_PASS_RECOGNIZER,
        FINAL_PASS_STORE,
        FINAL_PASS_AUDIO,
        FINAL_PASS_CLOCK,
        RECORDING_AUTHORIZATION,
        LISTENING_VOICEPRINTS,
        ASSISTANT_SITE_SWITCH,
        LiveEventBus,
      ],
      useFactory: (
        config: Config,
        recognizer: FinalPassRecognizer | null,
        store: FinalPassStore & WholePassStore,
        audio: FinalPassAudio | null,
        clock: () => Date,
        authorization: RecordingAuthorization,
        voiceprints: ListeningVoiceprints,
        sites: AssistantSiteSwitch,
        events: LiveEventBus,
      ) => {
        if (!config.get('ASSISTANT_FINAL_PASS', { infer: true }) || !recognizer || !audio) return null; // prettier-ignore
        // AS-634. `ASSISTANT_WHOLE_PASS` needs the final pass (AS-633).
        const whole = buildWholePass(config, store, audio, clock, voiceprints);
        return new FinalPassService(recognizer, store, audio, clock, authorization, { sites, events, whole }); // prettier-ignore
      },
    },
    {
      provide: LISTENING_FINAL_PASS,
      inject: [FinalPassService],
      useFactory: (finalPass: FinalPassService | null) =>
        finalPass?.of('CONSULTATION') ?? null,
    },
    // AS-592 to AS-596, AS-645 (ADR-014 E4b, E5). One listening as turns:
    // for the screen (`final`) and for every reader.
    {
      provide: LISTENING_CONVERSATION,
      inject: [ConfigService, FINAL_PASS_STORE, LISTENING_STORE],
      useFactory: (
        config: Config,
        store: FinalPassStore,
        sessions: ListeningStore,
      ) => conversationOf('CONSULTATION', config, store, sessions),
    },
    {
      provide: PREPARATION_LISTENING_CONVERSATION,
      inject: [ConfigService, FINAL_PASS_STORE, PREPARATION_LISTENING_STORE],
      useFactory: (
        config: Config,
        store: FinalPassStore,
        sessions: ListeningStore,
      ) => conversationOf('PREPARATION', config, store, sessions),
    },
    {
      provide: PREPARATION_LISTENING_FINAL_PASS,
      inject: [FinalPassService],
      useFactory: (finalPass: FinalPassService | null) =>
        finalPass?.of('PREPARATION') ?? null,
    },
    { provide: AI_RUN_STORE, useClass: PrismaAiRunStore },
    // AS-020 to AS-024. The provenance of each proposal.
    { provide: SUGGESTION_STORE, useClass: PrismaSuggestionStore },
    { provide: SUGGESTION_CLOCK, useValue: () => new Date() },
    SuggestionService,
    {
      provide: LLM_CLIENT,
      inject: [ConfigService, AI_RUN_STORE],
      useFactory: (config: Config, store: AiRunStore) =>
        buildLlmClient(config, store),
    },
    // AS-439. The consultation read for Signos: only the measured provider.
    {
      provide: CONSULTATION_VITALS_LLM,
      inject: [ConfigService, AI_RUN_STORE],
      useFactory: (config: Config, store: AiRunStore) =>
        buildLlmClient(config, store, CONSULTATION_VITALS_PROVIDERS),
    },
    // AS-025, AS-029, AS-031. clinica-ai with its shared secret; without it,
    // MissingPseudonymizer: fails closed. The demonstration mode has its fake.
    {
      provide: PSEUDONYMIZER,
      inject: [ConfigService],
      useFactory: buildPseudonymizer,
    },
    // AS-027, AS-028, AS-035. What the assistant reads, through `shared/`.
    { provide: CODING_CONTEXT_READER, useClass: PrismaCodingContextReader },
    // AS-548. The band of the attention: clinica-ai's status, the month's room.
    {
      provide: ASSISTANT_SERVICE_PROBE,
      inject: [ConfigService],
      useFactory: (config: Config) =>
        new ClinicaAiStatusProbe({
          baseUrl: config.get('ASSISTANT_AI_SERVICE_URL', { infer: true }),
          secret: config.get('ASSISTANT_AI_SERVICE_SECRET', { infer: true }),
          timeoutMs: config.get('ASSISTANT_AI_SERVICE_TIMEOUT_MS', { infer: true }), // prettier-ignore
        }),
    },
    { provide: LLM_HEADROOM, useExisting: LLM_CLIENT },
    { provide: ASSISTANT_STATUS_CLOCK, useValue: () => new Date() },
    AssistantStatusService,
    { provide: CIE10_LOOKUP, useClass: PrismaCie10Lookup },
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    { provide: DIAGNOSIS_PROPOSAL_CLOCK, useValue: () => new Date() },
    {
      provide: ASSISTANT_DEMO,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): boolean =>
        config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true,
    },
    assistantEnabledProvider,
    // AS-161 (A3). The sites with the assistant on, read on each request.
    { provide: ASSISTANT_SITE_SWITCH, useClass: PrismaAssistantSiteSwitch },
    // AS-679. Who someone is now, for what proposes in their name in the background.
    { provide: BACKGROUND_PRINCIPAL, useClass: PrismaBackgroundPrincipals },
    { provide: HISTORY_SUMMARY_SWITCH, useClass: PrismaHistorySummarySwitch },
    // AS-165 to AS-168. The patient's authorization to record (D-221 §3).
    DiagnosisProposalService,
    // AS-063 to AS-078 (D2). The receta: the cuadro and the receta of the
    // attention, and the allergies through the SAME reader the receta checks
    // with (PR-062, PR-118), so the two cannot disagree.
    { provide: PRESCRIBING_CONTEXT_READER, useClass: PrismaPrescribingContextReader }, // prettier-ignore
    { provide: SURVIVING_CHART_ALLERGY_READER, useClass: PrismaActiveAllergyReader }, // prettier-ignore
    { provide: ALLERGY_ABSENCE_READER, useClass: PrismaAllergyAbsenceReader },
    PrescriptionProposalService,
    // AS-103 to AS-113 (D3). The exams: the clinic's orderable catalogue and
    // the orders of the attention, read; the order is written by `orders`.
    { provide: ORDERING_CONTEXT_READER, useClass: PrismaOrderingContextReader }, // prettier-ignore
    OrderProposalService,
    CurrentUserService,
    // AS-045 to AS-058. The listening (C1).
    {
      provide: LISTENING_STORE,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) =>
        new PrismaListeningStore(prisma, 'CONSULTATION'),
    },
    { provide: LISTENING_CLOCK, useValue: () => new Date() },
    {
      provide: LISTENING_GATEWAY_OPTIONS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        origins: config.get('CORS_ORIGINS', { infer: true }),
      }),
    },
    ListeningService,
    // AS-240 to AS-244 (B3). The preparation: the same listening, over its own
    // store and without the draft's observer (AS-242).
    {
      provide: PREPARATION_LISTENING_STORE,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) =>
        new PrismaListeningStore(prisma, 'PREPARATION'),
    },
    {
      provide: PREPARATION_LISTENING,
      inject: [
        PREPARATION_LISTENING_STORE,
        LISTENING_CLOCK,
        PREPARATION_LISTENING_AUDIO,
        PREPARATION_LISTENING_FINAL_PASS,
      ],
      // AS-575: the preparation's audio and its pass, under its own scope.
      useFactory: (
        store: ListeningStore,
        clock: ListeningClock,
        audio: ListeningAudio | null,
        finalPass: ListeningFinalPass | null,
      ) =>
        new ListeningService(store, clock, audio, finalPass), // prettier-ignore
    },
    ListeningAccess,
    ListeningGateway,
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
    { provide: NOTE_DRAFT_CONTEXT_READER, useClass: PrismaNoteDraftContextReader }, // prettier-ignore
    { provide: NOTE_DRAFT_CLOCK, useValue: () => new Date() },
    NoteDraftService,
    SettledProposals,
    // AS-260 to AS-265. What the conversation says of the chart, as records.
    { provide: CHART_BACKGROUND_READER, useClass: PrismaChartBackgroundReader }, // prettier-ignore
    // AS-536. The referral of the arrival, for the chart context: origin and
    // reason, never the sheet.
    { provide: ARRIVAL_REFERRAL_READER, useClass: PrismaArrivalReferralReader }, // prettier-ignore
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
    // AS-200 to AS-207 (B1). The history without a model.
    { provide: CLINICAL_HISTORY_READER, useClass: PrismaClinicalHistoryReader },
    {
      provide: ASSISTANT_QUALITY_READER,
      useClass: PrismaAssistantQualityReader,
    },
    AssistantQualityService,
    { provide: CLINICAL_HISTORY_CLOCK, useValue: () => new Date() },
    ClinicalHistoryService,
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
    // AS-310 to AS-314 (E17). «Mi voz»: the voiceprint clinica-ai makes, and
    // the switch the listening reads when it opens.
    {
      provide: VOICEPRINT_ENROLLER,
      inject: [ConfigService],
      useFactory: buildVoiceprintEnroller,
    },
    { provide: VOICEPRINT_STORE, useClass: PrismaVoiceprintStore },
    { provide: VOICEPRINT_CLOCK, useValue: () => new Date() },
    { provide: PATIENT_INSTRUCTIONS_STORE, useClass: PrismaPatientInstructionsStore }, // prettier-ignore
    { provide: PATIENT_INSTRUCTIONS_CLOCK, useValue: () => new Date() },
    PatientInstructionsService,
    PatientInstructionsProposalService,
    VoiceprintService,
    { provide: LISTENING_VOICEPRINTS, useExisting: VoiceprintService },
    // AS-619. Its own connection, held while the process lives.
    {
      provide: ASSISTANT_INSTANCE_LOCK,
      inject: [ConfigService],
      useFactory: (config: Config) =>
        new PgAssistantInstanceLock(
          config.get('DATABASE_URL', { infer: true }),
        ),
    },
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
  private audioTimer: NodeJS.Timeout | undefined;
  private finalPassTimer: NodeJS.Timeout | undefined;
  private abandonedTimer: NodeJS.Timeout | undefined;

  /**
   * Audit A1 (ADR-011). The authorization to record (AS-164 to AS-168) is a
   * row of `patient_authorization`, `privacy`'s: whoever composes the
   * application hands in the module that provides `RECORDING_AUTHORIZATION`,
   * as `EncounterModule.withOwners` does.
   */
  static withPrivacy(privacy: Type | DynamicModule): DynamicModule {
    return { module: AssistantModule, imports: [privacy] };
  }

  constructor(
    @Inject(AI_RUN_STORE) private readonly store: AiRunStore,
    @Inject(LISTENING_STORE) private readonly listening: ListeningStore,
    private readonly signing: SigningReviewService,
    // AS-619. The purge, the sweep and the retry run where the assistant runs.
    @Inject(ASSISTANT_INSTANCE_LOCK)
    private readonly lock: AssistantInstanceLock,
    @Optional()
    @Inject(ListeningAudioService)
    private readonly audio?: ListeningAudioService | null,
    @Optional()
    @Inject(LISTENING_AUDIO_STORE)
    private readonly audioIndex?: ListeningAudioStore,
    @Optional()
    @Inject(FinalPassService)
    private readonly finalPass?: FinalPassService | null,
    // AS-647. What proposes once a run's transcript settles.
    @Optional()
    @Inject(SettledProposals)
    private readonly proposals?: SettledProposals | null,
    // AS-651. The two listenings whose lost captures the server stops.
    @Optional()
    @Inject(ListeningService)
    private readonly consultationListening?: ListeningService | null,
    @Optional()
    @Inject(PREPARATION_LISTENING)
    private readonly preparationListening?: ListeningService | null,
  ) {}

  /** AS-026. The switch answers before the session and the permission do. */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(AssistantSwitchMiddleware)
      .forRoutes(
        AssistantDiagnosisController,
        AssistantListeningController,
        AssistantNoteDraftController,
        AssistantChartController,
        AssistantNoteQuestionsController,
        AssistantPrescriptionController,
        AssistantOrdersController,
        AssistantCertificateController,
        AssistantVitalsDictationController,
        AssistantPreparationController,
        AssistantConsultationVitalsController,
        AssistantVoiceprintController,
        AssistantTranscriptSpeakerController,
        PatientInstructionsProposalController,
      );
    // AS-186. The recording as raw bytes, whatever its type, capped at the
    // socket: a larger one is the parser's 413 before it reaches clinica-ai
    // (as DOC-052). Mounted after the switch, so an assistant that is off
    // still answers 404 first.
    consumer
      .apply(express.raw({ type: () => true, limit: MAX_DICTATION_BYTES }))
      .forRoutes(AssistantVitalsDictationController);
    // AS-310. The reading, the same way; only on the PUT that carries it —
    // the switch next to it is JSON.
    consumer
      .apply(express.raw({ type: () => true, limit: MAX_VOICEPRINT_BYTES }))
      .forRoutes({
        path: 'me/voiceprint',
        method: RequestMethod.PUT,
        version: '1',
      });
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
    if (proposals) this.finalPass?.onSettled((listening) => proposals.propose(listening)); // prettier-ignore
    // AS-619. Started by the instance holding the assistant's lock — at boot,
    // or when it takes over from one that stopped — and every tick asks
    // again, so a holder that lost its connection does not purge alongside
    // the one that took the lock.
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
    if (!this.audio) void this.warnAudioLeft();
    if (this.audio) {
      void this.prepareAudio();
      this.audioTimer = setInterval(whileHeld(() => this.sweepAudio()), AUDIO_SWEEP_EVERY_MS); // prettier-ignore
      this.audioTimer.unref();
    }
    void this.stopAbandoned();
    this.abandonedTimer = setInterval(whileHeld(() => this.stopAbandoned()), ABANDONED_SWEEP_EVERY_MS); // prettier-ignore
    this.abandonedTimer.unref();
    if (this.finalPass) {
      void this.retryFinalPass();
      this.finalPassTimer = setInterval(whileHeld(() => this.retryFinalPass()), FINAL_PASS_RETRY_EVERY_MS); // prettier-ignore
      this.finalPassTimer.unref();
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    clearInterval(this.audioTimer);
    clearInterval(this.finalPassTimer);
    clearInterval(this.abandonedTimer);
    await this.finalPass?.shutdown();
  }

  /**
   * AS-651. Each scope on its own: one failing does not keep the other, nor
   * the API; the next minute asks again.
   */
  private async stopAbandoned(): Promise<void> {
    for (const listening of [
      this.consultationListening,
      this.preparationListening,
    ]) {
      // prettier-ignore
      try {
        await listening?.stopAbandoned();
      } catch (error) {
        this.logger.warn(
          { dependency: 'listening_session', error_code: errorName(error) },
          'the listenings left without their device could not be stopped',
        );
      }
    }
  }

  /** AS-585. A failure does not stop the API: the next retry asks again. */
  private async retryFinalPass(): Promise<void> {
    try {
      await this.finalPass?.retryOwed();
    } catch (error) {
      this.logger.warn(
        { dependency: 'listening_final_pass', error_code: errorName(error) },
        'what owes its closing pass could not be asked again',
      );
    }
  }

  /** AS-580, AS-578. The bucket and its rule, then the first sweep. */
  private async prepareAudio(): Promise<void> {
    try {
      await this.audio?.prepare();
    } catch (error) {
      this.logger.warn(
        { dependency: 'listening_audio_bucket', error_code: errorName(error) },
        'the bucket of the temporary audio could not be prepared',
      );
    }
    await this.sweepAudio();
  }

  /**
   * AS-053 (clinical review I3). The switch off, nothing sweeps the bucket:
   * audio kept while it was on is only gone by the bucket's own rule, and
   * without its trail. Said at start, so it is switched on again until the
   * index is empty.
   */
  private async warnAudioLeft(): Promise<void> {
    try {
      const left = (await this.audioIndex?.count()) ?? 0;
      if (left === 0) return;
      this.logger.warn(
        {
          dependency: 'listening_audio',
          count: left,
          error_code: 'listening-audio-left',
        },
        'temporary audio is left with ASSISTANT_AUDIO_RETENTION off: switch it on until it is erased',
      );
    } catch {
      // Not knowing is not a reason not to start.
    }
  }

  /** AS-578. A failure does not stop the API: the next hour retries. */
  private async sweepAudio(): Promise<void> {
    try {
      await this.audio?.sweep();
    } catch (error) {
      this.logger.warn(
        { dependency: 'listening_audio', error_code: errorName(error) },
        'the temporary audio could not be swept',
      );
    }
  }

  /**
   * AS-015, AS-057. The text of the exchanges and the transcripts past their
   * days, each on its own: one failing does not keep the other.
   */
  private async purge(): Promise<void> {
    await this.purgeTranscripts();
    await this.reviewSigned();
    try {
      await this.store.purgeExchanges(new Date());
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
      await this.listening.purge(new Date());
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

/** A code for the log, never a message that could carry text (AS-058). */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

/**
 * AS-053, AS-575, AS-580. The temporary audio only with its switch on; the
 * key and the store's credentials were checked at start (`validateEnv`).
 */
export function buildListeningAudio(
  config: Config,
  store: ListeningAudioStore,
  authorization: RecordingAuthorization,
): ListeningAudioService | null {
  if (config.get('ASSISTANT_AUDIO_RETENTION', { infer: true }) !== true) {
    return null;
  }
  const vault = new S3ListeningAudioVault({
    endpoint: config.get('S3_ENDPOINT', { infer: true }) ?? '',
    region: config.get('S3_REGION', { infer: true }),
    accessKeyId: config.get('S3_ACCESS_KEY', { infer: true }) ?? '',
    secretAccessKey: config.get('S3_SECRET_KEY', { infer: true }) ?? '',
    bucket: config.get('ASSISTANT_AUDIO_BUCKET', { infer: true }),
    key: Buffer.from(String(config.get('ASSISTANT_AUDIO_KEY', { infer: true }) ?? ''), 'base64'), // prettier-ignore
  });
  return new ListeningAudioService(
    vault,
    store,
    () => new Date(),
    authorization,
  );
}

/**
 * AS-586. A request carries at most 150 s of audio and waits in `clinica-ai`'s
 * queue behind the live listenings (CAI-008): two minutes before it is
 * taken for unanswered and asked again.
 */
const FINAL_PASS_TIMEOUT_MS = 120_000;

/** AS-581. Only with its switch on; the secret was checked at start. */
/** AS-593, AS-644. Without the final pass, no turns and nothing listened to. */
function conversationOf(
  scope: ListeningScope,
  config: Config,
  store: FinalPassStore,
  sessions: ListeningStore,
): ConversationService {
  const pass = config.get('ASSISTANT_FINAL_PASS', { infer: true });
  return new ConversationService(scope, pass ? store : null, sessions);
}

export function buildFinalPassRecognizer(
  config: Config,
): FinalPassRecognizer | null {
  const secret = config.get('ASSISTANT_AI_SERVICE_SECRET', { infer: true });
  if (!config.get('ASSISTANT_FINAL_PASS', { infer: true }) || !secret) {
    return null;
  }
  return new ClinicaAiFinalPass(
    config.get('ASSISTANT_AI_SERVICE_URL', { infer: true }),
    secret,
    FINAL_PASS_TIMEOUT_MS,
  );
}

/**
 * AS-634 (CAI-053). `clinica-ai`'s whole pass over a run at «Detener»;
 * asking nothing with `ASSISTANT_WHOLE_PASS` off or without the shared
 * secret, but failing what a previous start left waiting (AS-637).
 */
export function buildWholePass(
  config: Config,
  store: WholePassStore,
  audio: FinalPassAudio,
  clock: () => Date,
  voiceprints: ListeningVoiceprints | null,
): WholePass {
  const secret = config.get('ASSISTANT_AI_SERVICE_SECRET', { infer: true });
  // AS-637. Off, it still fails what was left waiting, and erases its audio.
  const recognizer =
    config.get('ASSISTANT_WHOLE_PASS', { infer: true }) && secret
      ? new ClinicaAiWholePass(config.get('ASSISTANT_AI_SERVICE_URL', { infer: true }), secret) // prettier-ignore
      : null;
  return new WholePass(recognizer, store, audio, clock, voiceprints);
}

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

/**
 * AS-310, AS-311. `clinica-ai` makes the voiceprint with the shared secret;
 * without the secret nothing is sent and «Mi voz» says why.
 */
export function buildVoiceprintEnroller(config: Config): VoiceprintEnroller {
  const secret = config.get('ASSISTANT_AI_SERVICE_SECRET', { infer: true });
  if (!secret) return new MissingVoiceprintEnroller();
  return new ClinicaAiVoiceprintEnroller({
    baseUrl: config.get('ASSISTANT_AI_SERVICE_URL', { infer: true }),
    secret,
    timeoutMs: VOICEPRINT_TIMEOUT_MS,
    statusTimeoutMs: config.get('ASSISTANT_AI_SERVICE_TIMEOUT_MS', { infer: true }), // prettier-ignore
  });
}

/** CAI-016. Two minutes of reading through whisper and the voice model. */
const VOICEPRINT_TIMEOUT_MS = 120_000;

/**
 * AS-006, AS-029. The one door to a model. In the demonstration mode the only
 * provider is the script, priced at zero; `validateEnv` has already refused
 * that mode with any road to a real provider.
 */
export function buildLlmClient(
  config: Config,
  store: AiRunStore,
  only?: typeof CONSULTATION_VITALS_PROVIDERS,
): LlmClient {
  const demo = config.get('ASSISTANT_FAKE_PROVIDER', { infer: true });
  const ceiling = config.get('ASSISTANT_MONTHLY_SPEND_CEILING_USD', { infer: true }); // prettier-ignore
  return new RoutingLlmClient({
    providers: demo
      ? [new DemoLlmProvider()]
      : buildProviderChain({
          allowRemote: config.get('ASSISTANT_ALLOW_REMOTE', { infer: true }),
          keys: {
            gemini: config.get('ASSISTANT_GEMINI_API_KEY', { infer: true }),
            anthropic: config.get('ASSISTANT_ANTHROPIC_API_KEY', { infer: true }), // prettier-ignore
            openai: config.get('ASSISTANT_OPENAI_API_KEY', { infer: true }),
          },
        }, fetch, only), // prettier-ignore
    store,
    prices: demo ? DEMO_PRICES : LLM_PRICES,
    // The script costs nothing; a ceiling of zero still admits it.
    ceilingUsd: demo ? (ceiling ?? 0) : ceiling,
    timeoutMs: config.get('ASSISTANT_PROVIDER_TIMEOUT_MS', { infer: true }),
    exchangeLog: config.get('ASSISTANT_EXCHANGE_LOG', { infer: true }),
    clock: () => new Date(),
    newRequestId: randomUUID,
  });
}

/**
 * AS-025, AS-029, AS-031. The demonstration's fake, or clinica-ai —
 * `MissingPseudonymizer` while it has no shared secret.
 */
export function buildPseudonymizer(config: Config): Pseudonymizer {
  return config.get('ASSISTANT_FAKE_PROVIDER', { infer: true })
    ? new DemoPseudonymizer()
    : pseudonymizerFor({
        url: config.get('ASSISTANT_AI_SERVICE_URL', { infer: true }),
        secret: config.get('ASSISTANT_AI_SERVICE_SECRET', { infer: true }),
        timeoutMs: config.get('ASSISTANT_AI_SERVICE_TIMEOUT_MS', { infer: true }), // prettier-ignore
      });
}
