import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  CIE10_LOOKUP,
  type Cie10Lookup,
} from '../../../shared/clinical/cie10-lookup.port';
import {
  ORDERING_CONTEXT_READER,
  type OrderingContextReader,
} from '../../../shared/clinical/ordering-context.port';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import {
  acceptsNewContent,
  CODING_CONTEXT_READER,
  type CodingContextReader,
  type CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import {
  AssistantNoteEmptyError,
  AssistantProposalNotKeptError,
  AssistantReadingInProgressError,
  PseudonymizerFailedError,
  SuggestionDiagnosisMismatchError,
  SuggestionInvalidError,
  SuggestionNotFoundError,
} from '../domain/assistant.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import {
  carriesSummary,
  chartFacts,
  EMPTY_CHART,
  exportResourceOf,
} from '../domain/chart-context';
import {
  backedProblems,
  baselineOf,
  carriesAnIdentifier,
  followUpOccurrence,
  locateQuote,
  locateSentence,
  type BaselineCode,
  currentReading,
  type DiagnosisProposal,
  type OfferedCode,
  type ProblemDoubt,
  PROPOSED,
  type ResultEvidence,
  earlierFirst,
  namedFirst,
  namedInItsQuote,
  withoutSymptoms,
} from '../domain/problem-coding';
import {
  confirmingTestOf,
  evidenceOf,
  orderResultsFor,
  suggestedProblems,
  suggestionsFor,
  withEvidence,
  writesImpression,
} from '../domain/presumptive-diagnosis';
import type { SuggestionStatus, SuggestionView } from '../domain/suggestion';

import { ChartContextService } from './chart-context.service';
import { earlierDiagnoses } from './earlier-diagnoses';
import { instructionsFor } from './history-summary.prompts';
import {
  LLM_CLIENT,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import { withChart } from './note-writer';
import {
  CODES_INSTRUCTIONS,
  CODES_MAX_TOKENS,
  CODES_PROMPT_VERSION,
  CODES_PURPOSE,
  codesAnswer,
  noteText,
  PROBLEMS_MAX_TOKENS,
  PROBLEMS_PURPOSE,
  problemLine,
  problemsAnswer,
} from './problem-coding.prompts';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
  restoreOriginal,
} from '../../../shared/language-model/pseudonymizer.port';
import {
  type SuggestionRequester,
  SuggestionService,
} from './suggestion.service';
import { recordExport } from './export-trail';

export const DIAGNOSIS_PROPOSAL_CLOCK = Symbol('DIAGNOSIS_PROPOSAL_CLOCK');
/** AS-029. Whether the chain is the fake of the demonstration mode. */
export const ASSISTANT_DEMO = Symbol('ASSISTANT_DEMO');

/** AS-040. SigmAI's `NAMING_LIMIT_MS`: the physician is waiting on a button. */
export const READING_LIMIT_MS = 90_000;
/** D-245 §4. The clinic's frequency counts twelve months. */
const FREQUENCY_WINDOW_MS = 365 * 86_400_000;
const FROM_HISTORY = 10;
const FROM_FREQUENCY = 10;

/** The audit trail's name for what the overview reads (EN-047 reads the same). */
const RESOURCE_TYPE = 'assistant_diagnosis';
/** EN-122. The note of the attention sent, cleared, to a provider. */
const READING_RESOURCE_TYPE = 'assistant_diagnosis_reading';

export interface ProposalRequester {
  userId: string;
  /** Where the requester may read the history (`record:read`). */
  readSites: 'all' | readonly string[];
  /** Where the requester may write it (`record:write`). */
  writeSites: 'all' | readonly string[];
  ip?: string;
  userAgent?: string;
}

