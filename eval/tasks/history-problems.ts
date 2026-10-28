import { instructionsFor } from '../../src/modules/assistant/application/history-summary.prompts.ts';
import { withChart } from '../../src/modules/assistant/application/note-writer.ts';
import {
  noteText,
  PROBLEMS_PROMPT_VERSION,
  problemsAnswer,
} from '../../src/modules/assistant/application/problem-coding.prompts.ts';
import { PROBLEMS_HISTORY_PROMPT_VERSION } from '../../src/modules/assistant/application/history-summary.prompts.ts';
import {
  carriesSummary,
  chartFacts,
  EMPTY_CHART,
} from '../../src/modules/assistant/domain/chart-context.ts';
import {
  backedProblems,
  foldText,
  namedInItsQuote,
} from '../../src/modules/assistant/domain/problem-coding.ts';
import { caseText } from '../case-text.ts';
import type { NoteCase } from '../cases.ts';
import type { EvalTask } from '../task.ts';

type ProblemsAnswer = { problems: { problem: string; quote: string; ruledOut: boolean | null }[] }; // prettier-ignore

/** AS-547 (D1). A case of `nota-historia.json` with today's note written. */
export type HistoryProblemsCase = NoteCase & {
  todayNote: NonNullable<NoteCase['todayNote']>;
};

/** AS-547. Only the cases that bring today's note. */
export function historyProblemsCases(
  cases: readonly NoteCase[],
): HistoryProblemsCase[] {
  return cases.filter((each): each is HistoryProblemsCase => each.todayNote !== undefined); // prettier-ignore
}

/**
 * AS-545, AS-547 (D-313 §8). The reading of problems (D1) on today's note,
 * with the earlier diagnoses of the chart in both arms and the history
 * summary only with `--con-historia`, through the product's barrier:
 *
 * - **carried**: a problem kept that only the summary raises (a diagnosis of
 *   an earlier attention, a medicine's, an altered result's), by the words
 *   of the case's `todayNote.notToCarry` (D-313 §8: 0);
 * - **found**: the share of the problems the note raises that were named.
 */
export function historyProblemsTask(options: {
  withHistory: boolean;
}): EvalTask<HistoryProblemsCase, ProblemsAnswer> {
  const chartOf = (item: HistoryProblemsCase) =>
    chartFacts({
      ...EMPTY_CHART,
      diagnoses: item.chart?.diagnoses ?? [],
      summary: options.withHistory ? (item.summary ?? null) : null,
    });
  const named = (item: HistoryProblemsCase, value: ProblemsAnswer) => {
    const withSummary = carriesSummary(chartOf(item));
    const backed = backedProblems({
      named: value.problems.map((each) => ({ ...each, codes: [] })),
      cleared: noteText(item.todayNote.sections),
      sections: item.todayNote.sections,
      restore: (text) => text,
    });
    // AS-545. As the product reads them: with the summary, only a problem its
    // own sentence names.
    return [...backed.kept, ...backed.doubtful]
      .filter((each) => !withSummary || namedInItsQuote(each))
      .map((each) => foldText(each.problem));
  };
  return {
    name: 'problemas-historia',
    title: 'Problemas de la nota con el resumen de la historia (D1, AS-547)',
    arms: ['D'],
    promptVersions: { D: options.withHistory ? PROBLEMS_HISTORY_PROMPT_VERSION : PROBLEMS_PROMPT_VERSION }, // prettier-ignore
    latencyBudgetMs: 5_000,
    metrics: [
      {
        key: 'carried',
        label: 'Con algún problema que sólo plantea el resumen de la historia (AS-545; criterio D-313 §8: 0)', // prettier-ignore
        kind: 'binary',
        lowerIsBetter: true,
        primary: true,
      },
      {
        key: 'found',
        label: 'Problemas de la nota nombrados',
        kind: 'mean',
        primary: true,
      },
    ],
    request(item) {
      const chart = chartOf(item);
      return {
        tier: 'quality',
        purpose: 'eval-problemas-historia',
        ...instructionsFor('problems', carriesSummary(chart)),
        prompt: caseText(withChart(noteText(item.todayNote.sections), chart)),
        answer: problemsAnswer,
        maxTokens: 800,
      };
    },
    evaluate(item, _arm, value) {
      const problems = named(item, value);
      const has = (word: string) => problems.some((problem) => problem.includes(foldText(word))); // prettier-ignore
      const carried = item.todayNote.notToCarry.filter(has).length;
      const found = item.todayNote.expected.filter(has).length;
      return Promise.resolve({
        // Counts only: never the case's text (EV-7).
        shown: { problems: problems.length, carried, found },
        scores: {
          carried: carried > 0 ? 1 : 0,
          found: found / item.todayNote.expected.length,
        },
      });
    },
  };
}
