import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import type {
  KnownAllergy,
  SubstanceKeys,
} from '../../../shared/clinical/allergy-match';
import {
  ALLERGY_ABSENCE_READER,
  type AllergyAbsenceReader,
} from '../../../shared/clinical/allergy-absence.port';
import {
  acceptsNewContent,
  CODING_CONTEXT_READER,
  type CodingContextReader,
  type CodingEncounter,
  type NoteSectionText,
} from '../../../shared/clinical/coding-context.port';
import {
  SURVIVING_CHART_ALLERGY_READER,
  type SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import {
  PRESCRIBING_CONTEXT_READER,
  type CnmbMedicine,
  type PrescribedLine,
  type PrescribingContextReader,
} from '../../../shared/clinical/prescribing-context.port';
import type {
  DosageForm,
  DoseUnit,
  Frequency,
  MedicationRoute,
} from '../../../shared/clinical/prescription-vocabulary';
import {
  AssistantAllergyCheckFailedError,
  AssistantAllergyContraindicationError,
  AssistantNoteEmptyError,
  AssistantPrescriptionLineNotReadyError,
  AssistantProposalNotKeptError,
  AssistantReadingInProgressError,
  PseudonymizerFailedError,
  SuggestionAlreadyDecidedError,
  SuggestionInvalidError,
  SuggestionNotFoundError,
  SuggestionPrescriptionMismatchError,
} from '../domain/assistant.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import {
  allergyVerdictOf,
  backedLines,
  blockOf,
  canonicalLine,
  choosePresentation,
  backedAdvice,
  chosenIsWritten,
  cnmbSearchName,
  heardIn,
  instructionsBeside,
  type AdviceField,
  type BackedAdvice,
  type BackedLine,
  knownCodes,
  proposedFields,
  strengthIn,
  writtenStrength,
  type AllergyVerdict,
  type LineBlock,
  type PrescriptionDoubt,
  type PrescriptionOption,
  type PrescriptionProposal,
  type ProposedFields,
  type UnsaidField,
} from '../domain/prescription-reading';
import {
  carriesAnIdentifier,
  foldText,
  locateQuote,
} from '../domain/problem-coding';
import type { SuggestionStatus, SuggestionView } from '../domain/suggestion';

import { type ProposalRequester } from './diagnosis-proposal.service';
import {
  LLM_CLIENT,
  withContext,
  type LlmClient,
  type PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import {
  CANDIDATES,
  candidatesContext,
  LINES_INSTRUCTIONS,
  LINES_MAX_TOKENS,
  LINES_PROMPT_VERSION,
  LINES_PURPOSE,
  linesAnswer,
  MAPPING_INSTRUCTIONS,
  MAPPING_MAX_TOKENS,
  MAPPING_PROMPT_VERSION,
  MAPPING_PURPOSE,
  mappingAnswer,
  MOST_LINES,
  vocabularyContext,
  writtenLines,
} from './prescription-reading.prompts';
import { noteText } from './problem-coding.prompts';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
  restoreOriginal,
} from '../../../shared/language-model/pseudonymizer.port';
import {
  type SuggestionRequester,
  SuggestionService,
} from './suggestion.service';
import { recordExport } from '../../../shared/language-model/export-trail';
import { ASSISTANT_DEMO } from '../../../shared/config/assistant-demo';

/** AS-486. Candidates of the cuadro offered for a line heard wrong. */
export const NEAR_CANDIDATES = 3;

/** AS-077. The same deadline as the CIE-10 reading: a physician is waiting. */
export const PRESCRIPTION_READING_LIMIT_MS = 90_000;

/** The trail's names: the history read, and the note sent cleared (EN-122). */
const RESOURCE_TYPE = 'assistant_prescription';
const READING_RESOURCE_TYPE = 'assistant_prescription_reading';

/** AS-069. What the screen says of the chart's allergies, once, above the lines. */
export interface AllergyCheck {
  /** False when they could not be read or compared: nothing is «sin conflicto». */
  checked: boolean;
  /** PR-064. Allergies recorded only as text: the rule cannot compare them. */
  uncoded: boolean;
  /** EN-087. No allergy and nobody ever asserted there is none. */
  notAsked: boolean;
}

export interface PrescriptionLineView {
  id: string;
  quote: string;
  section: string;
  medicine: PrescriptionProposal['medicine'];
  fields: ProposedFields;
  instructions: string | null;
  unsaid: UnsaidField[];
  doseByWeight: boolean;
  /** Null for a line with no medicine: there is nothing to compare. */
  allergy: AllergyVerdict | null;
  /** Why it cannot go to the receta now, or null. */
  block: LineBlock | null;
  status: SuggestionStatus;
  /** The receta it went to, once linked. */
  prescriptionId: string | null;
  /**
   * AS-275. Linked, and its medicine still in a standing receta of the
   * attention; false once «Quitar» took it out; null while undecided.
   */
  inPrescription: boolean | null;
  /** AS-270. Why the medicine went without presentation. */
  presentationGap: 'none' | 'several' | null;
  demo: boolean;
  /** AS-486 to AS-488. Ámbar: why, the word the note says, what was said with it. */
  doubt: PrescriptionDoubt | null;
  /** AS-486. The candidates to choose from, each checked now. */
  options: PrescriptionOptionView[];
  /** AS-487 to AS-489. Named in the note, not for prescribing. */
  withdrawn: boolean;
}

/** AS-486. A candidate of a line heard wrong, with its checks made now. */
export interface PrescriptionOptionView extends PrescriptionOption {
  allergy: AllergyVerdict;
  block: LineBlock | null;
}

