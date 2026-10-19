import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  CODING_CONTEXT_READER,
  type CodingContextReader,
} from '../../../shared/clinical/coding-context.port';
import {
  AssistantEncounterNotFoundError,
  AssistantNoteEmptyError,
  AssistantNotEncounterOwnerError,
  AssistantProposalNotKeptError,
  PseudonymizerFailedError,
} from '../domain/assistant.errors';
import {
  backedSheet,
  proposedWords,
  recetaWords,
  type BackedSheet,
  type ProposedSheet,
} from '../domain/patient-instructions-reading';
import { PatientInstructionsNotAvailableError } from '../domain/patient-instructions.errors';
import { carriesAnIdentifier } from '../domain/problem-coding';

import type { ProposalRequester } from './diagnosis-proposal.service';
import { LLM_CLIENT, type LlmClient } from './llm-client.port';
import {
  MOST_SENTENCES,
  PATIENT_INSTRUCTIONS_INSTRUCTIONS,
  PATIENT_INSTRUCTIONS_MAX_TOKENS,
  PATIENT_INSTRUCTIONS_PROMPT_VERSION,
  PATIENT_INSTRUCTIONS_PURPOSE,
  patientInstructionsAnswer,
  sourceText,
} from './patient-instructions.prompts';
import {
  PATIENT_INSTRUCTIONS_STORE,
  type PatientInstructionsStore,
} from './patient-instructions.port';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
  restorePlaceholders,
} from './pseudonymizer.port';

const READING_RESOURCE_TYPE = 'assistant_patient_instructions_reading';
/** As the other readings: long enough for the quality tier, not for ever. */
const READING_LIMIT_MS = 90_000;

/**
 * AS-411 to AS-415 (E22). «Redactar con el asistente»: the four prose sections
 * of the sheet in plain words, from the signed Plan, the diagnoses and the
 * receta's advice. Nothing is saved: the physician saves it (AS-408). The
 * medicines are never asked of the model (AS-406).
 */
@Injectable()
export class PatientInstructionsProposalService {
  private readonly logger = new Logger(PatientInstructionsProposalService.name);

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(PATIENT_INSTRUCTIONS_STORE) private readonly store: PatientInstructionsStore, // prettier-ignore
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
  ) {}

  async propose(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<BackedSheet> {
    // Signed attentions too: the reading is after the signature (AS-411).
    const encounter = await this.context.encounter(encounterId, requester.readSites); // prettier-ignore
    if (!encounter) throw new AssistantEncounterNotFoundError();
    if (encounter.practitionerUserId !== requester.userId) {
      throw new AssistantNotEncounterOwnerError();
    }
    const source = await this.store.source(encounter.id);
    if (!source) throw new PatientInstructionsNotAvailableError();
    const text = sourceText(source);
    if (source.plan.trim() === '' && source.diagnoses.length === 0) {
      throw new AssistantNoteEmptyError();
    }

    // EN-122. The source leaves for a provider: who asked is in the trail first.
    await this.audit.record({
      userId: requester.userId,
      resourceType: READING_RESOURCE_TYPE,
      resourceId: encounter.id,
      action: 'EXPORT',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    const signal = AbortSignal.timeout(READING_LIMIT_MS);
    const people = await this.context.people(encounter.id);
    const cleared = await this.pseudonymizer.pseudonymize(
      { text, subject: encounter.patientId, names: people.patient, staff: people.staff }, // prettier-ignore
      signal,
    );
    // AS-025 (P4). An identifier still in the cleared text: fail closed.
    if (carriesAnIdentifier(cleared.cleared)) {
      throw new PseudonymizerFailedError('invalid-answer');
    }

    const read = await this.llm.generate({
      tier: 'quality',
      purpose: PATIENT_INSTRUCTIONS_PURPOSE,
      promptVersion: PATIENT_INSTRUCTIONS_PROMPT_VERSION,
      system: PATIENT_INSTRUCTIONS_INSTRUCTIONS,
      prompt: cleared.cleared,
      answer: patientInstructionsAnswer,
      maxTokens: PATIENT_INSTRUCTIONS_MAX_TOKENS,
      signal,
      encounterId: encounter.id,
    });
    if (read.runId === null) throw new AssistantProposalNotKeptError();

    const restore = (value: string) => restorePlaceholders(value, cleared.replacements); // prettier-ignore
    const proposed: ProposedSheet = {
      condition: read.value.condition,
      avoid: read.value.avoid,
      warningSigns: read.value.warningSigns,
      returnWhen: read.value.returnWhen,
    };
    for (const key of Object.keys(proposed) as (keyof ProposedSheet)[]) {
      proposed[key] = proposed[key].map((s) => ({ text: restore(s.text), quote: restore(s.quote) })); // prettier-ignore
    }
    // AS-414 (review G1). A sentence naming any medicine goes, in the
    // source or not: the CNMB's, and the receta's own names.
    const words = proposedWords(proposed);
    const medicines = await this.store.medicinesAmong(words);
    const facts = await this.store.facts(encounter.id, requester.readSites);
    for (const word of recetaWords(
      facts?.lines.map((l) => l.genericName) ?? [],
    )) {
      if (words.includes(word)) medicines.add(word);
    }
    const backed = backedSheet(proposed, text, medicines, MOST_SENTENCES);

    // AS-449. How many colloquial words, never which: the log holds no text.
    this.logger.log({
      event: 'assistant.patient_instructions.proposed',
      dropped: backed.dropped,
      repeated: backed.repeated,
      colloquial: backed.colloquial.length,
    });
    return backed;
  }
}
