import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecordingAuthorization } from '../../shared/clinical/recording-authorization.port';
import type { Env } from '../../shared/config/env.schema';

import type { FinalPassService } from './application/final-pass.service';
import type { ListeningAudioStore } from './application/listening-audio.port';
import type { ListeningAudioService } from './application/listening-audio.service';
import type { ListeningService } from './application/listening.service';
import { ASSISTANT_INSTANCE_LOCK } from '../../shared/contracts/assistant-instance-lock.port';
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
} from '../../shared/listening/listening.port';
import { ClinicaAiFinalPass } from './infrastructure/clinica-ai.final-pass';
import {
  ListeningModule,
  buildFinalPassRecognizer,
  buildListeningAudio,
} from './listening.module';

/** AS-619. This process holds the assistant's lock. */
function heldLock(held = true) {
  const later: (() => void | Promise<void>)[] = [];
  return {
    acquire: () => Promise.resolve(held),
    isHeld: () => held,
    onceHeld: (work: () => void | Promise<void>) => {
      if (held) void work();
      else later.push(work);
    },
    later,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the sweep of the abandoned listenings (AS-651)', () => {
  const sweeper = () => ({ stopAbandoned: vi.fn(() => Promise.resolve(0)) });

  const build = (
    lock: ReturnType<typeof heldLock>,
    consultation: unknown,
    preparation: unknown,
  ) =>
    // prettier-ignore
    new ListeningModule(
      lock,
      null,
      undefined,
      null,
      consultation as ListeningService,
      preparation as ListeningService,
    );

  it('AS-651 both scopes are swept at start and every minute, until it is destroyed', async () => {
    vi.useFakeTimers();
    const consultation = sweeper();
    const preparation = sweeper();
    const module = build(heldLock(), consultation, preparation);

    module.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await module.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(consultation.stopAbandoned).toHaveBeenCalledTimes(3);
    expect(preparation.stopAbandoned).toHaveBeenCalledTimes(3);
  });

  it('AS-651 AS-619 without the assistant lock nothing is swept, and it starts when the lock is taken', async () => {
    vi.useFakeTimers();
    const consultation = sweeper();
    const lock = heldLock(false);
    const module = build(lock, consultation, sweeper());

    module.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(consultation.stopAbandoned).not.toHaveBeenCalled();

    for (const work of lock.later) await work();
    await vi.advanceTimersByTimeAsync(0);
    expect(consultation.stopAbandoned).toHaveBeenCalledTimes(1);
    await module.onModuleDestroy();
  });

  it('AS-651 a failed sweep does not stop the API, and the other scope is still swept', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const consultation = { stopAbandoned: vi.fn(() => Promise.reject(new Error('down'))) }; // prettier-ignore
    const preparation = sweeper();
    const module = build(heldLock(), consultation, preparation);

    expect(() => module.onApplicationBootstrap()).not.toThrow();
    await vi.waitFor(() =>
      expect(preparation.stopAbandoned).toHaveBeenCalled(),
    );
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await module.onModuleDestroy();
  });
});

describe('the temporary audio of the listening (AS-053, AS-578, AS-580)', () => {
  const HOUR_MS = 3_600_000;
  const store = {} as ListeningAudioStore;
  const authorization = {} as RecordingAuthorization;
  const config = (values: Partial<Env>) =>
    ({
      get: (key: keyof Env) =>
        ({
          ASSISTANT_AUDIO_BUCKET: 'clinica-escucha-temporal',
          S3_ENDPOINT: 'http://localhost:9000',
          S3_ACCESS_KEY: 'k',
          S3_SECRET_KEY: 's',
          S3_REGION: 'us-east-1',
          ASSISTANT_AUDIO_KEY: Buffer.alloc(32, 1).toString('base64'),
          ...values,
        })[key],
    }) as unknown as ConfigService<Env, true>;

  it('AS-053: with the switch off there is no audio service, so nothing is written', () => {
    expect(
      buildListeningAudio(config({ ASSISTANT_AUDIO_RETENTION: false }), store, authorization), // prettier-ignore
    ).toBeNull();
  });

  it('AS-580: with the switch on there is one (positive control)', () => {
    expect(
      buildListeningAudio(config({ ASSISTANT_AUDIO_RETENTION: true }), store, authorization), // prettier-ignore
    ).not.toBeNull();
  });

  function audio() {
    const prepare = vi.fn(() => Promise.resolve());
    const sweep = vi.fn(() => Promise.resolve());
    const drain = vi.fn(() => Promise.resolve());
    return {
      service: { prepare, sweep, drain } as unknown as ListeningAudioService,
      prepare,
      sweep,
    };
  }

  it('AS-578 AS-580: prepares the bucket, and sweeps at boot and every hour until destroyed', async () => {
    vi.useFakeTimers();
    const { service, prepare, sweep } = audio();
    const module = new ListeningModule(heldLock(), service); // prettier-ignore

    module.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(3 * HOUR_MS);
    await module.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(3 * HOUR_MS);

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(sweep).toHaveBeenCalledTimes(4);
  });

  it('AS-578: a failed sweep does not stop the API, and the next hour tries again', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, sweep } = audio();
    sweep.mockImplementation(() => Promise.reject(new Error('down')));
    const module = new ListeningModule(heldLock(), service); // prettier-ignore

    expect(() => module.onApplicationBootstrap()).not.toThrow();
    await vi.advanceTimersByTimeAsync(HOUR_MS);
    await module.onModuleDestroy();

    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it('AS-053: with the switch off and audio left in the index, it says so at start', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const left = { count: vi.fn(() => Promise.resolve(2)) } as unknown as ListeningAudioStore; // prettier-ignore
    const module = new ListeningModule(heldLock(), null, left); // prettier-ignore

    module.onApplicationBootstrap();
    await vi.waitFor(() =>
      expect(JSON.stringify(warn.mock.calls)).toContain('listening-audio-left'),
    );
    await module.onModuleDestroy();
  });

  it('AS-053: with the switch off and nothing left, it says nothing (control)', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const count = vi.fn(() => Promise.resolve(0));
    const empty = { count } as unknown as ListeningAudioStore;
    const module = new ListeningModule(heldLock(), null, empty); // prettier-ignore

    module.onApplicationBootstrap();
    await vi.waitFor(() => expect(count).toHaveBeenCalled());
    await module.onModuleDestroy();

    expect(JSON.stringify(warn.mock.calls)).not.toContain(
      'listening-audio-left',
    );
  });
});

