import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiRunStore } from './application/ai-run.store';
import type { ListeningStore } from './application/listening.store';
import type { ListeningService } from './application/listening.service';
import type { SigningReviewService } from './application/signing-review.service';
import type { ConfigService } from '@nestjs/config';

import { ASSISTANT_AT_SIGNING } from '../../shared/clinical/assistant-at-signing.port';
import type { Env } from '../../shared/config/env.schema';

import type { AiRunRecord } from './application/ai-run.store';
import { CONSULTATION_VITALS_LLM } from './application/consultation-vitals-reading.service';
import {
  instruction,
  LLM_CLIENT,
  type LlmClient,
  type PseudonymizedText,
} from './application/llm-client.port';
import {
  PROBLEMS_PURPOSE,
  problemsAnswer,
} from './application/problem-coding.prompts';
import { MissingPseudonymizer } from './application/pseudonymizer.port';
import { AssistantNotConfiguredError } from './domain/assistant.errors';
import {
  AssistantModule,
  buildFinalPassRecognizer,
  buildListeningAudio,
  buildLlmClient,
  buildPseudonymizer,
} from './assistant.module';
import type { ListeningAudioService } from './application/listening-audio.service';
import type { FinalPassService } from './application/final-pass.service';
import { ClinicaAiFinalPass } from './infrastructure/clinica-ai.final-pass';
import type { ListeningAudioStore } from './application/listening-audio.port';
import type { RecordingAuthorization } from '../../shared/clinical/recording-authorization.port';
import { DemoPseudonymizer } from './infrastructure/demo/demo.pseudonymizer';

const DAY_MS = 86_400_000;

function storeWith(purge: AiRunStore['purgeExchanges']) {
  const purgeExchanges = vi.fn(purge);
  const store: AiRunStore = {
    record: vi.fn(),
    spentSince: vi.fn(),
    purgeExchanges,
  };
  return { store, purgeExchanges };
}

function transcripts(purge: () => Promise<number> = () => Promise.resolve(0)) {
  const purgeTranscripts = vi.fn(purge);
  const store: ListeningStore = {
    find: vi.fn(),
    save: vi.fn(),
    advance: vi.fn(),
    purge: purgeTranscripts,
    abandoned: vi.fn(),
    stopAbandoned: vi.fn(),
    forget: vi.fn(),
  };
  return { store, purgeTranscripts };
}

function signing(sweep: () => Promise<number> = () => Promise.resolve(0)) {
  const sweepSigned = vi.fn(sweep);
  return {
    service: { sweep: sweepSigned } as unknown as SigningReviewService,
    sweepSigned,
  };
}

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

describe('AssistantModule', () => {
  it('AS-015 purges the exchanges at boot and once a day after, until it is destroyed', async () => {
    vi.useFakeTimers();
    const { store, purgeExchanges } = storeWith(() => Promise.resolve(0));
    const module = new AssistantModule(
      store,
      transcripts().store,
      signing().service,
      heldLock(),
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);
    await module.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);

    expect(purgeExchanges).toHaveBeenCalledTimes(3);
  });

  it('AS-619 without the assistant lock nothing is purged, and it starts when the lock is taken', async () => {
    vi.useFakeTimers();
    const { store, purgeExchanges } = storeWith(() => Promise.resolve(0));
    const lock = heldLock(false);
    const module = new AssistantModule(
      store,
      transcripts().store,
      signing().service,
      lock,
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);
    expect(purgeExchanges).not.toHaveBeenCalled();

    // The other instance stopped; this one took the lock over.
    for (const work of lock.later) await work();
    await vi.advanceTimersByTimeAsync(0);
    expect(purgeExchanges).toHaveBeenCalledTimes(1);
    await module.onModuleDestroy();
  });

  it('AS-015 AS-018 a failed purge does not stop the API and logs no text', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store } = storeWith(() =>
      Promise.reject(new Error('DELETE … Persona_1 refiere dolor')),
    );
    const module = new AssistantModule(
      store,
      transcripts().store,
      signing().service,
      heldLock(),
    );

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await module.onModuleDestroy();

    expect(JSON.stringify(warn.mock.calls)).not.toContain('Persona_1');
  });
});

describe('the purge of transcripts (AS-057)', () => {
  it('AS-057 purges the transcripts at boot and once a day, even when the exchanges fail', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { store } = storeWith(() => Promise.reject(new Error('down')));
    const { store: listening, purgeTranscripts } = transcripts();
    const module = new AssistantModule(
      store,
      listening,
      signing().service,
      heldLock(),
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(DAY_MS);
    await module.onModuleDestroy();

    expect(purgeTranscripts).toHaveBeenCalledTimes(2);
  });

  it('AS-057 AS-058 a failed transcript purge does not stop the API and logs no text', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store } = storeWith(() => Promise.resolve(0));
    const { store: listening } = transcripts(() =>
      Promise.reject(new Error('DELETE … me duele la garganta')),
    );
    const module = new AssistantModule(
      store,
      listening,
      signing().service,
      heldLock(),
    );

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await module.onModuleDestroy();

    expect(JSON.stringify(warn.mock.calls)).not.toContain('garganta');
  });
});

