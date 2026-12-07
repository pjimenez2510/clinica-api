import type { LlmProvider } from './llm-client.port';

/**
 * AS-029. The provider of the demonstration mode: a script that answers each
 * reading by its `purpose`, priced at zero. `ai-gateway` puts it in the chain
 * only with `ASSISTANT_FAKE_PROVIDER`; the readings that own those purposes
 * write the script, so whoever composes the application hands it in
 * (`AiGatewayModule.withOwners({ demoScript })`).
 *
 * A factory, not an instance: it is made only in the demonstration mode, once
 * per client, as it was before the gateway was its own module.
 */
export type DemoLlmScript = () => LlmProvider;
export const DEMO_LLM_SCRIPT = Symbol('DEMO_LLM_SCRIPT');

/**
 * AS-029 (audit A11, fourth cut). What a reading outside the assistant lends
 * the script: its answer of the demonstration, by its own `purpose`, so the
 * script answers it without importing the module that reads. `vitals-capture`
 * lends the preparation's and the consultation's vital signs (AS-254,
 * AS-432); whoever composes the application hands it to the script.
 */
export type DemoAnswer = (prompt: string) => unknown;
export type DemoAnswers = Readonly<Record<string, DemoAnswer>>;
export const DEMO_LLM_ANSWERS = Symbol('DEMO_LLM_ANSWERS');
