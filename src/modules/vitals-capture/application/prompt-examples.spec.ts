import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import {
  exampleOf,
  unshown,
} from '../../../shared/language-model/prompt-examples.fixtures';
import {
  CONSULTATION_VITALS_INSTRUCTIONS,
  consultationVitalsAnswer,
} from './consultation-vitals.prompts';
import {
  DICTATION_INSTRUCTIONS,
  PREPARATION_INSTRUCTIONS,
  preparationAnswer,
} from './preparation-reading.prompts';

/** Each instruction of the vital signs that asks for a shaped answer, and that shape. */
const READINGS: Record<string, [string, z.ZodType]> = {
  preparation: [PREPARATION_INSTRUCTIONS, preparationAnswer],
  dictation: [DICTATION_INSTRUCTIONS, preparationAnswer],
  vitals: [CONSULTATION_VITALS_INSTRUCTIONS, consultationVitalsAnswer],
};

describe('AS-563 the example of each instruction of the vital signs is an answer of its shape', () => {
  it.each(Object.entries(READINGS))(
    'AS-563 the %s example is valid and shows every key and every object',
    (_reading, [instructions, answer]) => {
      const example = exampleOf(instructions);

      expect(answer.safeParse(example).error).toBeUndefined();
      expect(unshown(answer, example)).toEqual([]);
    },
  );

  it('AS-563 control: an object shown only as null is caught', () => {
    const example = { lines: [], values: [], heightPosition: null };

    expect(preparationAnswer.safeParse(example).success).toBe(true);
    expect(unshown(preparationAnswer, example)).toEqual(['$.heightPosition']);
  });
});