describe('the sweep of the abandoned listenings (AS-651)', () => {
  const sweeper = () => ({ stopAbandoned: vi.fn(() => Promise.resolve(0)) });

  const build = (
    lock: ReturnType<typeof heldLock>,
    consultation: unknown,
    preparation: unknown,
  ) =>
    // prettier-ignore
    new AssistantModule(
      storeWith(() => Promise.resolve(0)).store,
      transcripts().store,
      signing().service,
      lock,
      null,
      undefined,
      null,
      null,
      consultation as ListeningService,
      preparation as ListeningService,
    );

  it('AS-651 both scopes are swept at start and every minute, until it is destroyed', async () => {
    vi.useFakeTimers();
    const consultation = sweeper();
    const preparation = sweeper();
    const module = build(heldLock(), consultation, preparation);

    module.onModuleInit();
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

    module.onModuleInit();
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

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.waitFor(() =>
      expect(preparation.stopAbandoned).toHaveBeenCalled(),
    );
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await module.onModuleDestroy();
  });
});

describe('what the module lends to the rest (AS-140)', () => {
  it('AS-140 is global for the signing port only: the model client and the pseudonymizer stay inside', () => {
    expect(Reflect.getMetadata('exports', AssistantModule)).toEqual([
      ASSISTANT_AT_SIGNING,
    ]);
  });
});

describe('the review of signed notes (AS-144)', () => {
  it('AS-144 reviews what signatures left unreviewed at boot and once a day, even when a purge fails', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { store } = storeWith(() => Promise.reject(new Error('down')));
    const { service, sweepSigned } = signing();
    const module = new AssistantModule(
      store,
      transcripts().store,
      service,
      heldLock(),
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(DAY_MS);
    await module.onModuleDestroy();

    expect(sweepSigned).toHaveBeenCalledTimes(2);
  });

  it('AS-144 AS-146 a failed review does not stop the API and logs no text', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store } = storeWith(() => Promise.resolve(0));
    const { service } = signing(() =>
      Promise.reject(new Error('INSERT … Odinofagia de tres días')),
    );
    const module = new AssistantModule(
      store,
      transcripts().store,
      service,
      heldLock(),
    );

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await module.onModuleDestroy();

    expect(JSON.stringify(warn.mock.calls)).not.toContain('Odinofagia');
  });
});

function config(values: Partial<Env>): ConfigService<Env, true> {
  const env: Partial<Env> = {
    ASSISTANT_ALLOW_REMOTE: false,
    ASSISTANT_FAKE_PROVIDER: false,
    ASSISTANT_PROVIDER_TIMEOUT_MS: 60_000,
    ASSISTANT_EXCHANGE_LOG: false,
    ...values,
  };
  return { get: (key: keyof Env) => env[key] } as unknown as ConfigService<Env, true>; // prettier-ignore
}

describe('the demonstration mode wiring (AS-025, AS-029)', () => {
  const request = {
    tier: 'quality' as const,
    purpose: PROBLEMS_PURPOSE,
    promptVersion: 'v1',
    system: instruction`demo`,
    prompt: 'Refiere odinofagia de tres días' as PseudonymizedText,
    answer: problemsAnswer,
  };

  it('AS-025 without the demonstration mode there is no pseudonymizer until A5', () => {
    expect(buildPseudonymizer(config({}))).toBeInstanceOf(MissingPseudonymizer);
    expect(buildPseudonymizer(config({ ASSISTANT_FAKE_PROVIDER: true }))).toBeInstanceOf(DemoPseudonymizer); // prettier-ignore
  });

  it('AS-029 the demonstration answers from the script and ai_run names the provider fake, at no cost', async () => {
    const runs: AiRunRecord[] = [];
    const store: AiRunStore = {
      record: (run) => {
        runs.push(run);
        return Promise.resolve('run-1');
      },
      spentSince: () => Promise.resolve(0),
      purgeExchanges: () => Promise.resolve(0),
    };

    const answer = await buildLlmClient(config({ ASSISTANT_FAKE_PROVIDER: true }), store).generate(request); // prettier-ignore

    expect(answer.value.problems[0]?.problem).toBe('FARINGITIS AGUDA');
    expect(answer.runId).toBe('run-1');
    expect(runs).toMatchObject([{ provider: 'fake', model: 'guion-de-demostracion', costUsd: 0 }]); // prettier-ignore
  });

  it('AS-006 AS-029 control: without the mode and without remote, there is no provider at all', async () => {
    const store: AiRunStore = {
      record: () => Promise.resolve('x'),
      spentSince: () => Promise.resolve(0),
      purgeExchanges: () => Promise.resolve(0),
    };

    await expect(
      buildLlmClient(config({}), store).generate(request),
    ).rejects.toBeInstanceOf(AssistantNotConfiguredError);
  });
});

