import {
  heardSentencesOf,
  readConsultationAnswer,
  type ConsultationVitalsProposal,
  type HeardLine,
} from '../domain/consultation-vitals';
import { unshiftDates } from '../../../shared/language-model/date-restore';
import { type UnheardStretch } from '../../../shared/listening/transcript';

import {
  CONSULTATION_VITALS_INSTRUCTIONS,
  CONSULTATION_VITALS_MAX_TOKENS,
  CONSULTATION_VITALS_PROMPT_VERSION,
  CONSULTATION_VITALS_PURPOSE,
  consultationVitalsAnswer,
} from './consultation-vitals.prompts';
import type {
  LlmClient,
  LlmRequest,
  PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import {
  type Pseudonymizer,
  restorePlaceholders,
} from '../../../shared/language-model/pseudonymizer.port';
import { withUnheard } from '../../../shared/language-model/placeholder-rule.prompts';
import { conversationOf } from '../../../shared/listening/marked-lines';
import { carriesAnIdentifier } from '../../../shared/language-model/identifiers';
import { PseudonymizerFailedError } from '../../../shared/domain/errors/language-model.errors';

export interface ConsultationVitalsDependencies {
  pseudonymizer: Pseudonymizer;
  llm: LlmClient;
}

export interface ConsultationVitalsInput {
  /** The chart the transcript is about: placeholders stable per patient. */
  subject: string;
  /** AS-025. The people the conversation may name, for the pseudonymizer only. */
  names: string[];
  staff: string[];
  /** The consultation's lines with something said, in order, with their voiceprint label. */
  lines: readonly HeardLine[];
  /** AS-661. What the pass did not hear: marked in its place, never cited. */
  unheard?: readonly UnheardStretch[];
  encounterId?: string;
  signal?: AbortSignal;
}

/**
 * AS-427 to AS-431. One reading of a consultation for Signos: its sentences
 * marked and cleared, sent as data, and the answer believed only where the
 * transcript as kept backs it and AS-430 leaves the sentence in.
 *
 * The service and the evaluation harness (AS-436) call this same function,
 * so what is measured is what runs.
 */
export async function readConsultationVitals(
  deps: ConsultationVitalsDependencies,
  input: ConsultationVitalsInput,
): Promise<{
  proposal: ConsultationVitalsProposal;
  lines: HeardLine[];
  runId: string | null;
}> {
  const lines = heardSentencesOf(input.lines);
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
    consultationVitalsRequest(cleared.cleared, {
      signal: input.signal,
      encounterId: input.encounterId,
      marksUnheard,
    }),
  );

  return {
    proposal: readConsultationAnswer({
      answer: answer.value,
      lines,
      markers,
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

/** AS-427. The one request of a reading; the harness sends this same one. */
export function consultationVitalsRequest(
  cleared: PseudonymizedText,
  {
    marksUnheard = false,
    ...extras
  }: {
    signal?: AbortSignal;
    encounterId?: string;
    marksUnheard?: boolean;
  } = {},
) {
  return {
    tier: 'fast',
    purpose: CONSULTATION_VITALS_PURPOSE,
    // AS-661. The rule of what was not heard only when the text carries it.
    ...withUnheard({ promptVersion: CONSULTATION_VITALS_PROMPT_VERSION, system: CONSULTATION_VITALS_INSTRUCTIONS }, marksUnheard), // prettier-ignore
    prompt: cleared,
    answer: consultationVitalsAnswer,
    maxTokens: CONSULTATION_VITALS_MAX_TOKENS,
    ...extras,
  } satisfies LlmRequest<typeof consultationVitalsAnswer>;
}
