import { Module } from '@nestjs/common';

import {
  DEMO_LLM_SCRIPT,
  type DemoLlmScript,
} from '../../shared/language-model/demo-script.port';

import { DemoLlmProvider } from './infrastructure/demo/demo-llm.provider';

/**
 * AS-029. The demonstration script, for `ai-gateway`: it answers each reading
 * of the assistant by its `purpose`, so it is written beside those readings
 * and handed to the gateway by whoever composes the application
 * (`AiGatewayModule.withOwners({ demoScript })`). A factory: the gateway makes
 * it only in the demonstration mode. Only providers and exports, no
 * controllers, as `EncounterContextModule`.
 */
@Module({
  providers: [
    {
      provide: DEMO_LLM_SCRIPT,
      useValue: (() => new DemoLlmProvider()) satisfies DemoLlmScript,
    },
  ],
  exports: [DEMO_LLM_SCRIPT],
})
export class AssistantDemoScriptModule {}