describe('AS-439 the consultation vitals client, as the module builds it', () => {
  afterEach(() => vi.unstubAllGlobals());

  const factoryOf = (token: unknown) => {
    const providers = Reflect.getMetadata('providers', AssistantModule) as {
      provide?: unknown;
      useFactory?: (config: ConfigService<Env, true>, store: AiRunStore) => LlmClient; // prettier-ignore
    }[];
    const found = providers.find((provider) => provider.provide === token);
    if (!found?.useFactory) throw new Error('no factory');
    return found.useFactory;
  };

  const attempted = async (token: unknown) => {
    // Every provider down: each attempt is recorded with its provider.
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 503 })))); // prettier-ignore
    const providers: string[] = [];
    const store: AiRunStore = {
      record: (run) => {
        providers.push(run.provider);
        return Promise.resolve('run');
      },
      spentSince: () => Promise.resolve(0),
      purgeExchanges: () => Promise.resolve(0),
    };
    const client = factoryOf(token)(
      config({
        ASSISTANT_ALLOW_REMOTE: true,
        ASSISTANT_MONTHLY_SPEND_CEILING_USD: 100,
        ASSISTANT_GEMINI_API_KEY: 'g',
        ASSISTANT_ANTHROPIC_API_KEY: 'a',
        ASSISTANT_OPENAI_API_KEY: 'o',
      }),
      store,
    );
    await client
      .generate({
        tier: 'fast',
        purpose: PROBLEMS_PURPOSE,
        promptVersion: 'v1',
        system: instruction`s`,
        prompt: 'p' as PseudonymizedText,
        answer: problemsAnswer,
      })
      .catch(() => undefined);
    return [...new Set(providers)];
  };

  it('AS-439 AS-010 with every provider down, the consultation vitals client tries only Gemini while the assistant walks the chain in order', async () => {
    expect(await attempted(CONSULTATION_VITALS_LLM)).toEqual(['gemini']);
    // Control: the assistant's own client falls back through the chain (AS-010, D-359).
    expect(await attempted(LLM_CLIENT)).toEqual(['openai', 'gemini', 'anthropic']); // prettier-ignore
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
    const { store: runs } = storeWith(() => Promise.resolve(0));
    const { service, prepare, sweep } = audio();
    const module = new AssistantModule(runs, transcripts().store, signing().service, heldLock(), service); // prettier-ignore

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(3 * HOUR_MS);
    await module.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(3 * HOUR_MS);

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(sweep).toHaveBeenCalledTimes(4);
  });

  it('AS-578: a failed sweep does not stop the API, and the next hour tries again', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { store: runs } = storeWith(() => Promise.resolve(0));
    const { service, sweep } = audio();
    sweep.mockImplementation(() => Promise.reject(new Error('down')));
    const module = new AssistantModule(runs, transcripts().store, signing().service, heldLock(), service); // prettier-ignore

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.advanceTimersByTimeAsync(HOUR_MS);
    await module.onModuleDestroy();

    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it('AS-053: with the switch off and audio left in the index, it says so at start', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store: runs } = storeWith(() => Promise.resolve(0));
    const left = { count: vi.fn(() => Promise.resolve(2)) } as unknown as ListeningAudioStore; // prettier-ignore
    const module = new AssistantModule(runs, transcripts().store, signing().service, heldLock(), null, left); // prettier-ignore

    module.onModuleInit();
    await vi.waitFor(() =>
      expect(JSON.stringify(warn.mock.calls)).toContain('listening-audio-left'),
    );
    await module.onModuleDestroy();
  });

  it('AS-053: with the switch off and nothing left, it says nothing (control)', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store: runs } = storeWith(() => Promise.resolve(0));
    const count = vi.fn(() => Promise.resolve(0));
    const empty = { count } as unknown as ListeningAudioStore;
    const module = new AssistantModule(runs, transcripts().store, signing().service, heldLock(), null, empty); // prettier-ignore

    module.onModuleInit();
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
    const { store: runs } = storeWith(() => Promise.resolve(0));
    const { service, retryOwed, shutdown } = finalPass();
    const module = new AssistantModule(runs, transcripts().store, signing().service, heldLock(), null, undefined, service); // prettier-ignore

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    await module.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);

    expect(retryOwed).toHaveBeenCalledTimes(3);
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it('AS-585: a failed retry does not stop the API, and the next one asks again', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { store: runs } = storeWith(() => Promise.resolve(0));
    const { service, retryOwed } = finalPass();
    retryOwed.mockImplementation(() => Promise.reject(new Error('down')));
    const module = new AssistantModule(runs, transcripts().store, signing().service, heldLock(), null, undefined, service); // prettier-ignore

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    await module.onModuleDestroy();

    expect(retryOwed).toHaveBeenCalledTimes(2);
  });
});
