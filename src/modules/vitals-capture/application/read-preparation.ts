import { unshiftDates } from '../../../shared/language-model/date-restore';
import { type UnheardStretch } from '../../../shared/listening/transcript';
import {
  readingLinesOf,
  readPreparationAnswer,
  type PreparationProposal,
} from '../domain/preparation-reading';

import type {
  LlmClient,
  LlmRequest,
  PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import {
  DICTATION_INSTRUCTIONS,
  DICTATION_PROMPT_VERSION,
  PREPARATION_INSTRUCTIONS,
  PREPARATION_MAX_TOKENS,
  PREPARATION_PROMPT_VERSION,
  preparationAnswer,
} from './preparation-reading.prompts';
import {
  type Pseudonymizer,
  restorePlaceholders,
} from '../../../shared/language-model/pseudonymizer.port';
import { withUnheard } from '../../../shared/language-model/placeholder-rule.prompts';
import {
  conversationOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';
import { PREPARATION_PURPOSE } from '../../../shared/language-model/preparation-purpose';
import { sentencesOf } from '../../../shared/listening/marked-lines';
import { carriesAnIdentifier } from '../../../shared/language-model/identifiers';
import { PseudonymizerFailedError } from '../../../shared/domain/errors/language-model.errors';

export interface PreparationReadingDependencies {
  pseudonymizer: Pseudonymizer;
  llm: LlmClient;
}

export interface PreparationReadingInput {
  /** The chart the transcript is about: placeholders stable per patient. */
  subject: string;
  /** AS-025. The people the conversation may name, for the pseudonymizer only. */
  names: string[];
  staff: string[];
  /** The preparation's lines with something said, in order. */
  lines: readonly TranscriptLine[];
  /** AS-661. What the pass did not hear: marked in its place, never cited. */
  unheard?: readonly UnheardStretch[];
  encounterId?: string;
  signal?: AbortSignal;
  /** AS-457. A dictation of whoever measures, not a conversation. */
  dictated?: boolean;
}

/**
 * AS-245 to AS-250. One reading of a preparation: its sentences marked and
 * cleared, sent as data, and the answer believed only where the transcript as
 * kept backs it (AS-247). What is answered, by sentence, is in `lines`.
 *
 * The service and the evaluation harness (AS-255) call this same function, so
 * what is measured is what runs.
 */
export async function readPreparation(
  deps: PreparationReadingDependencies,
  input: PreparationReadingInput,
): Promise<{
  proposal: PreparationProposal;
  lines: TranscriptLine[];
  runId: string | null;
}> {
  // AS-612. The sentence the voice cut, whole, as the service shows it.
  const lines = sentencesOf(readingLinesOf(input.lines));
  const { text, markers, marksUnheard } = conversationOf(lines, input.unheard);
  const cleared = await deps.pseudonymizer.pseudonymize(
    { text, subject: input.subject, names: input.names, staff: input.staff },
    input.signal,
  );
  // AS-025 (P4). An identifier still there means the pseudonymizer missed
  // it: nothing leaves.
  if (carriesAnIdentifier(cleared.cleared)) {
    throw new PseudonymizerFailedError('invalid-answer');
  }

  const answer = await deps.llm.generate(
    preparationRequest(cleared.cleared, {
      signal: input.signal,
      encounterId: input.encounterId,
      dictated: input.dictated,
      marksUnheard,
    }),
  );

  return {
    proposal: readPreparationAnswer({
      answer: answer.value,
      lines,
      markers,
      dictated: input.dictated,
      restore: (phrase) =>
        unshiftDates(
          restorePlaceholders(phrase, cleared.replacements),
          cleared.dateShiftDays,
        ),
    }),
    lines,
    runId: answer.runId,
  };
}

/**
 * AS-245. The one request of a reading; the harness sends this same one. A
 * dictation goes with its own instructions (AS-562).
 */
export function preparationRequest(
  cleared: PseudonymizedText,
  extras: { signal?: AbortSignal; encounterId?: string; dictated?: boolean; marksUnheard?: boolean } = {}, // prettier-ignore
) {
  const { dictated, marksUnheard = false, ...rest } = extras;
  return {
    tier: 'fast',
    purpose: PREPARATION_PURPOSE,
    // AS-661. The rule of what was not heard only when the text carries it.
    ...withUnheard(
      dictated
        ? { promptVersion: DICTATION_PROMPT_VERSION, system: DICTATION_INSTRUCTIONS } // prettier-ignore
        : { promptVersion: PREPARATION_PROMPT_VERSION, system: PREPARATION_INSTRUCTIONS }, // prettier-ignore
      marksUnheard,
    ),
    prompt: cleared,
    answer: preparationAnswer,
    maxTokens: PREPARATION_MAX_TOKENS,
    ...rest,
  } satisfies LlmRequest<typeof preparationAnswer>;
}