/** AS-490. The physician's own tap on a line in ámbar, and the candidate chosen. */
export interface ConfirmedDoubt {
  suggestionId: string;
  /** 1-based, among the line's candidates; required when it has them. */
  option?: number | null;
}

/** AS-466. A proposed «Signos de alarma» or «Recomendaciones no farmacológicas». */
export interface PrescriptionAdviceView {
  id: string;
  field: AdviceField;
  text: string;
  quotes: { quote: string; section: string }[];
  status: SuggestionStatus;
  /** The receta it went to, once linked. */
  prescriptionId: string | null;
  demo: boolean;
}

/** AS-466. What is kept of a field in `ai_suggestion.proposal`. */
interface AdviceProposal extends BackedAdvice {
  demo: boolean;
}

export interface PrescriptionOverview {
  lines: PrescriptionLineView[];
  /** AS-466. The receta's free fields the note writes, as proposals. */
  advice: PrescriptionAdviceView[];
  allergies: AllergyCheck;
  readAt: Date | null;
  demo: boolean;
}

export interface PrescriptionReadingResult extends PrescriptionOverview {
  found: number;
  dropped: number;
}

/** AS-069, AS-070. The allergies read now, or the failure to read them. */
type AllergyCheckResult =
  | {
      ok: true;
      allergies: readonly KnownAllergy[];
      keys: SubstanceKeys;
      uncoded: boolean;
      notAsked: boolean;
    }
  | { ok: false };

/** AS-073. A line ready for the draft, in the receta's codes. */
export interface ConfirmedLine {
  suggestionId: string;
  conceptId: string;
  dosageForm: DosageForm | null;
  concentration: string | null;
  routeCode: MedicationRoute | null;
  doseAmount: number | null;
  doseUnit: DoseUnit | null;
  frequency: Frequency | null;
  frequencyText: string | null;
  durationDays: number | null;
  /** AS-504. «Uso continuo»: the quantity is the physician's to write. */
  continuousUse: boolean;
  quantity: number | null;
  instructions: string | null;
}

/** AS-486. The candidates of the search that the sentence writes: the others are not what was said. */
function written<T extends { display: string }>(
  candidates: readonly T[],
  quote: string,
): T[] {
  return candidates.filter((each) => chosenIsWritten(each.display, quote));
}

/**
 * AS-063 to AS-078. The receta the assistant proposes in Receta: the lines
 * the note prescribes, found in the CNMB, checked against the allergies with
 * no model, and handed to the physician — who puts them in the draft through
 * the receta's own route. Nothing here writes a receta (P1).
 */
