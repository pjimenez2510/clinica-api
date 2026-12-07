import express from 'express';

import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  type Type,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { assistantDemoProvider } from '../../shared/config/assistant-demo';
import { assistantEnabledProvider } from '../../shared/config/assistant-enabled';
import type { Env } from '../../shared/config/env.schema';
import {
  PREPARATION_VITALS_READING,
  type PreparationVitalsReading,
} from '../../shared/contracts/preparation-vitals-reading.port';
import { AssistantSwitchMiddleware } from '../../shared/http/assistant-switch.middleware';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';

import {
  CONSULTATION_VITALS_ASSISTANT,
  CONSULTATION_VITALS_ON,
  ConsultationVitalsReadingService,
} from './application/consultation-vitals-reading.service';
import {
  DICTATION_ASSISTANT_ON,
  DictationAssistant,
} from './application/dictation-assistant';
import {
  DICTATION_TRANSCRIBER,
  type DictationTranscriber,
} from './application/dictation-transcriber.port';
import {
  PREPARATION_ASSISTANT,
  PreparationReadingService,
} from './application/preparation-reading.service';
import { VitalsDictationService } from './application/vitals-dictation.service';
import { AssistantConsultationVitalsController } from './assistant-consultation-vitals.controller';
import { AssistantPreparationReadingController } from './assistant-preparation-reading.controller';
import { AssistantVitalsDictationController } from './assistant-vitals-dictation.controller';
import { consultationVitalsSwitches } from './consultation-vitals-switches';
import { MAX_DICTATION_BYTES } from './http/limits';
import { dictationTranscriberFor } from './infrastructure/clinica-ai.dictation-transcriber';

type Config = ConfigService<Env, true>;

const consultationVitalsSwitchesOf = (config: Config) =>
  consultationVitalsSwitches({
    ASSISTANT_CONSULTATION_VITALS: config.get('ASSISTANT_CONSULTATION_VITALS', { infer: true }) === true, // prettier-ignore
    ASSISTANT_CONSULTATION_VITALS_REMOTE: config.get('ASSISTANT_CONSULTATION_VITALS_REMOTE', { infer: true }) === true, // prettier-ignore
    ASSISTANT_ALLOW_REMOTE: config.get('ASSISTANT_ALLOW_REMOTE', { infer: true }) === true, // prettier-ignore
    ASSISTANT_FAKE_PROVIDER: config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true, // prettier-ignore
  });

/**
 * The vital signs the assistant reads (audit A11, fourth cut): the dictated
 * ones of the Signos tab (B2, E27), the preparation listened to (B3) and the
 * consultation read for Signos (D-286). It has no table and writes nothing:
 * each reading is a proposal for the taking's form (P1), which the screen
 * saves through `encounter`.
 *
 * Behind `ASSISTANT_ENABLED` and the site's switch (AS-026, AS-161), as the
 * rest of the assistant. Not global.
 */
@Module({
  controllers: [
    AssistantVitalsDictationController,
    AssistantPreparationReadingController,
    AssistantConsultationVitalsController,
  ],
  providers: [
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    assistantEnabledProvider,
    assistantDemoProvider,
    CurrentUserService,
    // AS-245 to AS-252 (B3). The preparation read into a proposal.
    {
      provide: PREPARATION_ASSISTANT,
      inject: [ConfigService],
      useFactory: (config: Config): boolean =>
        config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true ||
        (config.get('ASSISTANT_ALLOW_REMOTE', { infer: true }) === true &&
          config.get('ASSISTANT_PREPARATION_REMOTE', { infer: true }) === true),
    },
    PreparationReadingService,
    // AS-654, AS-682. What `SettledProposals` asks once a preparation's
    // transcript settles: only the reading, on the instance the route answers
    // from, so its memory (AS-649, AS-681) is one.
    {
      provide: PREPARATION_VITALS_READING,
      inject: [PreparationReadingService],
      useFactory: (
        reading: PreparationReadingService,
      ): PreparationVitalsReading => ({
        read: async (encounterId, requester) => {
          await reading.read(encounterId, requester);
        },
      }),
    },
    // AS-427 to AS-435 (D-286). The consultation read for Signos.
    // AS-439. On only where the assistant reads: never the rules alone.
    {
      provide: CONSULTATION_VITALS_ON,
      inject: [ConfigService],
      useFactory: (config: Config): boolean =>
        consultationVitalsSwitchesOf(config).on,
    },
    {
      provide: CONSULTATION_VITALS_ASSISTANT,
      inject: [ConfigService],
      useFactory: (config: Config): boolean =>
        consultationVitalsSwitchesOf(config).byAssistant,
    },
    ConsultationVitalsReadingService,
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
      useFactory: (config: Config): boolean =>
        config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true ||
        (config.get('ASSISTANT_ALLOW_REMOTE', { infer: true }) === true &&
          config.get('ASSISTANT_DICTATION_REMOTE', { infer: true }) === true),
    },
    DictationAssistant,
    VitalsDictationService,
  ],
  exports: [PREPARATION_VITALS_READING],
})
export class VitalsCaptureModule implements NestModule {
  /**
   * Audit A1/A2 (ADR-011). What the vital signs read of other modules, read
   * by their owners and handed in by whoever composes the application:
   * - `privacy`: the authorization to record (AS-169, AS-573),
   *   `RECORDING_AUTHORIZATION`;
   * - `configuration`: the site switches (AS-161), `ASSISTANT_SITE_SWITCH`;
   * - `encounterContext`: the attention (AS-180, AS-245, AS-427),
   *   `CODING_CONTEXT_READER`;
   * - `aiGateway`: the one door to a model (AS-439, AS-457):
   *   `LLM_CLIENT`, `CONSULTATION_VITALS_LLM` and `PSEUDONYMIZER`;
   * - `listening`: the conversations read (AS-245, AS-427),
   *   `LISTENING_CONVERSATION` and `PREPARATION_LISTENING_CONVERSATION`.
   */
  static withOwners(owners: {
    privacy: Type | DynamicModule;
    configuration: Type | DynamicModule;
    encounterContext: Type | DynamicModule;
    aiGateway: Type | DynamicModule;
    listening: Type | DynamicModule;
  }): DynamicModule {
    return {
      module: VitalsCaptureModule,
      imports: [
        owners.privacy,
        owners.configuration,
        owners.encounterContext,
        owners.aiGateway,
        owners.listening,
      ],
    };
  }

  /** AS-026. The switch answers before the session and the permission do. */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(AssistantSwitchMiddleware)
      .forRoutes(
        AssistantVitalsDictationController,
        AssistantPreparationReadingController,
        AssistantConsultationVitalsController,
      );
    // AS-186. The recording as raw bytes, whatever its type, capped at the
    // socket: a larger one is the parser's 413 before it reaches clinica-ai
    // (as DOC-052). Mounted after the switch, so an assistant that is off
    // still answers 404 first.
    consumer
      .apply(express.raw({ type: () => true, limit: MAX_DICTATION_BYTES }))
      .forRoutes(AssistantVitalsDictationController);
  }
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
