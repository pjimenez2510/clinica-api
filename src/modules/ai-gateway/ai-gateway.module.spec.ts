import 'reflect-metadata';

import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { Env } from '../../shared/config/env.schema';
import { AssistantNotConfiguredError } from '../../shared/domain/errors/language-model.errors';
import {
  DEMO_LLM_SCRIPT,
  type DemoLlmScript,
} from '../../shared/language-model/demo-script.port';
import { DemoPseudonymizer } from '../../shared/language-model/demo.pseudonymizer';
import { TRANSCRIPT_EXCHANGE_ERASURE } from '../../shared/language-model/exchange-erasure.port';
import { AI_EXCHANGE_PURGE } from '../../shared/language-model/exchange-purge.port';
import {
  CONSULTATION_VITALS_LLM,
  instruction,
  LLM_CLIENT,
  LLM_HEADROOM,
  type LlmClient,
  type PseudonymizedText,
} from '../../shared/language-model/llm-client.port';
import { DEMO_MODEL } from '../../shared/language-model/llm-outcome';
import {
  MissingPseudonymizer,
  PSEUDONYMIZER,
} from '../../shared/language-model/pseudonymizer.port';
import { ASSISTANT_SERVICE_PROBE } from '../../shared/language-model/service-probe.port';

import {
  AiGatewayModule,
  buildLlmClient,
  buildPseudonymizer,
} from './ai-gateway.module';
import {
  AI_RUN_STORE,
  type AiRunRecord,
  type AiRunStore,
} from './application/ai-run.store';
import { FakeLlmProvider } from './infrastructure/fake-llm.provider';

