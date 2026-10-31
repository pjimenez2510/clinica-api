import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CHART_INSTRUCTIONS, chartAnswer } from './chart-background.prompts';
import {
  CONSULTATION_VITALS_INSTRUCTIONS,
  consultationVitalsAnswer,
} from './consultation-vitals.prompts';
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
  DICTATION_INSTRUCTIONS,
  PREPARATION_INSTRUCTIONS,
  preparationAnswer,
} from './preparation-reading.prompts';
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
  preparation: [PREPARATION_INSTRUCTIONS, preparationAnswer],
  dictation: [DICTATION_INSTRUCTIONS, preparationAnswer],
  vitals: [CONSULTATION_VITALS_INSTRUCTIONS, consultationVitalsAnswer],
  sheet: [PATIENT_INSTRUCTIONS_INSTRUCTIONS, patientInstructionsAnswer],
};

/** The JSON after «Responde solo con JSON:», the last thing of each instruction. */
function exampleOf(instructions: string): unknown {
  const marker = 'Responde solo con JSON:';
  expect(instructions).toContain(marker);
  return JSON.parse(instructions.slice(instructions.lastIndexOf(marker) + marker.length)); // prettier-ignore
}

const unwrapped = (schema: z.ZodType): z.ZodType =>
  schema instanceof z.ZodNullable ||
  schema instanceof z.ZodOptional ||
  schema instanceof z.ZodDefault
    ? unwrapped(schema.unwrap() as z.ZodType)
    : schema;

/**
 * Where the example leaves out a key of its shape, or shows an object only as
 * null: the model is told a form it cannot see. An empty list shows nothing,
 * and that is allowed.
 */
function unshown(schema: z.ZodType, example: unknown, path = '$'): string[] {
  const inner = unwrapped(schema);
  if (inner instanceof z.ZodObject) {
    if (example === null || typeof example !== 'object') return [path];
    const shown = example as Record<string, unknown>;
    return Object.entries(inner.shape as Record<string, z.ZodType>).flatMap(
      ([key, field]) =>
        key in shown ? unshown(field, shown[key], `${path}.${key}`) : [`${path}.${key}`], // prettier-ignore
    );
  }
  if (inner instanceof z.ZodArray && Array.isArray(example)) {
    return example.flatMap((each, at) => unshown(inner.element as z.ZodType, each, `${path}[${at}]`)); // prettier-ignore
  }
  return [];
}

describe('AS-563 the example of each instruction is an answer of its shape', () => {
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

describe('AS-561 a draft phrase said over several lines cites them all', () => {
  it('AS-561 the instructions ask for every marker, and the shape takes them', () => {
    expect(DRAFT_INSTRUCTIONS).toMatch(/separados por coma \("L3, L5"\): cada cifra y cada lado/); // prettier-ignore
    const answer = { sections: [{ section: 'clave', segments: [{ text: '...', source: 'L13, L15, L18' }] }] }; // prettier-ignore
    expect(draftAnswerFor(['clave']).safeParse(answer).success).toBe(true);
  });
});
