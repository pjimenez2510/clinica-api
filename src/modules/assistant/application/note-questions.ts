import { PseudonymizerFailedError } from '../domain/assistant.errors';
import { carriesSummary, type ChartFact } from '../domain/chart-context';
import { unshiftDates } from '../../../shared/language-model/date-restore';
import type { Lexicon } from '../domain/lexicon';
import type { UnheardStretch } from '../../../shared/listening/transcript';
import {
  type BackedQuestion,
  backedQuestions,
  noteBlock,
  questionsConversation,
} from '../domain/note-questions';
import { carriesAnIdentifier } from '../domain/problem-coding';

import {
  type LlmClient,
  type LlmRequest,
  type PseudonymizedText,
  withContext,
} from '../../../shared/language-model/llm-client.port';
import { instructionsFor } from './history-summary.prompts';
import { templateBlock } from './note-draft.prompts';
import { withUnheard } from '../../../shared/language-model/placeholder-rule.prompts';
import {
  QUESTIONS_MAX_TOKENS,
  QUESTIONS_PURPOSE,
  questionsAnswer,
} from './note-questions.prompts';
import { draftableSections, heardLines, withChart } from './note-writer';
import {
  type Pseudonymizer,
  restorePlaceholders,
} from '../../../shared/language-model/pseudonymizer.port';
import { type TranscriptLine } from '../../../shared/listening/marked-lines';

export interface QuestionsDependencies {
  pseudonymizer: Pseudonymizer;
  llm: LlmClient;
  /** AS-092. `null` when the vocabulary could not be read: nothing is corrected. */
  lexicon: Lexicon | null;
}

export interface QuestionsInput {
  /** The chart the transcript is about: placeholders stable per patient. */
  subject: string;
  /** AS-025. The people the conversation may name, for the pseudonymizer only. */
  names: string[];
  staff: string[];
  lines: readonly TranscriptLine[];
  /** AS-667. What the pass did not hear: marked in its place, never cited. */
  unheard?: readonly UnheardStretch[];
  template: readonly { key: string; title: string; help: string; kind: 'TEXT' | 'CHOICE' }[]; // prettier-ignore
  /** What the note has written now, by section key. */
  written: Readonly<Record<string, string>>;
  /** AS-120. The text of the questions discarded in this attention. */
  discarded: readonly string[];
  /** AS-276. The questions proposed earlier in this attention, oldest first. */
  earlier?: readonly string[];
  /** AS-473. What the chart records, behind its markers; none leaves the text as before. */
  chart?: readonly ChartFact[];
  encounterId?: string;
  signal?: AbortSignal;
}

export interface AskedQuestions {
  kept: BackedQuestion[];
  /** AS-120. How many came without a line: a count, never the questions. */
  dropped: number;
  /** The attempt of `ai_run` that answered; null if it was not kept. */
  runId: string | null;
}

/**
 * AS-119, AS-120, AS-124. One review «Para completar la nota»: the
 * conversation corrected against the CNMB and the note's prose sections as
 * written, cleared together so a name is the same placeholder in both, sent
 * as data with the template after them, and read back keeping only the
 * questions backed by a line.
 *
 * The service and the evaluation harness (AS-126) call this same function,
 * so what is measured is what runs.
 */
export async function askNoteQuestions(
  deps: QuestionsDependencies,
  input: QuestionsInput,
): Promise<AskedQuestions> {
  const { text, markers, sections, marksUnheard } = questionsInput(input, deps.lexicon); // prettier-ignore

  const cleared = await deps.pseudonymizer.pseudonymize(
    {
      text,
      subject: input.subject,
      names: input.names,
      staff: input.staff,
    },
    input.signal,
  );
  // AS-025 (P4). An identifier still there means the pseudonymizer missed
  // it: nothing leaves.
  if (carriesAnIdentifier(cleared.cleared)) {
    throw new PseudonymizerFailedError('invalid-answer');
  }

  const answer = await deps.llm.generate(
    questionsRequest(cleared.cleared, sections, {
      signal: input.signal,
      encounterId: input.encounterId,
      // AS-543. The new instructions only with the summary in the chart.
      withSummary: carriesSummary(input.chart ?? []),
      marksUnheard,
    }),
  );

  const { kept, dropped } = backedQuestions({
    answered: answer.value.questions,
    markers,
    textSections: sections.map((section) => section.key),
    discarded: input.discarded,
    earlier: input.earlier,
    restore: (text) =>
      unshiftDates(
        restorePlaceholders(text, cleared.replacements),
        cleared.dateShiftDays,
      ),
  });
  return { kept, dropped, runId: answer.runId };
}

/**
 * AS-119, AS-124, AS-473. What a review sends, before the pseudonymizer: the
 * conversation corrected and marked, then the note's prose sections as
 * written, then what the chart records. The evaluation harness (AS-126) builds its prompt with this same
 * function, so what is measured is what runs.
 */
export function questionsInput(
  input: Pick<QuestionsInput, 'lines' | 'unheard' | 'template' | 'written' | 'chart'>, // prettier-ignore
  lexicon: Lexicon | null,
) {
  const { heard } = heardLines(input.lines, lexicon);
  const conversation = questionsConversation(heard, input.unheard);
  const sections = draftableSections(input.template);
  const note = noteBlock(
    sections.map((section) => ({
      key: section.key,
      title: section.title,
      text: input.written[section.key] ?? '',
    })),
  );
  return {
    // AS-473. The chart after the note, marked as such (AS-470).
    text: withChart(`${conversation.text}\n\n${note}`, input.chart ?? []),
    markers: conversation.markers,
    sections,
    marksUnheard: conversation.marksUnheard,
  };
}

/**
 * AS-119, AS-124. The one request of a review: the cleared conversation and
 * note with the template after them. The evaluation harness (AS-126) sends
 * this same request.
 */
export function questionsRequest(
  cleared: PseudonymizedText,
  template: readonly { key: string; title: string; help: string }[],
  {
    withSummary = false,
    marksUnheard = false,
    ...extras
  }: {
    signal?: AbortSignal;
    encounterId?: string;
    withSummary?: boolean;
    marksUnheard?: boolean;
  } = {},
) {
  return {
    tier: 'fast',
    purpose: QUESTIONS_PURPOSE,
    // AS-667. The rule of what was not heard only when the text carries it.
    ...withUnheard(instructionsFor('questions', withSummary), marksUnheard),
    prompt: withContext(cleared, templateBlock(template)),
    answer: questionsAnswer,
    maxTokens: QUESTIONS_MAX_TOKENS,
    cacheable: true,
    ...extras,
  } satisfies LlmRequest<typeof questionsAnswer>;
}
