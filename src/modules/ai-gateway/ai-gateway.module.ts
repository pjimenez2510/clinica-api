import { randomUUID } from 'node:crypto';

import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../../shared/config/env.schema';
import {
  DEMO_LLM_SCRIPT,
  type DemoLlmScript,
} from '../../shared/language-model/demo-script.port';
import { DemoPseudonymizer } from '../../shared/language-model/demo.pseudonymizer';
import { TRANSCRIPT_EXCHANGE_ERASURE } from '../../shared/language-model/exchange-erasure.port';
import { AI_EXCHANGE_PURGE } from '../../shared/language-model/exchange-purge.port';
import {
  CONSULTATION_VITALS_LLM,
  LLM_CLIENT,
  LLM_HEADROOM,
  type LlmClient,
} from '../../shared/language-model/llm-client.port';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../shared/language-model/pseudonymizer.port';
import { ASSISTANT_SERVICE_PROBE } from '../../shared/language-model/service-probe.port';

import { AI_RUN_STORE, type AiRunStore } from './application/ai-run.store';
import { RoutingLlmClient } from './application/routing-llm.client';
import { pseudonymizerFor } from './infrastructure/clinica-ai.pseudonymizer';
import { ClinicaAiStatusProbe } from './infrastructure/clinica-ai.status-probe';
import { DEMO_PRICES, LLM_PRICES } from './infrastructure/llm-pricing';
import { CONSULTATION_VITALS_PROVIDERS } from './infrastructure/model-routing';
import { PrismaAiRunStore } from './infrastructure/prisma-ai-run.store';
import { PrismaTranscriptExchangeErasure } from './infrastructure/prisma-transcript-exchange-erasure';
import { buildProviderChain } from './infrastructure/provider-chain';

type Config = ConfigService<Env, true>;

/**
 * The one door to a language model (PLAN-ASISTENTE-IA.md; audit A11, the
 * `ai-gateway` cut of `assistant`): configuration decides which providers
 * exist (AS-006), the routing walks them (D-239 §5) under the month's ceiling
 * (AS-017), and `ai_run` keeps every attempt (AS-013) with its text in
 * `ai_exchange` only while the log is on (AS-014, AS-015). Nothing leaves
 * without the pseudonymizer (AS-025, AS-029, AS-031).
 *
 * Not `@Global` (M7): who reads with a model imports it, by the module
 * `app.module.ts` composes, and asks the tokens it exports.
 */
@Module({
  providers: [
    { provide: AI_RUN_STORE, useClass: PrismaAiRunStore },
    {
      provide: LLM_CLIENT,
      inject: [ConfigService, AI_RUN_STORE, DEMO_LLM_SCRIPT],
      useFactory: (config: Config, store: AiRunStore, demo: DemoLlmScript) =>
        buildLlmClient(config, store, demo),
    },
    // AS-439. The consultation read for Signos: only the measured provider.
    {
      provide: CONSULTATION_VITALS_LLM,
      inject: [ConfigService, AI_RUN_STORE, DEMO_LLM_SCRIPT],
      useFactory: (config: Config, store: AiRunStore, demo: DemoLlmScript) =>
        buildLlmClient(config, store, demo, CONSULTATION_VITALS_PROVIDERS),
    },
    { provide: LLM_HEADROOM, useExisting: LLM_CLIENT },
    // AS-015. The text past its days, asked by the assistant's daily purge.
    { provide: AI_EXCHANGE_PURGE, useExisting: AI_RUN_STORE },
    // AS-520 (audit A11, third cut). The erasure of `listening` deletes the
    // exchanges here, in its own transaction.
    {
      provide: TRANSCRIPT_EXCHANGE_ERASURE,
      useClass: PrismaTranscriptExchangeErasure,
    },
    // AS-025, AS-029, AS-031. clinica-ai with its shared secret; without it,
    // MissingPseudonymizer: fails closed. The demonstration mode has its fake.
    {
      provide: PSEUDONYMIZER,
      inject: [ConfigService],
      useFactory: buildPseudonymizer,
    },
    // AS-548. The band of the attention: clinica-ai's status.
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
  ],
  exports: [
    LLM_CLIENT,
    CONSULTATION_VITALS_LLM,
    LLM_HEADROOM,
    AI_EXCHANGE_PURGE,
    TRANSCRIPT_EXCHANGE_ERASURE,
    PSEUDONYMIZER,
    ASSISTANT_SERVICE_PROBE,
  ],
})
export class AiGatewayModule {
  /**
   * Audit A1/A2 (ADR-011), as `AssistantModule.withOwners`:
   * - `demoScript`: the demonstration provider (AS-029), `DEMO_LLM_SCRIPT`,
   *   written by the readings that own each purpose.
   */
  static withOwners(owners: {
    demoScript: Type | DynamicModule;
  }): DynamicModule {
    return { module: AiGatewayModule, imports: [owners.demoScript] };
  }
}

/**
 * AS-006, AS-029. The one door to a model. In the demonstration mode the only
 * provider is the script, priced at zero; `validateEnv` has already refused
 * that mode with any road to a real provider.
 */
export function buildLlmClient(
  config: Config,
  store: AiRunStore,
  demoScript: DemoLlmScript,
  only?: typeof CONSULTATION_VITALS_PROVIDERS,
): LlmClient {
  const demo = config.get('ASSISTANT_FAKE_PROVIDER', { infer: true });
  const ceiling = config.get('ASSISTANT_MONTHLY_SPEND_CEILING_USD', { infer: true }); // prettier-ignore
  return new RoutingLlmClient({
    providers: demo
      ? [demoScript()]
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
