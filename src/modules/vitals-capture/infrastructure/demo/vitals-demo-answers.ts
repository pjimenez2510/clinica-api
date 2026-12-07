import type { DemoAnswers } from '../../../../shared/language-model/demo-script.port';
import { PREPARATION_PURPOSE } from '../../../../shared/language-model/preparation-purpose';

import { CONSULTATION_VITALS_PURPOSE } from '../../application/consultation-vitals.prompts';
import { consultationVitalsOf } from './demo-consultation-vitals';
import { preparationOf } from './demo-preparation';

/**
 * AS-254, AS-432. The demonstration's answers of the vital signs' readings,
 * lent to the assistant's script (`DEMO_LLM_ANSWERS`): the preparation read
 * whole and the consultation read for Signos, without a network.
 */
export const VITALS_DEMO_ANSWERS: DemoAnswers = {
  [PREPARATION_PURPOSE]: preparationOf,
  [CONSULTATION_VITALS_PURPOSE]: consultationVitalsOf,
};
