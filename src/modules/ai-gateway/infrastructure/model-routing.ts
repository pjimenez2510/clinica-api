import type {
  ModelTier,
  ProviderName,
} from '../../../shared/language-model/llm-outcome';

/**
 * AS-010 (D-239 §5, amended by D-356, D-358 and D-359). THE ONE PLACE where
 * the chain and its models are declared: «si Gemini no iguala la calidad, el
 * principal se cambia en un solo sitio». The 2026-11-16 final battery (25
 * scripts, the three through the app's own path), rescored with the dose
 * compared by concentration and an unspoken section judged by the lines it
 * cites, put OpenAI first in the weighted decision matrix (4.95), then Gemini
 * (4.87), then Anthropic (4.13), with any weight on safety. The order of this
 * list is the order of the fallback, on both tiers; a provider without its key
 * is left out when the chain is built (AS-006).
 */
export const PROVIDER_CHAIN: readonly Exclude<ProviderName, 'fake'>[] = [
  'openai',
  'gemini',
  'anthropic',
];

/**
 * AS-439 (D-286 §5, §7). The consultation read for Signos only by the
 * provider measured on the reserved set: with it down, nothing is proposed —
 * no unmeasured provider stands in.
 */
export const CONSULTATION_VITALS_PROVIDERS: readonly Exclude<ProviderName, 'fake'>[] = ['gemini']; // prettier-ignore

/**
 * Gemini: the first fallback since D-359 (the principal under D-358), and
 * still the only provider of the consultation vitals read (AS-439).
 * `gemini-3.8-flash` on both tiers, what SigmAI ran (E-050) and the author
 * preferred; measured through the app
 * in the 2026-11-05 and 2026-11-09 batteries. In SigmAI 18 of 23 calls were
 * 503 for high demand, which is exactly what the fallback is for.
 */
export const GEMINI_MODELS: Readonly<Record<ModelTier, string>> = {
  fast: 'gemini-3.8-flash',
  quality: 'gemini-3.8-flash',
};

/** Gemini 3 takes a thinking level; `LOW` spent no tokens reasoning in E-050. */
export const GEMINI_THINKING_LEVEL = 'LOW';

/**
 * Anthropic: the two SigmAI measured. `claude-sonnet-5` is the only model
 * with its quality measured (1 error in 344 calls), and only with reasoning
 * OFF (AS-005, E-044: as it comes it answered 0 of 5). `claude-haiku-4-5`
 * takes no reasoning setting at all. A newer Haiku exists and is unmeasured
 * (D-241 §5).
 */
export const ANTHROPIC_MODELS: Readonly<Record<ModelTier, string>> = {
  fast: 'claude-haiku-4-5',
  quality: 'claude-sonnet-5',
};

/**
 * OpenAI: the principal since D-359 (as under D-356; the first fallback
 * under D-358). The models OpenAI recommended on 2026-10-11, with the least
 * reasoning each accepts: `none` exists only on Luna, Sol starts at `low`.
 * Measured in the 2026-11-05 and 2026-11-16 batteries: Sol on the quality
 * tier, Luna on the fast tier (the preparation read and the note questions).
 */
export const OPENAI_MODELS: Readonly<Record<ModelTier, string>> = {
  fast: 'gpt-6-luna',
  quality: 'gpt-6.1-sol',
};

export const OPENAI_REASONING_EFFORT: Readonly<Record<ModelTier, string>> = {
  fast: 'none',
  quality: 'low',
};

/**
 * AS-005. How much the Anthropic models reason, per tier. `claude-sonnet-5`
 * reasons unless told otherwise, and writing a note against a schema is
 * extraction, not a problem to solve: off is the condition in which it
 * answers at all (E-044). `claude-haiku-4-5` takes no setting.
 */
export const ANTHROPIC_THINKING_DISABLED: Readonly<Record<ModelTier, boolean>> =
  {
    fast: false,
    quality: true,
  };
