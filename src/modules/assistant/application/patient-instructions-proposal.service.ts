import { Inject, Injectable, Logger } from '@nestjs/common';

import { clinicalDateOf } from '../../../shared/domain/clinic-time';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  CODING_CONTEXT_READER,
  type CodingContextReader,
} from '../../../shared/clinical/coding-context.port';
import {
  AssistantNoteEmptyError,
  AssistantProposalNotKeptError,
} from '../domain/assistant.errors';
import {
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import {
  backedSheet,
  proposedWords,
  recetaWords,
  type BackedSheet,
} from '../domain/patient-instructions-reading';
import { initialText } from '../../../shared/clinical/patient-sheet';
import { controlLines } from '../domain/sheet-control';
import { PatientInstructionsNotAvailableError } from '../../../shared/domain/errors/patient-instructions.errors';

import type { ProposalRequester } from './diagnosis-proposal.service';
import {
  LLM_CLIENT,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import { MOST_SENTENCES } from './patient-instructions.prompts';
import {
  PATIENT_INSTRUCTIONS_CLOCK,
  PATIENT_SHEET_SOURCE,
  type PatientInstructionsClock,
  type PatientSheetSource,
} from '../../../shared/clinical/patient-sheet.port';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../../shared/language-model/pseudonymizer.port';
import { readPatientSheet } from './read-patient-sheet';
import { recordExport } from '../../../shared/language-model/export-trail';

const READING_RESOURCE_TYPE = 'assistant_patient_instructions_reading';
/** As the other readings: long enough for the quality tier, not for ever. */
export const PATIENT_INSTRUCTIONS_READING_LIMIT_MS = 90_000;

/**
 * AS-411 to AS-415 (E22). «Redactar con el asistente»: the four prose sections
 * of the sheet in plain words, from the signed Plan, the diagnoses and the
 * receta's advice. Nothing is saved: the physician saves it (AS-408). The
 * medicines are never asked of the model (AS-406), nor the control date
 * (AS-574): it is the booked appointment's, or the Plan's as written.
 */
@Injectable()
export class PatientInstructionsProposalService {
  private readonly logger = new Logger(PatientInstructionsProposalService.name);

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(PATIENT_SHEET_SOURCE) private readonly store: PatientSheetSource, // prettier-ignore
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    /**
     * EN-122 reads fail open (`record`); AS-621: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    @Inject(PATIENT_INSTRUCTIONS_CLOCK) private readonly clock: PatientInstructionsClock, // prettier-ignore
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
    if (source.plan.trim() === '' && source.diagnoses.length === 0) {
      throw new AssistantNoteEmptyError();
    }

    // EN-122. The source leaves for a provider: who asked is in the trail first.
    await recordExport(this.audit, {
      userId: requester.userId,
      resourceType: READING_RESOURCE_TYPE,
      resourceId: encounter.id,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    // One limit for the whole reading, from before its first lookup.
    const signal = AbortSignal.timeout(PATIENT_INSTRUCTIONS_READING_LIMIT_MS);
    const people = await this.context.people(encounter.id);
    const read = await readPatientSheet(
      { pseudonymizer: this.pseudonymizer, llm: this.llm },
      {
        source,
        subject: encounter.patientId,
        names: people.patient,
        staff: people.staff,
        encounterId: encounter.id,
        signal,
      },
    );
    if (read.runId === null) throw new AssistantProposalNotKeptError();
    const proposed = read.proposed;
    // AS-574. Never through the pseudonymizer nor the model: read after it,
    // from the app's clock (the walks move it), never PostgreSQL's now().
    const now = this.clock();
    const appointmentAt = await this.store.nextControlAt(encounter.id, now);
    const control = controlLines({ appointmentAt, plan: source.plan, today: clinicalDateOf(now) }); // prettier-ignore
    // AS-414 (review G1). A sentence naming any medicine goes, in the
    // source or not: the CNMB's, and the receta's own names. The Plan's
    // lines of AS-574 too (clinical review I1).
    const words = [...new Set([...proposedWords(proposed), ...proposedWords({ condition: [], avoid: [], warningSigns: [], returnWhen: control.map((line) => ({ text: line, quote: line })) })])]; // prettier-ignore
    const medicines = await this.store.medicinesAmong(words);
    const facts = await this.store.facts(encounter.id, requester.readSites);
    for (const word of recetaWords(
      facts?.lines.map((l) => l.genericName) ?? [],
    )) {
      if (words.includes(word)) medicines.add(word);
    }
    // AS-452. The receta's signs, one per line as the sheet starts with them.
    const recetaSigns = initialText(source.warningSigns).warningSigns.split('\n').filter(Boolean); // prettier-ignore
    const backed = backedSheet(proposed, read.text, medicines, MOST_SENTENCES, recetaSigns, control); // prettier-ignore

    // AS-449. How many colloquial words, never which: the log holds no text.
    this.logger.log({
      event: 'assistant.patient_instructions.proposed',
      dropped: backed.dropped,
      repeated: backed.repeated,
      beyond: backed.beyond,
      addedSigns: backed.addedSigns,
      colloquial: backed.colloquial.length,
      control: appointmentAt !== null ? 'appointment' : control.length > 0 ? 'plan' : 'none', // prettier-ignore
    });
    return backed;
  }
}