afterEach(() => {
  vi.restoreAllMocks();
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

const summary = z.object({ summary: z.string() });

const request = {
  tier: 'quality' as const,
  purpose: 'test',
  promptVersion: 'v1',
  system: instruction`demo`,
  prompt: 'Refiere odinofagia de tres días' as PseudonymizedText,
  answer: summary,
};

/** A demonstration script that answers once, as the assistant's does. */
function script(): { demo: DemoLlmScript; made: () => number } {
  let made = 0;
  return {
    demo: () => {
      made += 1;
      return new FakeLlmProvider(
        [{ kind: 'answer', text: JSON.stringify({ summary: 'faringitis' }) }],
        'fake',
        { fast: DEMO_MODEL, quality: DEMO_MODEL },
      );
    },
    made: () => made,
  };
}

describe('what the gateway lends to the rest (audit A11, M7)', () => {
  it("AS-006 AS-025 AS-520 exports the model client, its headroom, the pseudonymizer, the probe, the exchange purge and the transcripts' erasure, and is not global", () => {
    expect(Reflect.getMetadata('exports', AiGatewayModule)).toEqual([
      LLM_CLIENT,
      CONSULTATION_VITALS_LLM,
      LLM_HEADROOM,
      AI_EXCHANGE_PURGE,
      TRANSCRIPT_EXCHANGE_ERASURE,
      PSEUDONYMIZER,
      ASSISTANT_SERVICE_PROBE,
    ]);
    expect(Reflect.getMetadata('__module:global__', AiGatewayModule)).toBeUndefined(); // prettier-ignore
  });

  it('AS-029 receives the demonstration script from whoever composes it', () => {
    class Script {}
    expect(AiGatewayModule.withOwners({ demoScript: Script })).toEqual({
      module: AiGatewayModule,
      imports: [Script],
    });
  });
});

describe('the demonstration mode wiring (AS-025, AS-029)', () => {
  it('AS-025 without the demonstration mode there is no pseudonymizer until A5', () => {
    expect(buildPseudonymizer(config({}))).toBeInstanceOf(MissingPseudonymizer);
    expect(buildPseudonymizer(config({ ASSISTANT_FAKE_PROVIDER: true }))).toBeInstanceOf(DemoPseudonymizer); // prettier-ignore
  });

  it('AS-029 the demonstration asks only the script, and ai_run names the provider fake, at no cost', async () => {
    const runs: AiRunRecord[] = [];
    const store: AiRunStore = {
      record: (run) => {
        runs.push(run);
        return Promise.resolve('run-1');
      },
      spentSince: () => Promise.resolve(0),
      purgeExchanges: () => Promise.resolve(0),
    };
    const demo = script();

    const answer = await buildLlmClient(config({ ASSISTANT_FAKE_PROVIDER: true }), store, demo.demo).generate(request); // prettier-ignore

    expect(answer.value.summary).toBe('faringitis');
    expect(answer.runId).toBe('run-1');
    expect(demo.made()).toBe(1);
    expect(runs).toMatchObject([{ provider: 'fake', model: 'guion-de-demostracion', costUsd: 0 }]); // prettier-ignore
  });

  it('AS-006 AS-029 control: without the mode and without remote, there is no provider at all, and the script is never made', async () => {
    const store: AiRunStore = {
      record: () => Promise.resolve('x'),
      spentSince: () => Promise.resolve(0),
      purgeExchanges: () => Promise.resolve(0),
    };
    const demo = script();

    await expect(
      buildLlmClient(config({}), store, demo.demo).generate(request),
    ).rejects.toBeInstanceOf(AssistantNotConfiguredError);
    expect(demo.made()).toBe(0);
  });
});

describe('the demonstration script, through Nest (AS-029)', () => {
  it('AS-029 the client the module lends asks the script its owner gives, once, and records it at no cost', async () => {
    const demo = script();
    @Module({
      providers: [{ provide: DEMO_LLM_SCRIPT, useValue: demo.demo }],
      exports: [DEMO_LLM_SCRIPT],
    })
    class OwnerScript {}
    const runs: AiRunRecord[] = [];
    const store: AiRunStore = {
      record: (run) => {
        runs.push(run);
        return Promise.resolve('run-1');
      },
      spentSince: () => Promise.resolve(0),
      purgeExchanges: () => Promise.resolve(0),
    };
    const env = { ASSISTANT_FAKE_PROVIDER: true, ASSISTANT_ALLOW_REMOTE: false, ASSISTANT_PROVIDER_TIMEOUT_MS: 60_000, ASSISTANT_EXCHANGE_LOG: false }; // prettier-ignore
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => env] }), // prettier-ignore
        AiGatewayModule.withOwners({ demoScript: OwnerScript }),
      ],
    })
      .overrideProvider(AI_RUN_STORE)
      .useValue(store)
      .compile();

    const answer = await moduleRef.get<LlmClient>(LLM_CLIENT).generate(request);

    expect(answer.value.summary).toBe('faringitis');
    expect(demo.made()).toBe(2); // LLM_CLIENT and CONSULTATION_VITALS_LLM, one each
    expect(runs).toMatchObject([{ provider: 'fake', model: DEMO_MODEL, costUsd: 0 }]); // prettier-ignore
    await moduleRef.close();
  });
});

describe('AS-439 the consultation vitals client, as the module builds it', () => {
  afterEach(() => vi.unstubAllGlobals());

  const factoryOf = (token: unknown) => {
    const providers = Reflect.getMetadata('providers', AiGatewayModule) as {
      provide?: unknown;
      useFactory?: (config: ConfigService<Env, true>, store: AiRunStore, demo: DemoLlmScript) => LlmClient; // prettier-ignore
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
      script().demo,
    );
    await client.generate({ ...request, tier: 'fast' }).catch(() => undefined);
    return [...new Set(providers)];
  };

  it('AS-439 AS-010 with every provider down, the consultation vitals client tries only Gemini while the assistant walks the chain in order', async () => {
    expect(await attempted(CONSULTATION_VITALS_LLM)).toEqual(['gemini']);
    // Control: the assistant's own client falls back through the chain (AS-010, D-359).
    expect(await attempted(LLM_CLIENT)).toEqual(['openai', 'gemini', 'anthropic']); // prettier-ignore
  });
});
