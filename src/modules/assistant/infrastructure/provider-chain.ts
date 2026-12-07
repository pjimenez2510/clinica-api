import type { LlmProvider } from '../../../shared/language-model/llm-client.port';

import { AnthropicProvider } from './anthropic.provider';
import { GeminiProvider } from './gemini.provider';
import { PROVIDER_CHAIN } from './model-routing';
import { OpenAiProvider } from './openai.provider';

export interface ChainConfig {
  allowRemote: boolean;
  keys: {
    gemini?: string;
    anthropic?: string;
    openai?: string;
  };
}

/**
 * AS-006, AS-010. The providers of the chain, in the order of
 * `PROVIDER_CHAIN`, each only with its key — and none at all unless the
 * installation allows remote calls. A provider left out is never built, so
 * there is nothing that could call it (SC-089).
 */
export function buildProviderChain(
  config: ChainConfig,
  fetcher: typeof fetch = fetch,
  // AS-439. A reading measured with some providers only is built with them.
  only: readonly (typeof PROVIDER_CHAIN)[number][] = PROVIDER_CHAIN,
): LlmProvider[] {
  if (!config.allowRemote) return [];
  return PROVIDER_CHAIN.filter((name) => only.includes(name)).flatMap(
    (name): LlmProvider[] => {
      const key = config.keys[name];
      if (!key) return [];
      switch (name) {
        case 'gemini':
          return [new GeminiProvider(key, fetcher)];
        case 'anthropic':
          return [AnthropicProvider.withKey(key)];
        case 'openai':
          return [new OpenAiProvider(key, fetcher)];
      }
    },
  );
}
