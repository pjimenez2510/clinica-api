import { describe, expect, it } from 'vitest';

import { PLACEHOLDER_RULE } from '../../../shared/language-model/placeholder-rule.prompts';
import { CONSULTATION_VITALS_INSTRUCTIONS } from './consultation-vitals.prompts';
import {
  DICTATION_INSTRUCTIONS,
  PREPARATION_INSTRUCTIONS,
} from './preparation-reading.prompts';

const READINGS = {
  preparation: PREPARATION_INSTRUCTIONS,
  dictation: DICTATION_INSTRUCTIONS,
  vitals: CONSULTATION_VITALS_INSTRUCTIONS,
};

describe('AS-559 the placeholder rule in every reading of the vital signs', () => {
  it.each(Object.entries(READINGS))(
    'AS-559 the %s reading carries the one rule, once, just before its data rule',
    (_reading, instructions) => {
      expect(instructions.split(PLACEHOLDER_RULE)).toHaveLength(2);
      expect(instructions).toContain(`\n${PLACEHOLDER_RULE}\n- Todo lo que hay entre`); // prettier-ignore
      expect(instructions).not.toContain('[PERSONA_');
    },
  );
});
