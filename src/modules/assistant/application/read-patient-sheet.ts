import { PseudonymizerFailedError } from '../domain/assistant.errors';
import type { ProposedSheet } from '../domain/patient-instructions-reading';
import { carriesAnIdentifier } from '../domain/problem-coding';

import type { LlmClient } from '../../../shared/language-model/llm-client.port';
import {
  PATIENT_INSTRUCTIONS_INSTRUCTIONS,
  PATIENT_INSTRUCTIONS_MAX_TOKENS,
  PATIENT_INSTRUCTIONS_PROMPT_VERSION,
  PATIENT_INSTRUCTIONS_PURPOSE,
  patientInstructionsAnswer,
  sourceText,
} from './patient-instructions.prompts';
import type { SheetSource } from '../../../shared/clinical/patient-sheet.port';
import {
  type Pseudonymizer,
  restoreOriginal,
} from '../../../shared/language-model/pseudonymizer.port';

export interface PatientSheetDependencies {
  pseudonymizer: Pseudonymizer;
  llm: LlmClient;
}

export interface PatientSheetInput {
  source: SheetSource;
  /** The chart the source is about: placeholders stable per patient. */
  subject: string;
  /** AS-025. The people the source may name, for the pseudonymizer only. */
  names: string[];
  staff: string[];
  encounterId?: string;
  signal?: AbortSignal;
}

/**
 * AS-411, AS-447. One reading of the sheet's source: cleared, sent as data
 * with its instructions, and the answer with its people put back. The barriers
 * (AS-412 to AS-414, AS-448, AS-449, AS-452) are the caller's: they need the CNMB.
 *
 * The service and the evaluation harness (AS-450) call this same function,
 * so what is measured is what runs.
 */
export async function readPatientSheet(
  deps: PatientSheetDependencies,
  input: PatientSheetInput,
): Promise<{ proposed: ProposedSheet; text: string; runId: string | null }> {
  const text = sourceText(input.source);
  const cleared = await deps.pseudonymizer.pseudonymize(
    { text, subject: input.subject, names: input.names, staff: input.staff },
    input.signal,
  );
  // AS-025 (P4). An identifier still in the cleared text: fail closed.
  if (carriesAnIdentifier(cleared.cleared)) {
    throw new PseudonymizerFailedError('invalid-answer');
  }

  const read = await deps.llm.generate({
    tier: 'quality',
    purpose: PATIENT_INSTRUCTIONS_PURPOSE,
    promptVersion: PATIENT_INSTRUCTIONS_PROMPT_VERSION,
    system: PATIENT_INSTRUCTIONS_INSTRUCTIONS,
    prompt: cleared.cleared,
    answer: patientInstructionsAnswer,
    maxTokens: PATIENT_INSTRUCTIONS_MAX_TOKENS,
    signal: input.signal,
    encounterId: input.encounterId,
  });

  // AS-558. Names and dates back, so the quote is found in the source.
  const restore = (value: string) => restoreOriginal(value, cleared);
  const back = (sentences: readonly { text: string; quote: string }[]) =>
    sentences.map((s) => ({ text: restore(s.text), quote: restore(s.quote) }));
  return {
    proposed: {
      condition: back(read.value.condition),
      avoid: back(read.value.avoid),
      warningSigns: back(read.value.warningSigns),
      returnWhen: back(read.value.returnWhen),
    },
    text,
    runId: read.runId,
  };
}
