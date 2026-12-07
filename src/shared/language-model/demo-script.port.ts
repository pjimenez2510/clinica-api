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
