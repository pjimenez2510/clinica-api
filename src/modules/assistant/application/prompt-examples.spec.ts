import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CHART_INSTRUCTIONS, chartAnswer } from './chart-background.prompts';
import { DRAFT_INSTRUCTIONS, draftAnswerFor } from './note-draft.prompts';
import {
  QUESTIONS_INSTRUCTIONS,
  questionsAnswer,
} from './note-questions.prompts';
import { EXAMS_INSTRUCTIONS, examsAnswer } from './order-reading.prompts';
import {
  PATIENT_INSTRUCTIONS_INSTRUCTIONS,
  patientInstructionsAnswer,
} from './patient-instructions.prompts';
import {
  LINES_INSTRUCTIONS,
  MAPPING_INSTRUCTIONS,
  linesAnswer,
  mappingAnswer,
  writtenLines,
} from './prescription-reading.prompts';
import {
  CODES_INSTRUCTIONS,
  PROBLEMS_INSTRUCTIONS,
  codesAnswer,
  problemsAnswer,
} from './problem-coding.prompts';
import {
  exampleOf,
  unshown,
} from '../../../shared/language-model/prompt-examples.fixtures';

/** Each instruction that asks for a shaped answer, and that shape. */
const READINGS: Record<string, [string, z.ZodType]> = {
  draft: [DRAFT_INSTRUCTIONS, draftAnswerFor(['clave'])],
  questions: [QUESTIONS_INSTRUCTIONS, questionsAnswer],
  problems: [PROBLEMS_INSTRUCTIONS, problemsAnswer],
  codes: [CODES_INSTRUCTIONS, codesAnswer],
  prescription: [LINES_INSTRUCTIONS, linesAnswer],
  mapping: [MAPPING_INSTRUCTIONS, mappingAnswer],
  exams: [EXAMS_INSTRUCTIONS, examsAnswer],
  chart: [CHART_INSTRUCTIONS, chartAnswer],
  sheet: [PATIENT_INSTRUCTIONS_INSTRUCTIONS, patientInstructionsAnswer],
};

describe('AS-563 the example of each instruction is an answer of its shape', () => {
  it.each(Object.entries(READINGS))(
    'AS-563 the %s example is valid and shows every key and every object',
    (_reading, [instructions, answer]) => {
      const example = exampleOf(instructions);

      expect(answer.safeParse(example).error).toBeUndefined();
      expect(unshown(answer, example)).toEqual([]);
    },
  );

  it('AS-563 every key of the receta line has its rule', () => {
    const keys = Object.keys(linesAnswer.shape.lines.element.shape);

    for (const key of keys) {
      expect(LINES_INSTRUCTIONS.split(`Responde solo con JSON:`)[0]).toContain(`"${key}"`); // prettier-ignore
    }
  });
});

describe('AS-564 the choice of the presentation reads the form by its name', () => {
  it('AS-564 a line goes with the name of the receta list, never its code', () => {
    const written = writtenLines([
      { drug: 'amoxicilina', strength: '500 mg', form: 'CAPSULE' },
      { drug: 'paracetamol', strength: null, form: null },
    ]);

    expect(written).toContain('Forma: «Cápsula»');
    expect(written).not.toContain('CAPSULE');
    expect(written).toContain('Forma: «no se escribió»');
    expect(MAPPING_INSTRUCTIONS).toMatch(/forma.*de la lista de formas de la receta/); // prettier-ignore
    expect(MAPPING_INSTRUCTIONS).not.toMatch(/forma escrita|forma y la concentración escritas/); // prettier-ignore
  });
});
