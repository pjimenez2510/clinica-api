import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { z } from 'zod';

import type { AiRunStore } from '../src/modules/assistant/application/ai-run.store.ts';
import type {
  LlmAnswer,
  LlmClient,
  LlmProvider,
  LlmRequest,
} from '../src/modules/assistant/application/llm-client.port.ts';
import { RoutingLlmClient } from '../src/modules/assistant/application/routing-llm.client.ts';
import type { ModelPrice } from '../src/modules/assistant/domain/pricing.ts';
import { LLM_PRICES } from '../src/modules/assistant/infrastructure/llm-pricing.ts';
import { PROVIDER_CHAIN } from '../src/modules/assistant/infrastructure/model-routing.ts';
import { buildProviderChain } from '../src/modules/assistant/infrastructure/provider-chain.ts';
import { AnthropicProvider } from '../src/modules/assistant/infrastructure/anthropic.provider.ts';

/** EV-4. D-241 §1: the author's ceiling, 100 USD a month per clinic. */
export const EVAL_CEILING_CAP_USD = 100;

/**
 * EV-4. The ceiling of a run: the installation's, never above the author's
 * 100 USD. Without a valid value there is none, and the routing then makes
 * no remote attempt at all (AS-017, closed by default).
 */
export function ceilingFrom(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.min(parsed, EVAL_CEILING_CAP_USD);
}

/**
 * Prices of the fake models, so the fake run goes through the same ceiling
 * and cost arithmetic as a real one. Not real money: the report says
 * «proveedor falso» next to every figure.
 */
export const FAKE_PRICES: readonly ModelPrice[] = [
  'fake-fast',
  'fake-quality',
  'fake-gemini',
  'fake-anthropic',
  'fake-openai',
  'fake-judge',
].map((model) => ({
  model,
  provider: 'fake' as const,
  validFrom: '2026-01-01',
  inputPerMillion: 1,
  outputPerMillion: 5,
  cacheReadPerMillion: 0,
  cacheWritePerMillion: 0,
  currency: 'USD',
  asOf: '2026-10-11',
  source: 'arnés de evaluación: precio ficticio del proveedor falso',
}));

type Env = Record<string, string | undefined>;

/**
 * EV-3. The real providers, each with its key, in the order of
 * `model-routing.ts` — through A4's own `buildProviderChain`, so the same
 * switch guards them: unless `ASSISTANT_ALLOW_REMOTE` is exactly `true`
 * nothing is built and nothing leaves (AS-006, SC-089).
 */
export function realProviders(
  env: Env,
  fetcher: typeof fetch = fetch,
): { measured: LlmProvider[]; withoutKey: string[] } {
  if (env.ASSISTANT_ALLOW_REMOTE !== 'true') {
    throw new Error(
      'ASSISTANT_ALLOW_REMOTE no es «true» en el .env de este worktree: la corrida real no llama a ningún proveedor. Use --falso, o encienda la variable y ponga las claves (sólo con casos inventados o de CodiEsp).',
    );
  }
  const keys = {
    gemini: env.ASSISTANT_GEMINI_API_KEY || undefined,
    anthropic: env.ASSISTANT_ANTHROPIC_API_KEY || undefined,
    openai: env.ASSISTANT_OPENAI_API_KEY || undefined,
  };
  const measured = buildProviderChain({ allowRemote: true, keys }, fetcher);
  return {
    measured,
    withoutKey: PROVIDER_CHAIN.filter((name) => !keys[name]),
  };
}

export interface ClientOptions {
  store: AiRunStore;
  ceilingUsd: number | undefined;
  timeoutMs: number;
  clock: () => Date;
  prices?: readonly ModelPrice[];
}

/**
 * One client per provider, with that provider alone in its chain: a 503 is
 * that provider's error and is not covered by the next one, which is what
 * D-239 §5 asks to measure. Everything else is the application's routing.
 */
export function clientFor(provider: LlmProvider, options: ClientOptions) {
  return new RoutingLlmClient({
    providers: [provider],
    store: options.store,
    prices: options.prices ?? [...LLM_PRICES, ...FAKE_PRICES],
    ceilingUsd: options.ceilingUsd,
    timeoutMs: options.timeoutMs,
    exchangeLog: false,
    clock: options.clock,
    newRequestId: randomUUID,
  });
}

