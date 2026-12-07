import { type DynamicModule, Module, type Type } from '@nestjs/common';

import {
  DEMO_LLM_ANSWERS,
  DEMO_LLM_SCRIPT,
  type DemoAnswers,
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
@Module({})
export class AssistantDemoScriptModule {
  /**
   * `answers`: what readings outside the assistant answer in the
   * demonstration, by their `purpose` (`DEMO_LLM_ANSWERS`) — the vital signs
   * of `vitals-capture` (audit A11, fourth cut).
   */
  static withOwners(owners: { answers: Type | DynamicModule }): DynamicModule {
    return {
      module: AssistantDemoScriptModule,
      imports: [owners.answers],
      providers: [
        {
          provide: DEMO_LLM_SCRIPT,
          inject: [DEMO_LLM_ANSWERS],
          useFactory:
            (answers: DemoAnswers): DemoLlmScript =>
            () =>
              new DemoLlmProvider(answers),
        },
      ],
      exports: [DEMO_LLM_SCRIPT],
    };
  }
}
