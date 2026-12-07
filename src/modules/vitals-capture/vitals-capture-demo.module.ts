import { Module } from '@nestjs/common';

import { DEMO_LLM_ANSWERS } from '../../shared/language-model/demo-script.port';

import { VITALS_DEMO_ANSWERS } from './infrastructure/demo/vitals-demo-answers';

/**
 * AS-029, AS-254, AS-432. The vital signs' answers of the demonstration, for
 * the assistant's script (`AssistantDemoScriptModule.withOwners({ answers })`).
 * Only providers and exports: the script lives in the gateway's chain, which
 * this module's readings depend on, so it cannot import them whole.
 */
@Module({
  providers: [{ provide: DEMO_LLM_ANSWERS, useValue: VITALS_DEMO_ANSWERS }],
  exports: [DEMO_LLM_ANSWERS],
})
export class VitalsCaptureDemoModule {}