/**
 * AS-482. `--cache <carpeta>`: an answer already paid for the very same
 * request (model, purpose, prompt version, instructions, text and budget)
 * is read back instead of asked again, so a fix that changes no request is
 * measured again for free. It is case text: the folder is outside the
 * repository, and a hit spends nothing and leaves nothing in the ledger.
 */
export function replaying(
  client: LlmClient,
  model: string,
  dir: string,
): LlmClient {
  mkdirSync(dir, { recursive: true });
  return {
    async generate<Shape extends z.ZodType>(
      request: LlmRequest<Shape>,
    ): Promise<LlmAnswer<z.infer<Shape>>> {
      const key = createHash('sha256')
        .update(
          JSON.stringify([
            model,
            // The tier only when it is not the measured one: the answers
            // kept so far were all `quality`.
            ...(request.tier === 'quality' ? [] : [request.tier]),
            request.purpose,
            request.promptVersion,
            request.system,
            request.prompt,
            request.maxTokens ?? null,
          ]),
        ) // prettier-ignore
        .digest('hex');
      const file = join(dir, `${key}.json`);
      if (existsSync(file)) {
        const kept = JSON.parse(readFileSync(file, 'utf8')) as { value: unknown; provider: string; model: string }; // prettier-ignore
        // An answer kept before the schema changed is asked again.
        const parsed = request.answer.safeParse(kept.value);
        if (parsed.success) return { value: parsed.data, provider: kept.provider, model: kept.model, requestId: 'cache', runId: null } as LlmAnswer<z.infer<Shape>>; // prettier-ignore
      }
      const answer = await client.generate(request);
      writeFileSync(file, JSON.stringify({ value: answer.value, provider: answer.provider, model: answer.model })); // prettier-ignore
      return answer;
    },
  };
}

/**
 * bateria-final T2. The price of a second judge's model, kept in the
 * harness: the product never calls it, so `llm-pricing.json` does not list
 * it. Anthropic's first-party price as cached on 2026-11-03 (cache read
 * 0.1x and write 1.25x the input, five-minute TTL).
 */
export const SECOND_JUDGE_PRICES: readonly ModelPrice[] = [
  {
    model: 'claude-opus-5',
    provider: 'anthropic',
    validFrom: '2026-06-24',
    inputPerMillion: 5,
    outputPerMillion: 25,
    cacheReadPerMillion: 0.5,
    cacheWritePerMillion: 6.25,
    currency: 'USD',
    asOf: '2026-11-16',
    source:
      'Anthropic first-party API pricing as cached on 2026-11-03; cache read 0.1x and cache write 1.25x input (five-minute TTL)',
  },
];

/**
 * bateria-final T2. `--juez2 anthropic:claude-opus-5`: the provider's own
 * adapter with another model, called as the first judge is (thinking off,
 * the same schema). Only Anthropic, and only a model with a price.
 */
export function secondJudgeFrom(spec: string, env: Env): LlmProvider {
  const [name, model] = spec.split(':');
  if (name !== 'anthropic' || !model) throw new Error('--juez2: anthropic:<modelo>, por ejemplo anthropic:claude-opus-5'); // prettier-ignore
  if (![...LLM_PRICES, ...SECOND_JUDGE_PRICES].some((price) => price.model === model)) throw new Error(`--juez2: «${model}» no tiene precio en el arnés`); // prettier-ignore
  if (env.ASSISTANT_ALLOW_REMOTE !== 'true') throw new Error('--juez2: ASSISTANT_ALLOW_REMOTE no es «true»'); // prettier-ignore
  const key = env.ASSISTANT_ANTHROPIC_API_KEY;
  if (!key) throw new Error('--juez2: falta ASSISTANT_ANTHROPIC_API_KEY');
  return new AnthropicProvider(AnthropicProvider.sdkFor(key).messages, { fast: model, quality: model }); // prettier-ignore
}
