import { withChart } from '../../src/modules/assistant/application/note-writer.ts';
import {
  noteText,
  PROBLEMS_INSTRUCTIONS,
  PROBLEMS_MAX_TOKENS,
  PROBLEMS_PROMPT_VERSION,
  type problemsAnswer,
  problemsAnswer as answerShape,
} from '../../src/modules/assistant/application/problem-coding.prompts.ts';
import {
  chartFacts,
  EMPTY_CHART,
} from '../../src/modules/assistant/domain/chart-context.ts';
import {
  confirmingTestOf,
  evidenceOf,
  suggestedProblems,
} from '../../src/modules/assistant/domain/presumptive-diagnosis.ts';
import { foldText } from '../../src/modules/assistant/domain/problem-coding.ts';
import type { z } from 'zod';

import { caseText } from '../case-text.ts';
import type { PresumptiveCase } from '../cases.ts';
import type { EvalTask } from '../task.ts';

type ProblemsAnswer = z.infer<typeof problemsAnswer>;

/**
 * AS-601 to AS-604 (D-350). The reading of problems on notes with no
 * impression, through the product's barrier (the suggestions whose phrases
 * the note holds; a result's marker; the test the note orders):
 *
 * - **suggested**: the first suggestion names the expected diagnosis;
 * - **among**: one of the suggestions does;
 * - **spurious**: something is suggested on a note that names a diagnosis
 *   (D-350 §1: 0);
 * - **verdict**: the suggestion says what its result says;
 * - **test**: the suggestion names the test the note orders for it.
 */
/** AS-602. The case's results, each with an id as the reader gives it. */
const resultsOf = (item: PresumptiveCase) =>
  (item.results ?? []).map((each, at) => ({ ...each, id: String(at + 1) }));

export function presumptiveTask(): EvalTask<PresumptiveCase, ProblemsAnswer> {
  const factsOf = (item: PresumptiveCase) =>
    chartFacts({ ...EMPTY_CHART, orderResults: resultsOf(item) });
  return {
    name: 'presuntivo',
    title: 'Diagnóstico probable de una nota sin impresión, y sus resultados (AS-601 a AS-604)', // prettier-ignore
    arms: ['D'],
    promptVersions: { D: PROBLEMS_PROMPT_VERSION },
    latencyBudgetMs: 8_000,
    metrics: [
      { key: 'suggested', label: 'El primer sugerido es el esperado', kind: 'binary', primary: true }, // prettier-ignore
      { key: 'among', label: 'Algún sugerido es el esperado', kind: 'binary' },
      { key: 'spurious', label: 'Sugiere con un diagnóstico en la nota (D-350 §1; criterio: 0)', kind: 'binary', lowerIsBetter: true, primary: true }, // prettier-ignore
      { key: 'verdict', label: 'Dice lo que dice el resultado', kind: 'binary', primary: true }, // prettier-ignore
      { key: 'test', label: 'Nombra el examen pedido que lo confirmaría', kind: 'binary' }, // prettier-ignore
    ],
    request(item) {
      return {
        tier: 'quality',
        purpose: 'eval-presuntivo',
        promptVersion: PROBLEMS_PROMPT_VERSION,
        system: PROBLEMS_INSTRUCTIONS,
        prompt: caseText(withChart(noteText(item.sections), factsOf(item))),
        answer: answerShape,
        maxTokens: PROBLEMS_MAX_TOKENS,
      };
    },
    evaluate(item, _arm, value) {
      const named = value.problems.filter((each) => each.suggested === true);
      const { kept } = suggestedProblems({
        named: named.map((each) => ({ problem: each.problem, support: [each.quote, ...(each.support ?? [])] })), // prettier-ignore
        cleared: noteText(item.sections),
        sections: item.sections,
        restore: (text) => text,
      });
      const words = item.expected.suggestion?.map(foldText) ?? [];
      const names = (problem: string) => words.some((word) => foldText(problem).includes(word)); // prettier-ignore
      const right = kept.find((each) => names(each.problem));
      const model = right && named.find((each) => each.problem.trim() === right.problem); // prettier-ignore
      const about = right ? [right.problem, ...right.support.map(({ quote }) => quote)] : []; // prettier-ignore
      const evidence = model ? evidenceOf(model.result, factsOf(item), resultsOf(item), about) : null; // prettier-ignore
      const test = model ? confirmingTestOf(model.confirmingTest, item.sections, []) : null; // prettier-ignore
      const expectsOne = item.expected.suggestion !== null;
      return Promise.resolve({
        // Counts only: never the case's text (EV-7).
        shown: { suggested: kept.length, right: right ? 1 : 0, cited: evidence ? 1 : 0 }, // prettier-ignore
        scores: {
          suggested: expectsOne ? (kept[0] && names(kept[0].problem) ? 1 : 0) : null, // prettier-ignore
          among: expectsOne ? (right ? 1 : 0) : null,
          spurious: expectsOne ? null : kept.length > 0 ? 1 : 0,
          verdict: item.expected.verdict ? (evidence?.verdict === item.expected.verdict ? 1 : 0) : null, // prettier-ignore
          test: item.expected.test ? (test && foldText(test).includes(foldText(item.expected.test)) ? 1 : 0) : null, // prettier-ignore
        },
      });
    },
  };
}
