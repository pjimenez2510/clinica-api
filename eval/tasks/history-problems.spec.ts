import { describe, expect, it } from 'vitest';

import { PROBLEMS_HISTORY_INSTRUCTIONS } from '../../src/modules/assistant/application/history-summary.prompts.ts';
import { PROBLEMS_INSTRUCTIONS } from '../../src/modules/assistant/application/problem-coding.prompts.ts';
import { loadInventedCases } from '../cases.ts';

import {
  historyProblemsCases,
  historyProblemsTask,
} from './history-problems.ts';

const cases = historyProblemsCases(loadInventedCases().noteHistory.cases);
const eye = cases.find((each) => each.id === 'historia-motivo-nuevo-conjuntivitis')!; // prettier-ignore
const quote = 'Impresión diagnóstica: conjuntivitis bacteriana del ojo derecho';

describe('problems of the note with the history summary (AS-545, AS-547)', () => {
  it('AS-547 without --con-historia the earlier diagnoses go alone, with the instructions before', () => {
    const request = historyProblemsTask({ withHistory: false }).request(
      eye,
      'D',
    );

    expect(request.system).toBe(PROBLEMS_INSTRUCTIONS);
    expect(request.prompt).toContain(
      '</nota>\n\n<ficha>\n[F1] Diagnósticos anteriores: I10',
    );
    expect(request.prompt).not.toContain('Losartán');
  });

  it('AS-545 with --con-historia the summary goes too, with the new instructions', () => {
    const request = historyProblemsTask({ withHistory: true }).request(
      eye,
      'D',
    );

    expect(request.system).toBe(PROBLEMS_HISTORY_INSTRUCTIONS);
    expect(request.prompt).toContain('Medicamentos activos según las recetas: Losartán 50 mg'); // prettier-ignore
  });

  it('AS-547 counts the problem of the note found, and one only the summary raises as carried; with the summary, AS-545 drops it', async () => {
    const answer = { problems: [{ problem: 'CONJUNTIVITIS BACTERIANA', quote, ruledOut: false }, { problem: 'HIPERCOLESTEROLEMIA', quote, ruledOut: false }] }; // prettier-ignore
    const without = await historyProblemsTask({ withHistory: false }).evaluate(eye, 'D', answer, null); // prettier-ignore
    const withHistory = await historyProblemsTask({ withHistory: true }).evaluate(eye, 'D', answer, null); // prettier-ignore

    expect(without.scores).toEqual({ carried: 1, found: 1 });
    expect(withHistory.scores).toEqual({ carried: 0, found: 1 });
  });

  it('AS-547 a problem without a quote of the note is dropped by the barrier, and counts for nothing', async () => {
    const task = historyProblemsTask({ withHistory: true });
    const dropped = await task.evaluate(eye, 'D', { problems: [{ problem: 'HIPERCOLESTEROLEMIA', quote: 'Control del colesterol', ruledOut: false }] }, null); // prettier-ignore

    expect(dropped.scores).toEqual({ carried: 0, found: 0 });
  });
});
