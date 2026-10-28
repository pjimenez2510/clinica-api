import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DRAFT_HISTORY_INSTRUCTIONS,
  instructionsFor,
  PROBLEMS_HISTORY_INSTRUCTIONS,
  QUESTIONS_HISTORY_INSTRUCTIONS,
} from './history-summary.prompts';
import { DRAFT_INSTRUCTIONS, DRAFT_PROMPT_VERSION } from './note-draft.prompts';
import {
  QUESTIONS_INSTRUCTIONS,
  QUESTIONS_PROMPT_VERSION,
} from './note-questions.prompts';
import {
  PROBLEMS_INSTRUCTIONS,
  PROBLEMS_PROMPT_VERSION,
} from './problem-coding.prompts';

/** AS-537, AS-543, AS-545 (D-313 §5). The instructions with the summary. */
describe('the instructions with the history summary', () => {
  const tasks = [
    ['draft', DRAFT_INSTRUCTIONS, DRAFT_HISTORY_INSTRUCTIONS, DRAFT_PROMPT_VERSION],
    ['questions', QUESTIONS_INSTRUCTIONS, QUESTIONS_HISTORY_INSTRUCTIONS, QUESTIONS_PROMPT_VERSION],
    ['problems', PROBLEMS_INSTRUCTIONS, PROBLEMS_HISTORY_INSTRUCTIONS, PROBLEMS_PROMPT_VERSION],
  ] as const; // prettier-ignore

  it.each(tasks)('AS-537 %s off: the instructions and the version before', (task, before, _new, version) => {
    expect(instructionsFor(task, false)).toEqual({ promptVersion: version, system: before }); // prettier-ignore
  }); // prettier-ignore

  it.each(tasks)('AS-543 %s on: the ones before, whole, with the rules of the summary before the answer', (task, before, extended, version) => {
    expect(instructionsFor(task, true)).toEqual({ promptVersion: `${version}-history-1`, system: extended }); // prettier-ignore
    const answer = before.lastIndexOf('\n\nResponde solo con JSON');
    expect(extended.startsWith(before.slice(0, answer))).toBe(true);
    expect(extended.endsWith(before.slice(answer))).toBe(true);
    expect(extended).toMatch(/puede estar desactualizado/);
  }); // prettier-ignore

  it("AS-543 the draft: nothing only in the summary, no medicine as taken, no earlier plan as today's", () => {
    expect(DRAFT_HISTORY_INSTRUCTIONS).toMatch(/No escribas en la nota nada que solo esté en esos datos/); // prettier-ignore
    expect(DRAFT_HISTORY_INSTRUCTIONS).toMatch(/no se escribe como que el paciente lo toma/); // prettier-ignore
    expect(DRAFT_HISTORY_INSTRUCTIONS).toMatch(/el plan de una consulta anterior no se escribe como el plan de hoy/); // prettier-ignore
  });

  it('AS-545 the problems: a diagnosis of an earlier attention is not a problem of this note', () => {
    expect(PROBLEMS_HISTORY_INSTRUCTIONS).toMatch(/Un diagnóstico de una consulta anterior.*no es un problema de esta nota/); // prettier-ignore
  });

  it('AS-543 the questions: may confirm, never take it as true today', () => {
    expect(QUESTIONS_HISTORY_INSTRUCTIONS).toMatch(/No des por cierto hoy/);
  });

  it('AS-546 only the draft, «Podría preguntar» and the problems read the chart: not the receta, the exams, the sheet nor the certificate', () => {
    const readers = readdirSync(__dirname)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .filter((file) =>
        /ChartContextService|chartFacts\(/.test(
          readFileSync(join(__dirname, file), 'utf8'),
        ),
      ) // prettier-ignore
      .sort();

    expect(readers).toEqual([
      'chart-context.service.ts',
      'diagnosis-proposal.service.ts',
      'note-draft.service.ts',
      'note-question.service.ts',
    ]);
  });
});
