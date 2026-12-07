import { z } from 'zod';

import {
  DEMO_MODEL,
  PROVIDER_NAMES,
} from '../../../shared/language-model/llm-outcome';
import type { ModelPrice } from '../domain/pricing';

import pricingTable from './llm-pricing.json';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const priceSchema = z.object({
  model: z.string().min(1),
  provider: z.enum(PROVIDER_NAMES),
  validFrom: day,
  /** Never zero: a price mistyped as 0 would make the model free for the ceiling. */
  inputPerMillion: z.number().positive(),
  outputPerMillion: z.number().positive(),
  cacheReadPerMillion: z.number().min(0),
  cacheWritePerMillion: z.number().min(0),
  currency: z.literal('USD'),
  /** The day it was read. Without it the figure cannot be cited. */
  asOf: day,
  source: z.string().min(1),
});

const tableSchema = z.object({ models: z.array(priceSchema).min(1) });

/**
 * AS-016. The versioned price table, validated when the module loads: a
 * malformed table stops the boot instead of costing every call at nothing.
 * One currency only, so the ceiling never adds dollars to something else.
 */
export function parseLlmPricing(raw: unknown): ModelPrice[] {
  return tableSchema.parse(raw).models;
}

export const LLM_PRICES: readonly ModelPrice[] = parseLlmPricing(pricingTable);

/**
 * AS-029. The fake costs nothing, and says so in a price of its own that is
 * never written in `llm-pricing.json`: that table is what the real chain is
 * billed by.
 */
export const DEMO_PRICES: readonly ModelPrice[] = [
  {
    model: DEMO_MODEL,
    provider: 'fake',
    validFrom: '2000-01-01',
    inputPerMillion: 0,
    outputPerMillion: 0,
    cacheReadPerMillion: 0,
    cacheWritePerMillion: 0,
    currency: 'USD',
    asOf: '2026-10-11',
    source: 'AS-029: modo de demostración, sin proveedor',
  },
];
