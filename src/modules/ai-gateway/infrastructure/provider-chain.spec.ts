import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  instruction,
  type PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import { RoutingLlmClient } from '../application/routing-llm.client';
import { AssistantNotConfiguredError } from '../../../shared/domain/errors/language-model.errors';

import { LLM_PRICES } from './llm-pricing';
import { CONSULTATION_VITALS_PROVIDERS } from './model-routing';
import { buildProviderChain } from './provider-chain';

const keys = { gemini: 'g', anthropic: 'a', openai: 'o' };

describe('buildProviderChain', () => {
  it('AS-439 builds only the measured provider for the consultation vitals: no fallback to one that was not measured', () => {
    const only = buildProviderChain({ allowRemote: true, keys }, vi.fn(), CONSULTATION_VITALS_PROVIDERS); // prettier-ignore
    expect(only.map((provider) => provider.name)).toEqual(['gemini']);
    // Without its key, nothing at all: no other provider stands in.
    expect(buildProviderChain({ allowRemote: true, keys: { anthropic: 'a', openai: 'o' } }, vi.fn() as unknown as typeof fetch, CONSULTATION_VITALS_PROVIDERS)).toEqual([]); // prettier-ignore
    // Control: the whole chain for everything else.
    expect(buildProviderChain({ allowRemote: true, keys }).map((provider) => provider.name)).toEqual(['openai', 'gemini', 'anthropic']); // prettier-ignore
  });

  it('AS-006 SC-089 builds nothing without the remote switch, and no request leaves', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    const chain = buildProviderChain({ allowRemote: false, keys }, fetcher);
    const client = new RoutingLlmClient({
      providers: chain,
      store: {
        record: vi.fn(),
        spentSince: vi.fn(),
        purgeExchanges: vi.fn(),
      },
      prices: LLM_PRICES,
      ceilingUsd: 50,
      timeoutMs: 1_000,
      exchangeLog: false,
      clock: () => new Date(),
      newRequestId: () => 'r',
    });

    await expect(
      client.generate({
        tier: 'fast',
        purpose: 'test',
        promptVersion: 'v1',
        system: instruction`s`,
        prompt: 'Persona_1' as PseudonymizedText,
        answer: z.object({}),
      }),
    ).rejects.toBeInstanceOf(AssistantNotConfiguredError);
    expect(chain).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('AS-006 AS-010 keeps the order of D-359 (OpenAI, then Gemini, then Anthropic) and leaves out a provider without its key', () => {
    expect(buildProviderChain({ allowRemote: true, keys }).map((p) => p.name)).toEqual(['openai', 'gemini', 'anthropic']); // prettier-ignore
    expect(buildProviderChain({ allowRemote: true, keys: { openai: 'o', anthropic: 'a' } }).map((p) => p.name)).toEqual(['openai', 'anthropic']); // prettier-ignore
    // Without the principal's key, the chain starts at the first fallback.
    expect(buildProviderChain({ allowRemote: true, keys: { gemini: 'g', anthropic: 'a' } }).map((p) => p.name)).toEqual(['gemini', 'anthropic']); // prettier-ignore
  });
});
