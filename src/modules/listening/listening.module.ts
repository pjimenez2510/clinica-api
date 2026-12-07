import express from 'express';

import {
  type DynamicModule,
  Inject,
  Logger,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  Optional,
  RequestMethod,
  type Type,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { asEverySite } from '../../shared/authorisation/database-site-scope';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../shared/clinical/assistant-site-switch.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../shared/clinical/recording-authorization.port';
import { assistantEnabledProvider } from '../../shared/config/assistant-enabled';
import type { Env } from '../../shared/config/env.schema';
import {
  ASSISTANT_INSTANCE_LOCK,
  type AssistantInstanceLock,
} from '../../shared/contracts/assistant-instance-lock.port';
import { LiveEventBus } from '../../shared/events/live-event-bus';
import { AssistantSwitchMiddleware } from '../../shared/http/assistant-switch.middleware';
import { PgAssistantInstanceLock } from '../../shared/infrastructure/assistant-instance/pg-assistant-instance.lock';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import {
  LISTENING_CONVERSATION,
  PREPARATION_LISTENING_CONVERSATION,
} from '../../shared/listening/conversation.port';
import {
  LISTENING_CAPTURE,
  LISTENING_SESSIONS,
  LISTENING_STARTERS,
  PREPARATION_LISTENING_CAPTURE,
  PREPARATION_LISTENING_SCREEN,
  TRANSCRIPT_PURGE,
  TRANSCRIPT_SETTLING,
  type ListeningCapture,
  type ListeningSessions,
  type ListeningStarters,
  type TranscriptPurge,
  type TranscriptSettling,
} from '../../shared/listening/listening.port';
import type { ListeningScope } from '../../shared/listening/transcript';

import { ConversationService } from './application/conversation.service';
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
import { FinalPassService } from './application/final-pass.service';
import {
  LISTENING_AUDIO,
  LISTENING_AUDIO_STORE,
  PREPARATION_LISTENING_AUDIO,
  type ListeningAudio,
  type ListeningAudioStore,
} from './application/listening-audio.port';
import { ListeningAudioService } from './application/listening-audio.service';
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
import { PreparationListeningScreenService } from './application/preparation-listening-screen.service';
import { TRANSCRIPT_ERASURE_STORE } from './application/transcript-erasure.port';
import {
  TRANSCRIPT_ERASURE_CLOCK,
  TranscriptErasureService,
} from './application/transcript-erasure.service';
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
import { WholePass } from './application/whole-pass.service';
import { AssistantListeningController } from './assistant-listening.controller';
import { AssistantTranscriptSpeakerController } from './assistant-transcript-speaker.controller';
import { AssistantTranscriptsController } from './assistant-transcripts.controller';
import { AssistantVoiceprintController } from './assistant-voiceprint.controller';
import { MAX_VOICEPRINT_BYTES } from './http/limits';
import { ClinicaAiFinalPass } from './infrastructure/clinica-ai.final-pass';
import {
  ClinicaAiVoiceprintEnroller,
  MissingVoiceprintEnroller,
} from './infrastructure/clinica-ai.voiceprint-enroller';
import { ClinicaAiWholePass } from './infrastructure/clinica-ai.whole-pass';
import {
  LISTENING_GATEWAY_OPTIONS,
  ListeningGateway,
} from './infrastructure/listening.gateway';
import { PrismaFinalPassStore } from './infrastructure/prisma-final-pass.store';
import { PrismaListeningAudioStore } from './infrastructure/prisma-listening-audio.store';
import { PrismaListeningStore } from './infrastructure/prisma-listening.store';
import { PrismaTranscriptErasureStore } from './infrastructure/prisma-transcript-erasure.store';
import { PrismaVoiceprintStore } from './infrastructure/prisma-voiceprint.store';
import { S3ListeningAudioVault } from './infrastructure/s3-listening-audio.vault';

/** AS-578. The temporary audio is swept every hour. */
const AUDIO_SWEEP_EVERY_MS = 3_600_000;
/** AS-585. How often what still owes its closing pass is asked again. */
const FINAL_PASS_RETRY_EVERY_MS = 300_000;
/** AS-651. How often the listenings lost and never resumed are looked for. */
const ABANDONED_SWEEP_EVERY_MS = 60_000;

/**
 * The listening (audit A11, third cut): the capture over the socket, its
 * temporary audio, the final pass and its turns, the voiceprints and the
 * erasure of what was kept. Cut out of `assistant`, which reads it through
 * the ports of `shared/listening/` and the instance lock it lends.
 */
@Module({
  controllers: [
    AssistantListeningController,
    AssistantVoiceprintController,
    AssistantTranscriptSpeakerController,
    // AS-520 to AS-524 (E33). Outside the switch: what was kept is erased
    // even when the assistant is no longer used (AS-522).
    AssistantTranscriptsController,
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
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    assistantEnabledProvider,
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
    // AS-240 to AS-244. The ticket and the state of the preparation's
    // listening, for the preparation's screen (`assistant`).
    PreparationListeningScreenService,
    // AS-310 to AS-314 (E17). «Mi voz»: the voiceprint clinica-ai makes, and
    // the switch the listening reads when it opens.
    {
      provide: VOICEPRINT_ENROLLER,
      inject: [ConfigService],
      useFactory: buildVoiceprintEnroller,
    },
    { provide: VOICEPRINT_STORE, useClass: PrismaVoiceprintStore },
    { provide: VOICEPRINT_CLOCK, useValue: () => new Date() },
    VoiceprintService,
    { provide: LISTENING_VOICEPRINTS, useExisting: VoiceprintService },
    // AS-619. Its own connection, held while the process lives; lent to
    // `assistant`, whose purge and drafts run under the same lock.
    {
      provide: ASSISTANT_INSTANCE_LOCK,
      inject: [ConfigService],
      useFactory: (config: Config) =>
        new PgAssistantInstanceLock(
          config.get('DATABASE_URL', { infer: true }),
        ),
    },
    // What `assistant` reads of the listening, each port with only what it
    // asks — never the services themselves (audit A11, third cut).
    {
      provide: LISTENING_CAPTURE,
      inject: [ListeningService],
      useFactory: captureOf,
    },
    {
      provide: PREPARATION_LISTENING_CAPTURE,
      inject: [PREPARATION_LISTENING],
      useFactory: captureOf,
    },
    {
      provide: TRANSCRIPT_SETTLING,
      inject: [FinalPassService],
      useFactory: (
        finalPass: FinalPassService | null,
      ): TranscriptSettling | null =>
        // prettier-ignore
        finalPass && {
          settle: (listening, maxMs) => finalPass.settle(listening, maxMs),
          onSettled: (handler) => finalPass.onSettled(handler),
        },
    },
    {
      provide: LISTENING_STARTERS,
      inject: [FINAL_PASS_STORE],
      useFactory: (store: FinalPassStore): ListeningStarters => ({
        starter: (listening) => store.starter(listening),
      }),
    },
    {
      provide: LISTENING_SESSIONS,
      inject: [LISTENING_STORE],
      useFactory: (store: ListeningStore): ListeningSessions => ({
        find: (encounterId) => store.find(encounterId),
      }),
    },
    {
      provide: TRANSCRIPT_PURGE,
      inject: [LISTENING_STORE],
      useFactory: (store: ListeningStore): TranscriptPurge => ({
        purge: (now) => store.purge(now),
      }),
    },
    {
      provide: PREPARATION_LISTENING_SCREEN,
      useExisting: PreparationListeningScreenService,
    },
  ],
  exports: [
    LISTENING_CONVERSATION,
    PREPARATION_LISTENING_CONVERSATION,
    LISTENING_CAPTURE,
    PREPARATION_LISTENING_CAPTURE,
    TRANSCRIPT_SETTLING,
    LISTENING_STARTERS,
    LISTENING_SESSIONS,
    TRANSCRIPT_PURGE,
    PREPARATION_LISTENING_SCREEN,
    ASSISTANT_INSTANCE_LOCK,
  ],
})
export class ListeningModule
  implements NestModule, OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ListeningModule.name);
  private audioTimer: NodeJS.Timeout | undefined;
  private finalPassTimer: NodeJS.Timeout | undefined;
  private abandonedTimer: NodeJS.Timeout | undefined;

  /**
   * Audit A1/A11. What the listening reads of other modules' rows is read by
   * the module that owns them:
   * - `privacy`: the authorization to record (AS-164 to AS-168),
   *   `RECORDING_AUTHORIZATION` over `patient_authorization`;
   * - `configuration`: the site switch (AS-161), `ASSISTANT_SITE_SWITCH`
   *   over `site_parameter`;
   * - `encounterContext`: the attention the listening is opened on (AS-045,
   *   AS-240), `CODING_CONTEXT_READER`;
   * - `aiGateway`: the one door to `ai_exchange` (audit A11).
   */
  static withOwners(owners: {
    privacy: Type | DynamicModule;
    configuration: Type | DynamicModule;
    encounterContext: Type | DynamicModule;
    aiGateway: Type | DynamicModule;
  }): DynamicModule {
    return {
      module: ListeningModule,
      imports: [
        owners.privacy,
        owners.configuration,
        owners.encounterContext,
        owners.aiGateway,
      ],
    };
  }

  constructor(
    // AS-619. The sweeps and the retry run where the assistant runs.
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
        AssistantListeningController,
        AssistantVoiceprintController,
        AssistantTranscriptSpeakerController,
      );
    // AS-310. The reading as raw bytes, whatever its type, capped at the
    // socket; only on the PUT that carries it — the switch next to it is JSON.
    // Mounted after the switch, so an assistant that is off still answers 404
    // first.
    consumer
      .apply(express.raw({ type: () => true, limit: MAX_VOICEPRINT_BYTES }))
      .forRoutes({
        path: 'me/voiceprint',
        method: RequestMethod.PUT,
        version: '1',
      });
  }

  /**
   * AS-619. Started by the instance holding the assistant's lock — at boot,
   * or when it takes over from one that stopped — and every tick asks again.
   * At bootstrap, after every module's init: `assistant` has told the final
   * pass what proposes once a run settles (AS-647) and queued its purge first
   * on the same lock, so the order of the work is the one it had in one
   * module. D-361 §8 (AU-100): the sweeps are the clinic's work, with no
   * person; every timer started here inherits the scope of every site.
   */
  onApplicationBootstrap(): void {
    this.lock.onceHeld(() => {
      void asEverySite('background-timer', () => Promise.resolve(this.start()));
    });
  }

  private start(): void {
    const whileHeld = (work: () => Promise<void>) => () => {
      if (this.lock.isHeld()) void work();
    };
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
}

type Config = ConfigService<Env, true>;

/** A code for the log, never a message that could carry text (AS-058). */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

/** AS-140. What a signature asks of a listening: whether it captures, and to close it. */
function captureOf(
  listening: ListeningService | null,
): ListeningCapture | null {
  return (
    listening && {
      capturing: (encounterId) => listening.capturing(encounterId),
      close: (encounterId) => listening.close(encounterId),
    }
  );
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

/** AS-581. Only with its switch on; the secret was checked at start. */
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