export interface ProblemView {
  id: string;
  problem: string;
  quote: string;
  section: string;
  candidates: (OfferedCode & { recorded: boolean })[];
  /** AS-267. The symptoms this diagnosis explains: its phrases, not codes. */
  symptoms: { problem: string; quote: string }[];
  /**
   * AS-463. «Subsecuente» when the note presents it as a known disease;
   * null leaves it to the chart (EN-184).
   */
  occurrence: 'SUBSEQUENT' | null;
  status: SuggestionStatus;
  /** The diagnosis it was accepted as, if it was. */
  diagnosisId: string | null;
  demo: boolean;
  /** AS-495. In ámbar, and why; null when sure. */
  doubt: ProblemDoubt | null;
  /** AS-495. Ruled out in the note: seen, never recorded. */
  withdrawn: boolean;
  /** AS-601. Not named by the note: suggested, with the sentences that back it. */
  suggested: boolean;
  support: { quote: string; section: string }[];
  /** AS-603. What a result of its tests says of it. */
  evidence: ResultEvidence | null;
  /** AS-603. The certainty the record is proposed with. */
  certainty: 'PRESUMPTIVE' | 'DEFINITIVE';
  /** AS-604. The ordered test that would confirm it. */
  confirmingTest: string | null;
}

export interface DiagnosisOverview {
  baseline: BaselineCode[];
  problems: ProblemView[];
  /** When the problems shown were read; null when nobody asked yet. */
  readAt: Date | null;
  /** AS-029. The demonstration mode is on: nothing here came from a model. */
  demo: boolean;
}

export interface ReadingResult extends DiagnosisOverview {
  /** AS-044. How many problems THIS reading proposed; 0 says so on screen. */
  found: number;
  /** How many problems the model named whose phrase is not in the note. */
  dropped: number;
}

/**
 * AS-027, AS-028, AS-035 to AS-041. The CIE-10 the assistant proposes in
 * Diagnósticos: the baseline with no model, and on demand the problems of
 * the note with their phrase and the codes the WHO catalogue has.
 *
 * Nothing is recorded here (P1): the diagnosis goes through its own route,
 * and accepting only links the proposal to it.
 */
@Injectable()
export class DiagnosisProposalService {
  private readonly logger = new Logger(DiagnosisProposalService.name);