@Injectable()
export class PrescriptionProposalService {
  private readonly logger = new Logger(PrescriptionProposalService.name);
  private readonly reading = new Set<string>();

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(PRESCRIBING_CONTEXT_READER) private readonly prescribing: PrescribingContextReader, // prettier-ignore
    @Inject(SURVIVING_CHART_ALLERGY_READER) private readonly allergies: SurvivingChartAllergyReader, // prettier-ignore
    @Inject(ALLERGY_ABSENCE_READER) private readonly absences: AllergyAbsenceReader, // prettier-ignore
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    private readonly suggestions: SuggestionService,
    /**
     * EN-122 reads fail open (`record`); AS-621: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    @Inject(ASSISTANT_DEMO) private readonly demo: boolean,
  ) {}

  /** AS-069, AS-072, AS-076. What Receta shows: checked again, now. */
  async overview(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<PrescriptionOverview> {
    const encounter = await this.encounterFor(encounterId, requester.readSites);
    const overview = await this.overviewOf(encounter, requester);
    await this.trail(encounter, requester);
    return overview;
  }

  /**
   * AS-063 to AS-070, AS-072, AS-077, AS-078. Reads the receta out of the
   * note. The allergies are read FIRST: without them nothing is proposed and
   * nothing is paid for (AS-070).
   */
  async read(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<PrescriptionReadingResult> {
    const encounter = await this.ownLiveEncounter(encounterId, requester);
    if (this.reading.has(encounter.id)) {
      throw new AssistantReadingInProgressError();
    }
    this.reading.add(encounter.id);
    try {
      return await this.readNote(encounter, requester);
    } finally {
      this.reading.delete(encounter.id);
    }
  }

  private async readNote(
    encounter: CodingEncounter,
    requester: ProposalRequester,
  ): Promise<PrescriptionReadingResult> {
    const note = await this.context.consultationNote(encounter.id);
    if (!note || note.sections.length === 0) {
      throw new AssistantNoteEmptyError();
    }
    // AS-070. Fail closed before any call: an unreadable chart proposes nothing.
    const allergyCheck = await this.allergyCheckOf(encounter, []);
    if (!allergyCheck.ok) throw new AssistantAllergyCheckFailedError();

    // EN-122. The note leaves for a provider: who asked is in the trail first.
    await recordExport(this.audit, {
      userId: requester.userId,
      resourceType: READING_RESOURCE_TYPE,
      resourceId: encounter.id,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    const signal = AbortSignal.timeout(PRESCRIPTION_READING_LIMIT_MS);
    const people = await this.context.people(encounter.id);
    const clear = async (text: string) => {
      const cleared = await this.pseudonymizer.pseudonymize(
        { text, subject: encounter.patientId, names: people.patient, staff: people.staff }, // prettier-ignore
        signal,
      );
      // AS-025 (P4). An identifier still in the cleared text: fail closed.
      if (carriesAnIdentifier(cleared.cleared)) {
        throw new PseudonymizerFailedError('invalid-answer');
      }
      return cleared;
    };

    const cleared = await clear(noteText(note.sections));
    const read = await this.llm.generate({
      tier: 'quality',
      purpose: LINES_PURPOSE,
      promptVersion: LINES_PROMPT_VERSION,
      system: LINES_INSTRUCTIONS,
      prompt: withContext(cleared.cleared, vocabularyContext()),
      answer: linesAnswer,
      maxTokens: LINES_MAX_TOKENS,
      signal,
      encounterId: encounter.id,
    });
    if (read.runId === null) throw new AssistantProposalNotKeptError();

    const backed = backedLines({
      read: read.value.lines.slice(0, MOST_LINES).map(knownCodes),
      cleared: cleared.cleared,
      sections: note.sections,
      restore: (text) => restoreOriginal(text, cleared),
    });

    // AS-486 to AS-488. What is sure and what is in ámbar are searched alike;
    // a line heard wrong, by the word the note says, never the model's.
    const said: { line: BackedLine; doubt: PrescriptionDoubt | null }[] = [
      ...backed.kept.map((line) => ({ line, doubt: null })),
      ...backed.doubtful.map((line) => ({ line, doubt: { reason: line.reason, heard: line.heard, after: line.after } })), // prettier-ignore
    ];
    // AS-064. The system searches; the model only chooses from what it found.
    const candidates = await Promise.all(
      said.map(
        ({ line }) =>
        this.prescribing.searchCnmb(cnmbSearchName(line.drug), encounter.clinicalDate, CANDIDATES), // prettier-ignore
      ),
    );
    const chosen = await this.choose(said.map(({ line }) => line), candidates, clear, signal, encounter.id); // prettier-ignore
    // AS-486. Nothing found as said: what of the cuadro is one letter away.
    const near = await Promise.all(
      said.map(
        ({ line, doubt }, at) =>
        // One more than offered: more than NEAR_CANDIDATES is no choice to make (G4).
        // «Amlodipino» finds only «Telmisartán + amlodipino»: none of it is what was said, so
        // what is one letter away («Amlodipina») is searched too (26-10-2026).
        written(candidates[at]!, line.quote).length > 0 ? Promise.resolve([]) : this.prescribing.nearCnmb(doubt?.heard ?? heardIn(line.quote, line.drug), encounter.clinicalDate, NEAR_CANDIDATES + 1), // prettier-ignore
      ),
    );
    const noteWords = noteText(note.sections);

    const proposals = said.map(({ line, doubt }, at): PrescriptionProposal => {
      const choice = chosen[at];
      // m3. The medicine chosen is the one the sentence writes, or none.
      const medicine =
        choice && chosenIsWritten(choice.medicine.display, line.quote)
          ? choice.medicine
          : null;
      if (!medicine) {
        // AS-486. In ámbar: the candidates to choose from, or the word heard.
        const found = written(candidates[at]!, line.quote);
        // Revisión clínica G4: more near ones than can be shown, none —the
        // physician chooses in the cuadro—; never a cut list.
        const pool = found.length > 0 ? found : near[at]!.length > NEAR_CANDIDATES ? [] : near[at]!; // prettier-ignore
        const options = pool.slice(0, NEAR_CANDIDATES).map((each) => optionFor(each, line, noteWords)); // prettier-ignore
        const reason = doubt?.reason ?? (options.length === 0 ? 'not-in-cnmb' : found.length > 0 ? 'choose' : 'misheard'); // prettier-ignore
        return {
          ...unproposed(line, this.demo),
          doubt: { reason, heard: doubt?.heard ?? heardIn(line.quote, line.drug), after: doubt?.after ?? null }, // prettier-ignore
          options,
          withdrawn: false,
        };
      }
      // AS-269, AS-270. The model's presentation when it agrees with what
      // was written; else the only one that does, or none and why.
      const presentation = medicine
        ? choosePresentation(medicine.presentations, choice?.presentation, {
            form: line.form,
            strength: line.strength ?? strengthIn(line.quote, line.drug),
          })
        : null;
      const { fields, unsaid, doseByWeight } = medicine
        ? proposedFields(
            { ...line, strength: presentation?.strength ?? null },
            presentation?.chosen ?? null,
            noteText(note.sections),
            { strengthDeduced: presentation?.strengthDeduced ?? false, atcCode: medicine.code }, // prettier-ignore
          )
        : { fields: unchosen(), unsaid: [], doseByWeight: false };
      return {
        quote: line.quote,
        section: line.section,
        // AS-065. No name of the model's: only the cuadro's, or none.
        medicine: medicine
          ? { conceptId: medicine.conceptId, code: medicine.code, display: medicine.display } // prettier-ignore
          : null,
        controlled: medicine?.controlled ?? false,
        fields,
        // AS-503. «Uso continuo» is the mark, not repeated in the instructions.
        instructions: medicine ? instructionsBeside(line.instructions, fields.continuousUse) : null, // prettier-ignore
        unsaid,
        doseByWeight,
        presentationGap: presentation?.gap ?? null,
        text: canonicalLine(medicine?.conceptId ?? null, fields),
        demo: this.demo,
        doubt,
        options: [],
        withdrawn: false,
      };
    });
    // AS-487 to AS-489. Named, not for prescribing: seen with its sentence.
    const withdrawn = backed.withdrawn.map((line): PrescriptionProposal => ({
      ...unproposed({ quote: line.quote, section: line.section }, this.demo),
      doubt: { reason: null, heard: line.heard, after: line.after },
      options: [],
      withdrawn: true,
    }));

    // AS-466. The free fields: only the phrases the note holds.
    const advice = backedAdvice({
      read: read.value,
      cleared: cleared.cleared,
      sections: note.sections,
      restore: (text) => restoreOriginal(text, cleared),
      lineSentences: [...backed.kept, ...backed.doubtful].map((line) => line.quote), // prettier-ignore
    }).map((each): AdviceProposal => ({ ...each, demo: this.demo }));

    // AS-077. Up to 90 s went by: nothing is kept on an attention closed since.
    await this.ownLiveEncounter(encounter.id, requester);
    const sources = [{ kind: 'chart' as const, table: 'clinical_note' as const, id: note.id }]; // prettier-ignore
    if (proposals.length + withdrawn.length > 0 || advice.length > 0) {
      await this.suggestions.propose(
        [
          ...[...proposals, ...withdrawn].map((proposal) => ({
            encounterId: encounter.id,
            aiRunId: read.runId!,
            kind: 'prescription-item' as const,
            proposal: { ...proposal },
            sources,
          })),
          ...advice.map((proposal) => ({
            encounterId: encounter.id,
            aiRunId: read.runId!,
            kind: 'prescription-advice' as const,
            proposal: { ...proposal },
            sources,
          })),
        ],
        writer(requester),
      );
    }

    // AS-078. Counts only: no medicine, no phrase reaches the log.
    this.logger.log(
      {
        assistant_lines: proposals.length,
        assistant_lines_without_quote: backed.dropped,
        assistant_lines_in_cnmb: proposals.filter((each) => each.medicine).length, // prettier-ignore
        assistant_lines_doubtful: proposals.filter((each) => each.doubt).length,
        assistant_lines_withdrawn: withdrawn.length,
        assistant_advice: advice.length,
      },
      'assistant prescription read',
    );

    return {
      ...(await this.overviewOf(encounter, requester)),
      found: proposals.length + withdrawn.length + advice.length,
      dropped: backed.dropped,
    };
  }

  /**
   * AS-064. One call for every line that found candidates: which medicine and
   * presentation it is. A number the model was not offered is no choice.
   */
  private async choose(
    lines: readonly { drug: string; strength: string | null; form: string | null }[], // prettier-ignore
    candidates: readonly CnmbMedicine[][],
    clear: (text: string) => Promise<{ cleared: PseudonymizedText }>,
    signal: AbortSignal,
    encounterId: string,
  ): Promise<
    ({
      medicine: CnmbMedicine;
      presentation: CnmbMedicine['presentations'][number] | undefined;
    } | null)[]
  > {
    // prettier-ignore
    if (candidates.every((each) => each.length === 0)) {
      return lines.map(() => null);
    }
    // The lines were read from the patient's note: they go cleared again.
    const written = await clear(writtenLines(lines));
    const answer = await this.llm.generate({
      tier: 'quality',
      purpose: MAPPING_PURPOSE,
      promptVersion: MAPPING_PROMPT_VERSION,
      system: MAPPING_INSTRUCTIONS,
      prompt: withContext(written.cleared, candidatesContext(candidates)),
      answer: mappingAnswer,
      maxTokens: MAPPING_MAX_TOKENS,
      signal,
      encounterId,
    });
    return lines.map((_, at) => {
      const choice = answer.value.choices.find((each) => each.line === at + 1);
      const medicine =
        choice?.medicine == null
          ? undefined
          : candidates[at]?.[choice.medicine - 1];
      if (!medicine) return null;
      return {
        medicine,
        presentation:
          choice?.presentation == null
            ? undefined
            : medicine.presentations[choice.presentation - 1],
      };
    });
  }

  /**
   * AS-073. The accepted lines, checked again now, ready for the draft.
   * Nothing is written: the screen composes or rewrites the draft through
   * the receta's own route.
   */
  async confirm(
    input: {
      encounterId: string;
      suggestionIds: readonly string[];
      /** AS-490. The physician's own tap on each line in ámbar. */
      confirmed?: readonly ConfirmedDoubt[];
    },
    requester: ProposalRequester,
  ): Promise<ConfirmedLine[]> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const { items: stored } = await this.latestReading(encounter.id, writer(requester)); // prettier-ignore
    const shown = await this.shownOf(encounter, stored);
    const wanted = [...new Set(input.suggestionIds)];
    const picked = wanted.map((id) => shown.find((each) => each.id === id));
    // AS-490. A line in ámbar is the one tapped, as the candidate chosen.
    const resolved = picked.map(
      (each) =>
      each ? tapped(proposalOf(each), input.confirmed?.find((tap) => tap.suggestionId === each.id)) : null, // prettier-ignore
    );

    const proposals = resolved.flatMap((each) => (each ? [each] : []));
    const check = await this.allergyCheckOf(
      encounter,
      proposals.flatMap((each) => (each.medicine ? [each.medicine.conceptId] : [])), // prettier-ignore
    );
    if (!check.ok) throw new AssistantAllergyCheckFailedError();
    const prescribed = new Set(await this.prescribing.prescribedCodes(encounter.id)); // prettier-ignore

    const notReady: string[] = [];
    const allergic: string[] = [];
    for (const [at, id] of wanted.entries()) {
      const suggestion = picked[at];
      const proposal = resolved[at];
      if (!suggestion || suggestion.status !== 'PROPOSED' || !proposal) {
        notReady.push(id);
        continue;
      }
      const block = blockOf(proposal, {
        prescribed,
        allergy: verdictFor(proposal, check),
      });
      if (block === 'allergy-exact') allergic.push(id);
      else if (block !== null) notReady.push(id);
    }
    if (notReady.length > 0) {
      throw new AssistantPrescriptionLineNotReadyError(notReady);
    }
    if (allergic.length > 0) {
      throw new AssistantAllergyContraindicationError(allergic);
    }

    await this.trail(encounter, requester);
    return picked.map((suggestion, at) => {
      const proposal = resolved[at]!;
      const { fields } = proposal;
      return {
        suggestionId: suggestion!.id,
        conceptId: proposal.medicine!.conceptId,
        dosageForm: fields.form,
        concentration: fields.concentration,
        routeCode: fields.route,
        doseAmount: fields.doseAmount,
        doseUnit: fields.doseUnit,
        frequency: fields.frequency,
        frequencyText: fields.frequencyText,
        durationDays: fields.durationDays,
        continuousUse: fields.continuousUse,
        quantity: fields.quantity,
        instructions: proposal.instructions,
      };
    });
  }

  /**
   * AS-074. Links each proposal to the receta its line was saved in, reading
   * that line: «tal cual» when it says what was proposed, «con cambios»
   * otherwise. The distance is the system's, never the caller's.
   */
  async link(
    input: {
      encounterId: string;
      prescriptionId: string;
      lines: readonly {
        suggestionId: string;
        line: number;
        /** AS-490. The physician's own tap on a line in ámbar. */
        confirmed?: boolean;
        /** AS-490. The candidate chosen, 1-based. */
        option?: number | null;
      }[];
      /** AS-466. The proposed fields the draft was saved with. */
      advice?: readonly string[];
    },
    requester: ProposalRequester,
  ): Promise<PrescriptionOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const { items: stored } = await this.latestReading(encounter.id, writer(requester)); // prettier-ignore
    const fields = await this.adviceSaved(encounter, input.prescriptionId, input.advice ?? [], requester); // prettier-ignore
    // Everything is checked before anything is written: one link that cannot
    // be made leaves none made (reviews of 12-10-2026).
    const ids = input.lines.map((each) => each.suggestionId);
    const lines = input.lines.map((each) => each.line);
    if (
      new Set(ids).size !== ids.length ||
      new Set(lines).size !== lines.length
    ) {
      throw new SuggestionInvalidError('lines');
    }
    const shown = await this.shownOf(encounter, stored);
    const saved = await Promise.all(
      input.lines.map(async ({ suggestionId, line, confirmed, option }) => {
        const suggestion = shown.find((each) => each.id === suggestionId);
        if (!suggestion) throw new SuggestionNotFoundError();
        if (suggestion.status !== 'PROPOSED') {
          throw new SuggestionAlreadyDecidedError();
        }
        // AS-490 (revisión de código G1). The link asks what confirming
        // asked: ámbar only with its tap, as the candidate chosen; never
        // what is not for prescribing.
        const asTapped = tapped(proposalOf(suggestion), confirmed === true ? { suggestionId, option: option ?? null } : undefined); // prettier-ignore
        if (!asTapped) throw new SuggestionInvalidError('confirmed');
        const written = await this.prescribing.prescriptionLine(
          encounter.id,
          input.prescriptionId,
          line,
        );
        // The line saved is of THIS proposal's medicine —in ámbar, of the
        // candidate chosen (AS-490)—: a line of another one is not the
        // proposal's doing, and would spoil phase F.
        if (
          !written ||
          written.conceptId === null ||
          written.conceptId !== asTapped.medicine?.conceptId
        ) {
          // prettier-ignore
          throw new SuggestionPrescriptionMismatchError();
        }
        return { suggestionId, text: savedText(written) };
      }),
    );
    for (const { suggestionId, text } of [...saved, ...fields]) {
      await this.suggestions.accept(
        { suggestionId, recordId: input.prescriptionId, saved: text },
        writer(requester),
      );
    }
    await this.trail(encounter, requester);
    return this.overviewOf(encounter, requester);
  }

  /**
   * AS-466. What the saved receta says in the field of each proposed one,
   * read from it: «tal cual» or «con cambios» is the system's. A field left
   * empty, or a receta not of this attention, links nothing.
   */
  private async adviceSaved(
    encounter: CodingEncounter,
    prescriptionId: string,
    ids: readonly string[],
    requester: ProposalRequester,
  ): Promise<{ suggestionId: string; text: string }[]> {
    if (ids.length === 0) return [];
    if (new Set(ids).size !== ids.length) throw new SuggestionInvalidError('advice'); // prettier-ignore
    const { advised: stored } = await this.latestReading(encounter.id, writer(requester)); // prettier-ignore
    const shown = await this.shownAdviceOf(encounter, stored);
    const written = await this.prescribing.prescriptionAdvice(encounter.id, prescriptionId); // prettier-ignore
    return ids.map((suggestionId) => {
      const suggestion = shown.find((each) => each.id === suggestionId);
      if (!suggestion) throw new SuggestionNotFoundError();
      if (suggestion.status !== 'PROPOSED') {
        throw new SuggestionAlreadyDecidedError();
      }
      const field = adviceOf(suggestion).field;
      const text = (field === 'warningSigns' ? written?.warningSigns : written?.nonPharmacologicalAdvice)?.trim() ?? ''; // prettier-ignore
      if (text === '') throw new SuggestionPrescriptionMismatchError();
      return { suggestionId, text };
    });
  }

  /** AS-075, AS-466. The physician says no to a line or to a field. */
  async discard(
    input: { encounterId: string; suggestionId: string },
    requester: ProposalRequester,
  ): Promise<PrescriptionOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const stored = [
      ...(await this.suggestions.ofEncounter(encounter.id, writer(requester), 'prescription-item')), // prettier-ignore
      ...(await this.suggestions.ofEncounter(encounter.id, writer(requester), 'prescription-advice')), // prettier-ignore
    ];
    if (!stored.some((each) => each.id === input.suggestionId)) {
      throw new SuggestionNotFoundError();
    }
    await this.suggestions.discard(input.suggestionId, writer(requester));
    await this.trail(encounter, requester);
    return this.overviewOf(encounter, requester);
  }

  /** AS-069, AS-072. The current reading, with its checks made now. */
  private async overviewOf(
    encounter: CodingEncounter,
    requester: ProposalRequester,
  ): Promise<PrescriptionOverview> {
    // Read with the sites where the requester reads the history (AS-076).
    const { items, advised } = await this.latestReading(encounter.id, { userId: requester.userId, sites: requester.readSites }); // prettier-ignore
    const shown = await this.shownOf(encounter, items);
    const proposals = shown.map(proposalOf);
    const advice = await this.shownAdviceOf(encounter, advised);
    const check = await this.allergyCheckOf(
      encounter,
      proposals.flatMap(conceptsOf),
    );
    const prescribed = new Set(await this.prescribing.prescribedCodes(encounter.id)); // prettier-ignore

    return {
      lines: shown.map((suggestion, at) => {
        const proposal = proposals[at]!;
        const allergy = proposal.medicine ? verdictFor(proposal, check) : null;
        // AS-486. Each candidate checked as its own line would be.
        const options = (proposal.options ?? []).map(
          (option): PrescriptionOptionView => {
            // prettier-ignore
            const as = asChosen(proposal, option);
            const verdict = verdictFor(as, check);
            return { ...option, allergy: verdict, block: suggestion.status === 'PROPOSED' ? blockOf(as, { prescribed, allergy: verdict }) : null }; // prettier-ignore
          },
        );
        const codes = [proposal.medicine, ...(proposal.options ?? []).map((each) => each.medicine)].flatMap((each) => (each ? [each.code] : [])); // prettier-ignore
        return {
          id: suggestion.id,
          quote: proposal.quote,
          section: proposal.section,
          medicine: proposal.medicine,
          fields: proposal.fields,
          instructions: proposal.instructions,
          unsaid: proposal.unsaid,
          doseByWeight: proposal.doseByWeight,
          allergy,
          block:
            suggestion.status === 'PROPOSED'
              ? blockOf(proposal, { prescribed, allergy: allergy ?? 'none' })
              : null,
          status: suggestion.status,
          prescriptionId:
            suggestion.record?.kind === 'prescription'
              ? suggestion.record.id
              : null,
          inPrescription:
            suggestion.status === 'PROPOSED' || codes.length === 0
              ? null
              : codes.some((code) => prescribed.has(code)),
          presentationGap: proposal.presentationGap ?? null,
          demo: proposal.demo,
          doubt: proposal.doubt ?? null,
          options,
          withdrawn: proposal.withdrawn === true,
        };
      }),
      advice: advice.map((suggestion) => {
        const proposal = adviceOf(suggestion);
        return {
          id: suggestion.id,
          field: proposal.field,
          text: proposal.text,
          quotes: proposal.quotes,
          status: suggestion.status,
          prescriptionId:
            suggestion.record?.kind === 'prescription'
              ? suggestion.record.id
              : null,
          demo: proposal.demo,
        };
      }),
      allergies: check.ok
        ? { checked: true, uncoded: check.uncoded, notAsked: check.notAsked }
        : { checked: false, uncoded: false, notAsked: false },
      readAt: (shown[0] ?? advice[0])?.proposedAt ?? null,
      demo: this.demo,
    };
  }

  /**
   * AS-481. The lines and the free fields of ONE reading —the latest that
   * kept any of them—, the same for the screen and for every route that acts
   * on what it shows (revisión clínica G4).
   */
  private async latestReading(
    encounterId: string,
    scope: Parameters<SuggestionService['ofEncounter']>[1],
  ): Promise<{ items: SuggestionView[]; advised: SuggestionView[] }> {
    const [items, advised] = await Promise.all([
      this.suggestions.ofEncounter(encounterId, scope, 'prescription-item'),
      this.suggestions.ofEncounter(encounterId, scope, 'prescription-advice'),
    ]);
    const latest = [...items, ...advised].reduce<SuggestionView | null>((last, each) => (last === null || each.proposedAt > last.proposedAt ? each : last), null); // prettier-ignore
    // Ronda final (M1). A newer reading replaces only what was undecided:
    // what the physician accepted stays —while its own receta is live— and
    // is not proposed again.
    // A line with no medicine (ámbar, withdrawn) is the same line by its
    // sentence AND the word heard: two medicines of one sentence are two
    // lines (revisión de código G3).
    const medicineOf = (each: SuggestionView) => {
      const proposal = each.proposal as { medicine?: { code?: string } | null; quote?: string; doubt?: { heard?: string } | null; withdrawn?: unknown }; // prettier-ignore
      return proposal.medicine?.code ?? `quote:${foldText(proposal.quote ?? '')}|${foldText(proposal.doubt?.heard ?? '')}|${proposal.withdrawn === true}`; // prettier-ignore
    };
    const fieldOf = (each: SuggestionView) => String((each.proposal as { field?: unknown }).field); // prettier-ignore
    // Its own receta still live (of this attention, not discarded).
    const receta = new Map<string, boolean>();
    for (const each of [...items, ...advised]) {
      const id = each.record?.kind === 'prescription' ? each.record.id : null;
      if (id !== null && !receta.has(id)) receta.set(id, (await this.prescribing.prescriptionAdvice(encounterId, id)) !== null); // prettier-ignore
    }
    const stillThere = (each: SuggestionView) => each.record?.kind === 'prescription' && receta.get(each.record.id) === true; // prettier-ignore
    const of = (
      stored: readonly SuggestionView[],
      same: (a: SuggestionView, b: SuggestionView) => boolean,
    ) => {
      // prettier-ignore
      const decided = stored.filter((each) => each.aiRunId !== latest?.aiRunId && each.status !== 'PROPOSED' && each.status !== 'DISCARDED' && stillThere(each)); // prettier-ignore
      const fresh = stored.filter((each) => each.aiRunId === latest?.aiRunId && !(each.status === 'PROPOSED' && decided.some((done) => same(done, each)))); // prettier-ignore
      return [...decided, ...fresh];
    };
    return {
      items: of(items, (a, b) => medicineOf(a) === medicineOf(b)),
      advised: of(advised, (a, b) => fieldOf(a) === fieldOf(b)),
    };
  }

  /**
   * AS-466. The fields of the latest reading, less the discarded, whose
   * phrases the note still says — every one of them, as AS-072.
   */
  private async shownAdviceOf(
    encounter: CodingEncounter,
    stored: readonly SuggestionView[],
  ): Promise<SuggestionView[]> {
    const sections: NoteSectionText[] =
      (await this.context.consultationNote(encounter.id))?.sections ?? [];
    // `latestReading` already chose the reading (and kept what was decided).
    return stored
      .filter((each) => each.status !== 'DISCARDED')
      .filter((suggestion) => {
        const { quotes } = adviceOf(suggestion);
        return quotes.length > 0 && quotes.every(({ quote }) => locateQuote(quote, sections) !== null); // prettier-ignore
      });
  }

  /**
   * AS-072. The lines of the latest reading, less the discarded, whose
   * sentence the note still says (AS-063 at showing time, as AS-028).
   */
  private async shownOf(
    encounter: CodingEncounter,
    stored: readonly SuggestionView[],
  ): Promise<SuggestionView[]> {
    const sections: NoteSectionText[] =
      (await this.context.consultationNote(encounter.id))?.sections ?? [];
    return stored
      .filter((each) => each.status !== 'DISCARDED')
      .filter((suggestion) => {
        const { quote } = suggestion.proposal as { quote?: unknown };
        return (
          typeof quote === 'string' && locateQuote(quote, sections) !== null
        );
      });
  }

  /**
   * AS-069, AS-070. The chart's allergies and the keys to compare them, read
   * now. ANY failure is `ok: false` — never an empty list, never «none».
   */
  private async allergyCheckOf(
    encounter: CodingEncounter,
    conceptIds: readonly string[],
  ): Promise<AllergyCheckResult> {
    try {
      const [allergies, absence] = await Promise.all([
        this.allergies.activeForSurvivorOf(encounter.patientId),
        this.absences.standingAbsenceFor(encounter.patientId),
      ]);
      const keys = await this.prescribing.substanceKeys([
        ...conceptIds,
        ...allergies.flatMap((each) => (each.substanceConceptId ? [each.substanceConceptId] : [])), // prettier-ignore
      ]);
      return {
        ok: true,
        allergies,
        keys,
        uncoded: allergies.some((each) => each.substanceConceptId === null),
        notAsked: allergies.length === 0 && absence === null,
      };
    } catch (error) {
      // AS-078. The failure, never what was being read.
      this.logger.warn(
        { dependency: 'patient_allergy', error_code: error instanceof Error ? error.name : 'unknown' }, // prettier-ignore
        'assistant allergy check failed',
      );
      return { ok: false };
    }
  }

  private async trail(
    encounter: CodingEncounter,
    requester: ProposalRequester,
  ): Promise<void> {
    await this.audit.record({
      userId: requester.userId,
      resourceType: RESOURCE_TYPE,
      resourceId: encounter.id,
      action: 'READ',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
  }

  /** EN-121. Absent and out of reach are one answer. */
  private async encounterFor(
    encounterId: string,
    sites: 'all' | readonly string[],
  ): Promise<CodingEncounter> {
    const encounter = await this.context.encounter(encounterId, sites);
    if (!encounter) throw new AssistantEncounterNotFoundError();
    return encounter;
  }

  /** AS-076 (AS-039, M-02). Its own professional, where they write, while live. */
  private async ownLiveEncounter(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.encounterFor(encounterId, requester.writeSites); // prettier-ignore
    if (encounter.practitionerUserId !== requester.userId) {
      throw new AssistantNotEncounterOwnerError();
    }
    if (!acceptsNewContent(encounter.status)) {
      throw new AssistantEncounterClosedError();
    }
    return encounter;
  }
}

function writer(requester: ProposalRequester): SuggestionRequester {
  return { userId: requester.userId, sites: requester.writeSites };
}

function adviceOf(suggestion: SuggestionView): AdviceProposal {
  return suggestion.proposal as unknown as AdviceProposal;
}

function proposalOf(suggestion: SuggestionView): PrescriptionProposal {
  const proposal = suggestion.proposal as unknown as PrescriptionProposal;
  // AS-504. A reading stored before the mark carries none: it was of days.
  const marked = (fields: ProposedFields): ProposedFields => ({ ...fields, continuousUse: fields.continuousUse ?? false }); // prettier-ignore
  return {
    ...proposal,
    fields: marked(proposal.fields),
    ...(proposal.options
      ? { options: proposal.options.map((option) => ({ ...option, fields: marked(option.fields) })) } // prettier-ignore
      : {}),
  };
}

/**
 * AS-486. A candidate of the cuadro for a line heard wrong: its presentation
 * and fields as the sentence backs them for THAT medicine (AS-066 to
 * AS-068). Units are never changed: a strength no presentation has is none.
 */
function optionFor(
  medicine: CnmbMedicine,
  line: BackedLine,
  note: string,
): PrescriptionOption {
  // Revisión clínica C4: a bare figure of a medicine heard wrong is never
  // read as the candidate's strength.
  const said = line.strength ?? strengthIn(line.quote, line.drug);
  const bare =
    said !== null && /^\d+(?:[.,]\d+)?$/.test(writtenStrength(said) ?? '');
  // Nor is a presentation chosen for it with no strength written with its
  // unit: the physician chooses it in the receta.
  const presentation =
    said === null || bare
      ? { chosen: null, strength: null, strengthDeduced: false, gap: null }
      : choosePresentation(medicine.presentations, undefined, { form: line.form, strength: said }); // prettier-ignore
  const { fields, unsaid, doseByWeight } = proposedFields(
    { ...line, strength: presentation.strength },
    presentation.chosen,
    note,
    { strengthDeduced: presentation.strengthDeduced, atcCode: medicine.code },
  );
  return {
    medicine: { conceptId: medicine.conceptId, code: medicine.code, display: medicine.display }, // prettier-ignore
    controlled: medicine.controlled,
    fields,
    unsaid,
    doseByWeight,
    presentationGap: presentation.gap,
    text: canonicalLine(medicine.conceptId, fields),
  };
}

/** AS-065, AS-486, AS-487. A line with no medicine: its sentence, nothing filled. */
function unproposed(
  line: { quote: string; section: string },
  demo: boolean,
): PrescriptionProposal {
  return {
    quote: line.quote,
    section: line.section,
    medicine: null,
    controlled: false,
    fields: unchosen(),
    instructions: null,
    unsaid: [],
    doseByWeight: false,
    presentationGap: null,
    text: canonicalLine(null, unchosen()),
    demo,
  };
}

/** AS-486. The line as the candidate would make it. */
function asChosen(
  proposal: PrescriptionProposal,
  option: PrescriptionOption,
): PrescriptionProposal {
  return {
    ...proposal,
    medicine: option.medicine,
    controlled: option.controlled,
    fields: option.fields,
    unsaid: option.unsaid,
    doseByWeight: option.doseByWeight,
    presentationGap: option.presentationGap,
    text: option.text,
    options: [],
  };
}

/**
 * AS-490. What confirming a line takes: as proposed when it is sure; in
 * ámbar, only with its own tap —and the candidate chosen, when it has them—;
 * never one not for prescribing. Null: not ready.
 */
function tapped(
  proposal: PrescriptionProposal,
  tap: ConfirmedDoubt | undefined,
): PrescriptionProposal | null {
  if (proposal.withdrawn === true) return null;
  const options = proposal.options ?? [];
  if (!proposal.doubt && options.length === 0) return proposal;
  if (!tap) return null;
  if (options.length === 0) return proposal;
  const option = tap.option ?? null;
  if (option === null || !Number.isInteger(option) || option < 1 || option > options.length) return null; // prettier-ignore
  return asChosen(proposal, options[option - 1]!);
}

/** AS-074, AS-490. The medicines a line may be saved as: its own, or a candidate's. */
function conceptsOf(proposal: PrescriptionProposal): string[] {
  return [proposal.medicine, ...(proposal.options ?? []).map((each) => each.medicine)].flatMap((each) => (each ? [each.conceptId] : [])); // prettier-ignore
}

/** AS-065. A line with no medicine carries no field: the physician writes it. */
function unchosen(): ProposedFields {
  return {
    form: null,
    concentration: null,
    route: null,
    doseAmount: null,
    doseUnit: null,
    frequency: null,
    frequencyText: null,
    durationDays: null,
    continuousUse: false,
    quantity: null,
  };
}

function verdictFor(
  proposal: PrescriptionProposal,
  check: AllergyCheckResult,
): AllergyVerdict {
  if (!check.ok) return 'failed';
  if (!proposal.medicine) return 'none';
  return allergyVerdictOf(proposal.medicine.conceptId, check.allergies, check.keys); // prettier-ignore
}

/** AS-074. The saved line in the same canonical text as the proposal. */
function savedText(line: PrescribedLine): string {
  return canonicalLine(line.conceptId, {
    form: line.dosageFormCode as DosageForm | null,
    concentration: line.concentration,
    route: line.routeCode as MedicationRoute | null,
    doseAmount: line.doseAmount,
    doseUnit: line.doseUnitCode as DoseUnit | null,
    frequency: line.frequencyCode as Frequency | null,
    frequencyText: line.frequencyCode === null ? line.frequencyText : null,
    durationDays: line.durationDays,
    continuousUse: line.continuousUse,
    quantity: line.quantity,
  });
}