describe('the final pass driven by the API (AS-581, AS-585)', () => {
  const MINUTE_MS = 60_000;
  const config = (values: Partial<Env>) =>
    ({
      get: (key: keyof Env) =>
        ({
          ASSISTANT_AI_SERVICE_URL: 'http://127.0.0.1:8100',
          ASSISTANT_AI_SERVICE_SECRET: 's'.repeat(64),
          ...values,
        })[key],
    }) as unknown as ConfigService<Env, true>;

  it('AS-581: with the switch off nothing asks clinica-ai', () => {
    expect(
      buildFinalPassRecognizer(config({ ASSISTANT_FINAL_PASS: false })),
    ).toBeNull();
  });

  it('AS-581: with the switch on, clinica-ai is asked (positive control)', () => {
    expect(
      buildFinalPassRecognizer(config({ ASSISTANT_FINAL_PASS: true })),
    ).toBeInstanceOf(ClinicaAiFinalPass);
  });

  function finalPass() {
    const retryOwed = vi.fn(() => Promise.resolve());
    const shutdown = vi.fn(() => Promise.resolve());
    return {
      service: { retryOwed, shutdown } as unknown as FinalPassService,
      retryOwed,
      shutdown,
    };
  }

  it('AS-585: asks again what owes its closing pass at boot and every 5 min until destroyed, and cuts what is in course', async () => {
    vi.useFakeTimers();
    const { service, retryOwed, shutdown } = finalPass();
    const module = new ListeningModule(heldLock(), null, undefined, service); // prettier-ignore

    module.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    await module.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);

    expect(retryOwed).toHaveBeenCalledTimes(3);
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it('AS-585: a failed retry does not stop the API, and the next one asks again', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, retryOwed } = finalPass();
    retryOwed.mockImplementation(() => Promise.reject(new Error('down')));
    const module = new ListeningModule(heldLock(), null, undefined, service); // prettier-ignore

    expect(() => module.onApplicationBootstrap()).not.toThrow();
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    await module.onModuleDestroy();

    expect(retryOwed).toHaveBeenCalledTimes(2);
  });
});

describe('what the listening serves and lends (audit A11, third cut)', () => {
  it('AS-045 AS-310 AS-520 serves the listening, the voiceprint and the erasure', () => {
    const controllers = (Reflect.getMetadata('controllers', ListeningModule) as { name: string }[]).map((c) => c.name); // prettier-ignore
    expect(controllers.sort()).toEqual(['AssistantListeningController', 'AssistantTranscriptSpeakerController', 'AssistantTranscriptsController', 'AssistantVoiceprintController']); // prettier-ignore
  });

  it('AS-140 AS-596 AS-619 lends only its ports and the one instance lock, and is not global', () => {
    expect(Reflect.getMetadata('exports', ListeningModule)).toEqual([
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
    ]);
    expect(Reflect.getMetadata('__module:global__', ListeningModule)).toBeUndefined(); // prettier-ignore
  });

  it('AS-619 AS-678 starts its sweeps at bootstrap, never at init: after assistant queued its purge and told the final pass what proposes', () => {
    expect(ListeningModule.prototype).toHaveProperty('onApplicationBootstrap');
    expect(ListeningModule.prototype).not.toHaveProperty('onModuleInit');
  });
});