  /** The attentions with a reading out right now (one API per clinic). */
  private readonly reading = new Set<string>();

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(CIE10_LOOKUP) private readonly catalogue: Cie10Lookup,
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    private readonly suggestions: SuggestionService,
    /**
     * EN-122 reads fail open (`record`); AS-621: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    @Inject(DIAGNOSIS_PROPOSAL_CLOCK) private readonly clock: () => Date,
    @Inject(ASSISTANT_DEMO) private readonly demo: boolean,
    private readonly charts: ChartContextService,
    @Inject(ORDERING_CONTEXT_READER) private readonly ordering: OrderingContextReader, // prettier-ignore
  ) {}

  /** AS-027, AS-036. What Diagnósticos shows on opening. A read of the history. */
  async overview(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<DiagnosisOverview> {
    const encounter = await this.encounterFor(encounterId, requester.readSites);
    const overview = await this.overviewOf(encounter, requester);
    await this.trail(encounter, requester);
    return overview;
  }

  /**
   * EN-047, EN-122. Every answer that carries the history — the overview, and
   * what accepting and discarding send back — leaves its read in the trail.
   */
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

  /**
   * AS-028, AS-035, AS-036, AS-039, AS-040. Reads the problems out of the
   * note and keeps them as proposals. On any failure nothing is kept and
   * nothing that was there is touched. One reading at a time per attention:
   * a second click while the first is out would pay for the same answer.
   */
  async read(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<ReadingResult> {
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
  ): Promise<ReadingResult> {
    const note = await this.context.consultationNote(encounter.id);
    if (!note || note.sections.length === 0)
      throw new AssistantNoteEmptyError();
    // AS-474, AS-567. The earlier diagnoses go after the note, marked as the
    // chart's, read at the attention's site only, as the draft reads them:
    // what leaves for a provider is not the requester's whole reach.
    // AS-545. The history summary of the draft, with its switch: read at the
    // attention's site, whatever the requester reads.
    // AS-602. The results of the tests, at the attention's site too; and
    // what the attention orders, for the test that would confirm (AS-604).
    const [earlier, summary, results, orderedCodes, exams] = await Promise.all([
      earlierDiagnoses({ context: this.context, catalogue: this.catalogue }, encounter, [encounter.siteId]), // prettier-ignore
      this.charts.summary(encounter),
      this.charts.orderResults(encounter),
      this.ordering.orderedCodes(encounter.id),
      this.ordering.orderableExams(),
    ]);

    const orderResults = orderResultsFor({ results, encounterId: encounter.id, today: clinicalDateOf(this.clock()) }); // prettier-ignore
    const ordered = exams.filter(({ code }) => orderedCodes.includes(code)).map(({ name }) => name); // prettier-ignore
    const chart = chartFacts({ ...EMPTY_CHART, diagnoses: earlier, summary, orderResults }); // prettier-ignore

    // EN-122. The note leaves for a provider: who asked is in the trail first.
    await recordExport(this.audit, {
      userId: requester.userId,
      // Revisión clínica I5: results of other attentions are the history too.
      resourceType: orderResults.some((each) => !each.thisAttention) ? `${READING_RESOURCE_TYPE}_with_history` : exportResourceOf(READING_RESOURCE_TYPE, chart), // prettier-ignore
      resourceId: encounter.id,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    // AS-040. The reading's own deadline, and the first failure stops the
    // calls still out: nobody pays for answers that will be thrown away.
    const stop = new AbortController();
    const signal = AbortSignal.any([
      AbortSignal.timeout(READING_LIMIT_MS),
      stop.signal,
    ]);
    const people = await this.context.people(encounter.id);
    const clear = async (text: string) => {
      const cleared = await this.pseudonymizer.pseudonymize(
        {
          text,
          subject: encounter.patientId,
          names: people.patient,
          staff: people.staff,
        },
        signal,
      );
      // AS-025 (P4). A national id, a phone, a mail or a chart number still
      // in the cleared text means the pseudonymizer missed it: fail closed.
      if (carriesAnIdentifier(cleared.cleared)) {
        throw new PseudonymizerFailedError('invalid-answer');
      }
      return cleared;
    };

    const cleared = await clear(withChart(noteText(note.sections), chart));
    const named = await this.llm.generate({
      tier: 'quality',
      purpose: PROBLEMS_PURPOSE,
      ...instructionsFor('problems', carriesSummary(chart)),
      prompt: cleared.cleared,
      answer: problemsAnswer,
      maxTokens: PROBLEMS_MAX_TOKENS,
      signal,
      encounterId: encounter.id,
    });
    if (named.runId === null) throw new AssistantProposalNotKeptError();

    const restore = (text: string) => restoreOriginal(text, cleared);
    // AS-601. What the note names, and apart what the assistant suggests.
    const fromNote = named.value.problems.filter((each) => each.suggested !== true); // prettier-ignore
    const backed = backedProblems({
      named: fromNote.map((each) => ({ ...each, codes: [] })),
      cleared: cleared.cleared,
      sections: note.sections,
      restore,
    });
    const suggested = suggestedProblems({
      // Revisión de código 12: a suggestion is never ruled out; four phrases at most.
      named: named.value.problems.filter((each) => each.suggested === true && each.ruledOut !== true).map((each) => ({ problem: each.problem, support: [each.quote, ...(each.support ?? []).slice(0, 3)] })), // prettier-ignore
      cleared: cleared.cleared,
      sections: note.sections,
      restore,
    });
    // AS-603, AS-604. What the model said of each problem, by its name.
    // The first one named so wins: a repeated name never overwrites it.
    const said = new Map<string, (typeof named.value.problems)[number]>();
    for (const each of named.value.problems) {
      const key = restore(each.problem).trim();
      if (!said.has(key)) said.set(key, each);
    }

    // AS-545. With the summary, a problem its own sentence does not name is
    // the summary's, not the note's.
    const withSummary = carriesSummary(chart);
    const read = [...backed.kept, ...backed.doubtful].filter((problem) => !withSummary || namedInItsQuote(problem)); // prettier-ignore

    // AS-495. What is sure and what is in ámbar are coded alike; AS-601,
    // the suggestions too.
    const toCode = [
      ...read.map((problem) => ({ ...problem, support: undefined as BackedSuggestionSupport })), // prettier-ignore
      ...suggested.kept.map((problem) => ({ ...problem, codes: [] as readonly string[], doubt: 'suggested' as const })), // prettier-ignore
    ];
    const coded = await Promise.all(
      toCode.map(async (problem) => {
        try {
          const line = await clear(problemLine(problem.problem));
          const answer = await this.llm.generate({
            tier: 'quality',
            purpose: CODES_PURPOSE,
            promptVersion: CODES_PROMPT_VERSION,
            system: CODES_INSTRUCTIONS,
            prompt: line.cleared,
            answer: codesAnswer,
            maxTokens: CODES_MAX_TOKENS,
            signal,
            encounterId: encounter.id,
          });
          return { problem, written: answer.value.codes.slice(0, PROPOSED) };
        } catch (error) {
          stop.abort();
          throw error;
        }
      }),
    );

    // AS-035. The barrier: only what the WHO catalogue has, in force today.
    const resolved = await this.catalogue.resolveWritten(
      coded.flatMap(({ written }) => written),
      encounter.clinicalDate,
    );
    let next = 0;
    // AS-267. No symptom coded apart from the diagnosis that explains it.
    const all = coded.map(({ problem, written }) => {
      // AS-369. The code the physician named by its title goes first.
      const candidates = namedFirst(
        // AS-474. In a follow-up, the code the chart already has.
        earlierFirst(dedupe(written.map(() => resolved[next++]).filter(isEntry)), earlier, problem.problem), // prettier-ignore
        // Revisión 6: what the physician said, never the model's label.
        problem.quote,
      ).slice(0, PROPOSED);
      const proposal: DiagnosisProposal = {
        problem: problem.problem,
        quote: problem.quote,
        section: problem.section,
        codes: candidates.map(({ code }) => code),
        candidates,
        demo: this.demo,
        doubt: problem.doubt ?? null,
        withdrawn: false,
        ...(problem.support
          ? { suggested: true, support: problem.support }
          : {}),
      };
      return proposal;
    });
    const withdrawn = backed.withdrawn.map((problem): DiagnosisProposal => ({ problem: problem.problem, quote: problem.quote, section: problem.section, codes: [], candidates: [], demo: this.demo, doubt: null, withdrawn: true })); // prettier-ignore
    // Revisión de código 1 (a diagnosis the model infers but gives as the
    // note's) is D-350 §7: today's behaviour (AS-028), so the author decides.
    const marked = all;
    const fromTheNote = marked.filter((each) => each.suggested !== true);
    // AS-601 (D-350 §1). Only while the note names no diagnosis.
    const suggestions = suggestionsFor([...fromTheNote, ...withdrawn], marked.filter((each) => each.suggested === true), writesImpression(note.sections)); // prettier-ignore
    // AS-495. The ámbar is not folded into a diagnosis (AS-267): each is its
    // own. Revisión clínica I3: nor are the note's symptoms folded into a
    // suggestion nobody confirmed; they keep their rows.
    const folded = withoutSymptoms(fromTheNote.filter((each) => !each.doubt));
    // AS-603, AS-604. What the results say of each, and the test that
    // would study it, only while no result speaks of it (revisión clínica G2).
    const judged = (proposal: DiagnosisProposal): DiagnosisProposal => {
      const model = said.get(proposal.problem);
      const about = [proposal.problem, proposal.quote, ...(proposal.support ?? []).map(({ quote }) => quote)]; // prettier-ignore
      const evidence = evidenceOf(model?.result ?? null, chart, orderResults, about); // prettier-ignore
      const asked = model?.confirmingTest ? restore(model.confirmingTest) : null; // prettier-ignore
      return { ...withEvidence(proposal, evidence), confirmingTest: evidence ? null : confirmingTestOf(asked, note.sections, ordered) }; // prettier-ignore
    };
    // D-350 §6 (revisión de código 11, revisión clínica I4): the presumptive
    // and the «en estudio» together, the one a result backs first.
    const ranked = suggestions.map(judged).sort((a, b) => Number(b.evidence?.verdict === 'confirms') - Number(a.evidence?.verdict === 'confirms')); // prettier-ignore
    const proposals = [
      ...ranked,
      ...[...folded, ...fromTheNote.filter((each) => each.doubt)].map(judged),
      ...withdrawn,
    ];

    // AS-039. Up to 90 s went by: the attention may have been signed or
    // closed meanwhile, in another tab. Nothing is kept on a closed one.
    await this.ownLiveEncounter(encounter.id, requester);
    if (proposals.length > 0) {
      await this.suggestions.propose(
        proposals.map((proposal) => ({
          encounterId: encounter.id,
          aiRunId: named.runId!,
          kind: 'diagnosis',
          proposal: { ...proposal },
          sources: [{ kind: 'chart', table: 'clinical_note', id: note.id }],
        })),
        writer(requester),
      );
    }

    // AS-041. Counts only: no problem, no phrase, no code reaches the log.
    this.logger.log(
      {
        assistant_problems: proposals.length,
        assistant_problems_without_quote: backed.dropped,
        assistant_problems_doubtful: backed.doubtful.length,
        assistant_problems_ruled_out: backed.withdrawn.length,
        // AS-605. Counts only.
        assistant_problems_suggested: suggestions.length,
        assistant_suggestions_dropped: suggested.dropped + marked.filter((each) => each.suggested === true).length - suggestions.length, // prettier-ignore
        assistant_results_sent: orderResults.length,
        assistant_results_cited: proposals.filter((each) => each.evidence).length, // prettier-ignore
        assistant_codes_written: coded.reduce((sum, each) => sum + each.written.length, 0), // prettier-ignore
        assistant_codes_shown: proposals.reduce((sum, each) => sum + each.codes.length, 0), // prettier-ignore
      },
      'assistant problems read',
    );

    return {
      ...(await this.overviewOf(encounter, requester)),
      found: proposals.length,
      dropped: backed.dropped + suggested.dropped,
    };
  }

  /**
   * AS-037. Links a proposal to the diagnosis the physician recorded FROM it:
   * of this attention, recorded after the proposal, and not already the
   * answer of another one — a code recorded before is not the proposal's
   * doing, and two proposals on one diagnosis would count it twice.
   */
  async accept(
    input: {
      encounterId: string;
      suggestionId: string;
      diagnosisId: string;
      /** AS-495. The physician's own tap on a problem in ámbar. */
      confirmed?: boolean;
    },
    requester: ProposalRequester,
  ): Promise<DiagnosisOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const proposal = await this.proposalOf(encounter.id, input.suggestionId, requester); // prettier-ignore
    // AS-495. Ruled out: never; in ámbar: only with its own tap.
    const read = proposal.proposal as unknown as DiagnosisProposal;
    if (read.withdrawn === true) throw new SuggestionInvalidError('withdrawn');
    if (read.doubt && input.confirmed !== true) throw new SuggestionInvalidError('confirmed'); // prettier-ignore
    const diagnosis = await this.context.diagnosisOf(
      encounter.id,
      input.diagnosisId,
    );
    const taken =
      (await this.suggestions.ofEncounter(encounter.id, writer(requester), 'diagnosis')) // prettier-ignore
        .some(
          (each) =>
            each.id !== proposal.id && each.record?.id === input.diagnosisId,
        );
    if (!diagnosis || diagnosis.recordedAt < proposal.proposedAt || taken) {
      throw new SuggestionDiagnosisMismatchError();
    }
    // AS-022. The store reads the code of the diagnosis itself, in the same
    // transaction that decides: nothing the caller says is the saved value.
    await this.suggestions.accept(
      { suggestionId: input.suggestionId, recordId: diagnosis.id },
      writer(requester),
    );
    await this.trail(encounter, requester);
    return this.overviewOf(encounter, requester);
  }

  /** AS-038. The physician says no to a proposal. */
  async discard(
    input: { encounterId: string; suggestionId: string },
    requester: ProposalRequester,
  ): Promise<DiagnosisOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    await this.proposalOf(encounter.id, input.suggestionId, requester);
    await this.suggestions.discard(input.suggestionId, writer(requester));
    await this.trail(encounter, requester);
    return this.overviewOf(encounter, requester);
  }

  /**
   * What the screen shows, read with the requester's `record:read` sites:
   * the history of AS-027 has the reach of EN-184's «subsecuente».
   */
  private async overviewOf(
    encounter: CodingEncounter,
    requester: ProposalRequester,
  ): Promise<DiagnosisOverview> {
    const reader = { userId: requester.userId, sites: requester.readSites };
    const since = new Date(this.clock().getTime() - FREQUENCY_WINDOW_MS);
    const [history, frequency, recorded, stored, current] = await Promise.all([
      this.context.patientHistory(encounter.patientId, encounter.id, requester.readSites, FROM_HISTORY), // prettier-ignore
      this.context.clinicFrequency(since, FROM_FREQUENCY),
      this.context.recordedCodes(encounter.id),
      this.suggestions.ofEncounter(encounter.id, reader, 'diagnosis'),
      // AS-603 (revisión clínica I2). A corrected or cancelled result no
      // longer backs anything: its evidence is not shown.
      this.charts.orderResults(encounter),
    ]);
    const currentResults = new Set(current.map(({ id }) => id));
    const codes = [...new Set([...history, ...frequency].map(({ code }) => code))]; // prettier-ignore
    const entries = await this.catalogue.resolveWritten(
      codes,
      encounter.clinicalDate,
    );
    const resolved = new Map(
      codes.flatMap((code, index) => {
        const entry = entries[index];
        return entry && entry.code === code ? [[code, entry] as const] : [];
      }),
    );
    // AS-028 (P2). The note may have changed since the reading: a proposal
    // whose sentence it no longer says is not shown.
    const sections = (await this.context.consultationNote(encounter.id))?.sections ?? []; // prettier-ignore
    const shown = currentReading(stored).filter((suggestion) => {
      const { quote, doubt, withdrawn } = suggestion.proposal as { quote?: unknown; doubt?: unknown; withdrawn?: unknown }; // prettier-ignore
      // AS-495. In ámbar or ruled out: shown while its sentence is there.
      const sure = !doubt && withdrawn !== true;
      return typeof quote === 'string' && (sure ? locateQuote(quote, sections) : locateSentence(quote, sections)) !== null; // prettier-ignore
    });
    const taken = new Set(recorded);

    return {
      baseline: baselineOf({ history, frequency, recorded, resolved }),
      problems: shown.map((suggestion) => problemView(suggestion, taken, sections, currentResults)), // prettier-ignore
      readAt: shown[0]?.proposedAt ?? null,
      demo: this.demo,
    };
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

  /** AS-039 (M-02). Its own professional, where they write, while it is live. */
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

  /** The proposal, only when it is a diagnosis of this attention. */
  private async proposalOf(
    encounterId: string,
    suggestionId: string,
    requester: ProposalRequester,
  ): Promise<SuggestionView> {
    const stored = await this.suggestions.ofEncounter(
      encounterId,
      writer(requester),
      'diagnosis',
    );
    const found = stored.find((each) => each.id === suggestionId);
    if (!found) throw new SuggestionNotFoundError();
    return found;
  }
}

/** Who decides, with the sites where they write the history (AS-039). */
function writer(requester: ProposalRequester): SuggestionRequester {
  return { userId: requester.userId, sites: requester.writeSites };
}

function isEntry<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function dedupe(entries: readonly OfferedCode[]): OfferedCode[] {
  const seen = new Set<string>();
  return entries.filter(
    (entry) => !seen.has(entry.code) && Boolean(seen.add(entry.code)),
  );
}

function problemView(
  suggestion: SuggestionView,
  recorded: ReadonlySet<string>,
  sections: readonly { key: string; text: string }[],
  currentResults: ReadonlySet<string>,
): ProblemView {
  const proposal = suggestion.proposal as unknown as DiagnosisProposal;
  return {
    id: suggestion.id,
    problem: proposal.problem,
    quote: proposal.quote,
    section: proposal.section,
    candidates: proposal.candidates.map((candidate) => ({
      ...candidate,
      recorded: recorded.has(candidate.code),
    })),
    symptoms: proposal.symptoms ?? [],
    occurrence: followUpOccurrence({ problem: proposal.problem, quote: proposal.quote, sections }), // prettier-ignore
    status: suggestion.status,
    diagnosisId:
      suggestion.record?.kind === 'encounter_diagnosis'
        ? suggestion.record.id
        : null,
    demo: proposal.demo,
    doubt: proposal.doubt ?? null,
    withdrawn: proposal.withdrawn === true,
    suggested: proposal.suggested === true,
    support: proposal.support ?? [],
    evidence: proposal.evidence && (proposal.evidence.resultId === undefined || currentResults.has(proposal.evidence.resultId)) ? { line: proposal.evidence.line, verdict: proposal.evidence.verdict } : null, // prettier-ignore
    certainty: proposal.certainty ?? 'PRESUMPTIVE',
    confirmingTest: proposal.confirmingTest ?? null,
  };
}

type BackedSuggestionSupport = { quote: string; section: string }[] | undefined;
