import { PseudonymizerFailedError } from '../domain/assistant.errors';
import {
  carriesSummary,
  type ChartFact,
  chartBlock,
  chartMarkers,
} from '../domain/chart-context';
import { unshiftDates } from '../../../shared/language-model/date-restore';
import { correctLine, type Lexicon } from '../domain/lexicon';
import { type DraftSection, readDraft } from '../domain/note-draft';
import { type UnheardStretch } from '../../../shared/listening/transcript';
import { carriesAnIdentifier } from '../domain/problem-coding';

import {
  type LlmClient,
  type LlmRequest,
  type PseudonymizedText,
  withContext,
} from '../../../shared/language-model/llm-client.port';
import { instructionsFor } from './history-summary.prompts';
import {
  DRAFT_MAX_TOKENS,
  DRAFT_PURPOSE,
  type DraftableSection,
  draftAnswerFor,
  templateBlock,
} from './note-draft.prompts';
import {
  type Pseudonymizer,
  restorePlaceholders,
} from '../../../shared/language-model/pseudonymizer.port';
import { withUnheard } from '../../../shared/language-model/placeholder-rule.prompts';
import {
  conversationOf,
  preparationOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';

export interface WriterDependencies {
  pseudonymizer: Pseudonymizer;
  llm: LlmClient;
  /** AS-092. `null` when the vocabulary could not be read: nothing is corrected. */
  lexicon: Lexicon | null;
}

export interface WriteInput {
  /** The chart the transcript is about: placeholders stable per patient. */
  subject: string;
  /** AS-025. The people the conversation may name, for the pseudonymizer only. */
  names: string[];
  staff: string[];
  lines: readonly TranscriptLine[];
  template: readonly DraftableSection[];
  /** AS-470. What the chart records, behind its markers; none leaves the text as before. */
  chart?: readonly ChartFact[];
  /** AS-480. What was heard in Signos (the preparation's listening); none leaves the text as before. */
  preparation?: readonly TranscriptLine[];
  /** AS-661. What the pass did not hear: marked in its place, never cited. */
  unheard?: readonly UnheardStretch[];
  /** AS-661. The preparation's own stretches not heard. */
  preparationUnheard?: readonly UnheardStretch[];
  encounterId?: string;
  signal?: AbortSignal;
}

export interface WrittenDraft {
  sections: DraftSection[];
  /** The attempt of `ai_run` that answered; null if it was not kept. */
  runId: string | null;
  /** AS-092. How many words the lexicon corrected: a count, never the words. */
  corrected: number;
  /** AS-472 (tercera revisión P2-1). Phrases dropped for citing the chart: a count. */
  citedChart: number;
}

/** AS-088. A note's sections that a draft writes: the prose ones (`TEXT`). */
export function draftableSections(
  sections: readonly { key: string; title: string; help: string; kind: 'TEXT' | 'CHOICE' }[], // prettier-ignore
): DraftableSection[] {
  return sections
    .filter((section) => section.kind === 'TEXT')
    .map(({ key, title, help }) => ({ key, title, help }));
}

/**
 * AS-088 to AS-092, AS-095. One draft of the note, from the transcript to the
 * sections the physician will see: corrected against the CNMB, cleared, sent
 * as data with the template after it, read back with every phrase restored
 * and backed by its line or marked «Nadie lo dijo».
 *
 * The service and the evaluation harness (AS-098) call this same function,
 * so what is measured is what runs.
 */
export async function writeNoteDraft(
  deps: WriterDependencies,
  input: WriteInput,
): Promise<WrittenDraft> {
  const { heard, corrected } = heardLines(input.lines, deps.lexicon);
  const conversation = conversationOf(heard, input.unheard);
  const chart = input.chart ?? [];
  // AS-480. Corrected like the conversation: a medicine said to the nurse too.
  const preparation = preparationOf(heardLines(input.preparation ?? [], deps.lexicon).heard, input.preparationUnheard); // prettier-ignore

  const cleared = await deps.pseudonymizer.pseudonymize(
    {
      // AS-470. The chart is the patient's too: cleared with the
      // conversation, so a name is the same placeholder in both.
      text: withChart(withPreparation(conversation.text, preparation.text), chart), // prettier-ignore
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
    draftRequest(cleared.cleared, input.template, {
      signal: input.signal,
      encounterId: input.encounterId,
      // AS-543. The new instructions only with the summary in the chart.
      withSummary: carriesSummary(chart),
      marksUnheard: conversation.marksUnheard || preparation.marksUnheard,
    }),
  );

  const sections = readDraft({
    sections: answer.value.sections,
    markers: conversation.markers,
    chart: chartMarkers(chart),
    preparation: preparation.markers,
    template: input.template,
    restore: (text) =>
      unshiftDates(
        restorePlaceholders(text, cleared.replacements),
        cleared.dateShiftDays,
      ),
    // What was heard, before the lexicon: a date is checked against the
    // words as they were said.
    said: input.lines.map((line) => line.text).join('\n'),
  });
  const markers = chartMarkers(chart);
  const citedChart = answer.value.sections
    .flatMap((section) => section.segments)
    .filter((segment) => segment.source !== null && markers.has(segment.source.trim().replace(/^\[|\]$/g, '').toUpperCase())).length; // prettier-ignore
  return { sections, runId: answer.runId, corrected, citedChart };
}

/**
 * AS-470, AS-475. The data after the conversation, before the pseudonymizer:
 * nothing is added when the chart has nothing, so the text is the one before.
 * The questions (AS-473) and the problems (AS-474) add it the same way.
 */
export function withChart(text: string, chart: readonly ChartFact[]): string {
  const block = chartBlock(chart);
  return block === '' ? text : `${text}\n\n${block}`;
}

/** AS-480. The preparation after the conversation; nothing when there is none. */
export function withPreparation(text: string, preparation: string): string {
  return preparation === '' ? text : `${text}\n\n${preparation}`;
}

/** AS-092. The lines as the model will read them, corrected; and how many words changed. */
export function heardLines(
  lines: readonly TranscriptLine[],
  lexicon: Lexicon | null,
): { heard: TranscriptLine[]; corrected: number } {
  let corrected = 0;
  const heard = lines.map((line) => {
    if (!lexicon) return { ...line };
    const { text, changes } = correctLine(line.text, lexicon);
    corrected += changes;
    return { ...line, text };
  });
  return { heard, corrected };
}

/**
 * AS-088, AS-095. The one request of a draft: the cleared conversation with
 * the template after it. The evaluation harness (AS-098) sends this same
 * request.
 */
export function draftRequest(
  cleared: PseudonymizedText,
  template: readonly DraftableSection[],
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
    tier: 'quality',
    purpose: DRAFT_PURPOSE,
    // AS-661. The rule of what was not heard only when the text carries it.
    ...withUnheard(instructionsFor('draft', withSummary), marksUnheard),
    prompt: withContext(cleared, templateBlock(template)),
    answer: draftAnswerFor(template.map((section) => section.key)),
    maxTokens: DRAFT_MAX_TOKENS,
    cacheable: true,
    ...extras,
  } satisfies LlmRequest<ReturnType<typeof draftAnswerFor>>;
}
