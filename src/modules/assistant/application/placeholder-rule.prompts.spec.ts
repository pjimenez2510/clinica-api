import { describe, expect, it } from 'vitest';

import { CHART_INSTRUCTIONS } from './chart-background.prompts';
import { CONSULTATION_VITALS_INSTRUCTIONS } from './consultation-vitals.prompts';
import { DRAFT_INSTRUCTIONS } from './note-draft.prompts';
import { QUESTIONS_INSTRUCTIONS } from './note-questions.prompts';
import { EXAMS_INSTRUCTIONS } from './order-reading.prompts';
import { PATIENT_INSTRUCTIONS_INSTRUCTIONS } from './patient-instructions.prompts';
import {
  PLACEHOLDER_KINDS,
  PLACEHOLDER_RULE,
} from './placeholder-rule.prompts';
import {
  DICTATION_INSTRUCTIONS,
  PREPARATION_INSTRUCTIONS,
} from './preparation-reading.prompts';
import { LINES_INSTRUCTIONS } from './prescription-reading.prompts';
import { PROBLEMS_INSTRUCTIONS } from './problem-coding.prompts';

const READINGS = {
  draft: DRAFT_INSTRUCTIONS,
  questions: QUESTIONS_INSTRUCTIONS,
  problems: PROBLEMS_INSTRUCTIONS,
  prescription: LINES_INSTRUCTIONS,
  exams: EXAMS_INSTRUCTIONS,
  chart: CHART_INSTRUCTIONS,
  preparation: PREPARATION_INSTRUCTIONS,
  dictation: DICTATION_INSTRUCTIONS,
  vitals: CONSULTATION_VITALS_INSTRUCTIONS,
  sheet: PATIENT_INSTRUCTIONS_INSTRUCTIONS,
};

describe('AS-559 the placeholders the instructions announce', () => {
  it('AS-559 the rule names every kind clinica-ai writes, and no other', () => {
    const named = [...PLACEHOLDER_RULE.matchAll(/\[([A-Z]+)_1\]/g)].map(([, kind]) => kind!.toLowerCase()); // prettier-ignore

    expect(named).toEqual([...PLACEHOLDER_KINDS]);
    expect(PLACEHOLDER_RULE).not.toContain('PERSONA');
  });

  it.each(Object.entries(READINGS))(
    'AS-559 the %s reading carries the one rule, once, just before its data rule',
    (_reading, instructions) => {
      expect(instructions.split(PLACEHOLDER_RULE)).toHaveLength(2);
      expect(instructions).toContain(`\n${PLACEHOLDER_RULE}\n- Todo lo que hay entre`); // prettier-ignore
      expect(instructions).not.toContain('[PERSONA_');
    },
  );
});
