import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  ALLERGY_ABSENCE_READER,
  type AllergyAbsenceReader,
} from '../../../shared/clinical/allergy-absence.port';
import {
  CHART_BACKGROUND_READER,
  type ChartBackgroundReader,
  type ChartRecordKind,
} from '../../../shared/clinical/chart-background.port';
import {
  acceptsNewContent,
  CODING_CONTEXT_READER,
  type CodingContextReader,
  type CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import {
  PRESCRIBING_CONTEXT_READER,
  type PrescribingContextReader,
} from '../../../shared/clinical/prescribing-context.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import {
  SURVIVING_CHART_ALLERGY_READER,
  type SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import {
  SuggestionChartMismatchError,
  SuggestionInvalidError,
  SuggestionNotFoundError,
} from '../domain/assistant.errors';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import {
  currentChartReadings,
  heldAlready,
  joinedDoubt,
  scopeOf,
  shownChart,
  speakerAt,
  withPreparation,
  type ChartDoubt,
  type ChartNow,
  type ChartProposal,
  type ChartProposalView,
  type ChartScope,
} from '../domain/chart-background';
import type { Speaker } from '../../../shared/listening/transcript';
import { foldText } from '../domain/problem-coding';
import type { Lexicon } from '../domain/lexicon';
import type { UnheardStretch } from '../../../shared/listening/transcript';
import type { SuggestionKind, SuggestionView } from '../domain/suggestion';

import { whileAuthorized } from '../../../shared/language-model/authorized-llm';
import { readChart } from './chart-reader';
import { recordExport } from '../../../shared/language-model/export-trail';
import {
  LISTENING_CONVERSATION,
  PREPARATION_LISTENING_CONVERSATION,
  type ListeningConversation,
} from '../../../shared/listening/conversation.port';
import type {
  ChartOverview,
  ChartProposalOnScreen,
} from './chart-proposal.types';
import {
  LLM_CLIENT,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../../shared/language-model/pseudonymizer.port';
import {
  type SuggestionRequester,
  SuggestionService,
} from './suggestion.service';
import { AssistantTranscriptNotSettledError } from '../../../shared/domain/errors/transcript-reading.errors';
import { type TranscriptLine } from '../../../shared/listening/marked-lines';
import { ASSISTANT_DEMO } from '../../../shared/config/assistant-demo';

/** AS-623. How long the preparation's chart reading is waited for. */
export const PREPARATION_CHART_LIMIT_MS = 90_000;

/** The trail's names (EN-122): the chart read with the proposals. */
const RESOURCE_TYPE = 'assistant_chart';
/** AS-622. The conversation sent to a provider to read the chart. */
const EXPORT_RESOURCE_TYPE = 'assistant_chart_reading';

/** AS-260. The kinds of a proposal of the chart, and the record each becomes. */
const CHART_KINDS = {
  'chart-allergy': 'allergy',
  'chart-no-allergy': 'absence',
  'chart-history': 'history',
} as const satisfies Partial<Record<SuggestionKind, ChartRecordKind>>;

type ChartKind = keyof typeof CHART_KINDS;

const isChartKind = (kind: SuggestionKind): kind is ChartKind =>
  Object.hasOwn(CHART_KINDS, kind);

export interface ChartRequester {
  userId: string;
  /** Where the requester may write the history (`record:write`). */
  writeSites: 'all' | readonly string[];
  ip?: string;
  userAgent?: string;
}

/**
 * AS-260 to AS-265. What the conversation said of the patient's chart,
 * proposed as its records: read after each draft, shown in Antecedentes, and
 * linked once the physician records it by the chart's own route. Nothing is
 * recorded here (P1).
 */
@Injectable()
export class ChartProposalService {
  private readonly logger = new Logger(ChartProposalService.name);

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(CHART_BACKGROUND_READER) private readonly chart: ChartBackgroundReader, // prettier-ignore
    @Inject(PRESCRIBING_CONTEXT_READER) private readonly prescribing: PrescribingContextReader, // prettier-ignore
    @Inject(SURVIVING_CHART_ALLERGY_READER) private readonly allergies: SurvivingChartAllergyReader, // prettier-ignore
    @Inject(ALLERGY_ABSENCE_READER) private readonly absences: AllergyAbsenceReader, // prettier-ignore
    // AS-596. One conversation: the turns, with the switch on.
    @Inject(LISTENING_CONVERSATION)
    private readonly transcripts: ListeningConversation,
    // AS-623. The preparation's, read apart and never mixed with the above.
    @Inject(PREPARATION_LISTENING_CONVERSATION)
    private readonly preparationTranscripts: ListeningConversation,
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    private readonly suggestions: SuggestionService,
    /**
     * EN-122 reads fail open (`record`); AS-622: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    @Inject(ASSISTANT_DEMO) private readonly demo: boolean,
    @Inject(RECORDING_AUTHORIZATION)
    private readonly recording: RecordingAuthorization,
  ) {}

  /**
   * AS-260. Reads the chart out of the stretch a draft was written from, in
   * the name of who asked for the draft. A failure is logged with its code
   * and never reaches the draft (the caller does not wait on it failing).
   */
  async readFrom(input: {
    encounter: CodingEncounter;
    lines: readonly TranscriptLine[];
    /** AS-661. The stretches not heard within those lines: the draft's. */
    unheard: readonly UnheardStretch[];
    requestedBy: string;
    lexicon: Lexicon | null;
    signal?: AbortSignal;
  }): Promise<number> {
    return this.readInto({ ...input, scope: 'CONSULTATION' });
  }

  /**
   * AS-623. The preparation's conversation —and only it— read into the
   * chart's proposals, by whoever prepares at a site of theirs. Without
   * lines, nothing leaves and the model is not called.
   */
  async readPreparation(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<number> {
    const encounter = await this.liveEncounter(encounterId, requester);
    // AS-648. Listening, or its transcript still on the way: proposed once it settles.
    if (await this.preparationTranscripts.settling(encounter.id)) throw new AssistantTranscriptNotSettledError(); // prettier-ignore
    const lines = (
      await this.preparationTranscripts.transcript(encounter.id)
    ).filter((line) => line.text.trim() !== '');
    if (lines.length === 0) return 0;
    return this.readInto({
      encounter,
      lines,
      // AS-661. The preparation's own stretches not heard.
      unheard: await this.preparationTranscripts.unheard(encounter.id),
      requestedBy: requester.userId,
      // The physician's lexicon is the note's; the preparation has none.
      lexicon: null,
      scope: 'PREPARATION',
      signal: AbortSignal.timeout(PREPARATION_CHART_LIMIT_MS),
    });
  }

  private async readInto(input: {
    encounter: CodingEncounter;
    lines: readonly TranscriptLine[];
    unheard: readonly UnheardStretch[];
    requestedBy: string;
    lexicon: Lexicon | null;
    signal?: AbortSignal;
    scope: ChartScope;
  }): Promise<number> {
    const patientId = input.encounter.patientId;
    // AS-573 (AS-169). Read after the draft, up to a minute later: revoked
    // meanwhile, the conversation does not leave, and it is asked again
    // right before the model.
    if (!(await this.recording.isAuthorized(patientId))) {
      throw new AssistantRecordingNotAuthorizedError();
    }
    // AS-622 (D-371 §1). Its own EXPORT, though the draft's went first: each
    // sending to a provider, its row. Refused, nothing leaves.
    await recordExport(this.audit, {
      userId: input.requestedBy,
      resourceType: EXPORT_RESOURCE_TYPE,
      resourceId: input.encounter.id,
    });
    const people = await this.context.people(input.encounter.id);
    const read = await readChart(
      { pseudonymizer: this.pseudonymizer, llm: whileAuthorized(this.llm, this.recording, patientId), lexicon: input.lexicon }, // prettier-ignore
      {
        subject: patientId,
        names: people.patient,
        staff: people.staff,
        lines: input.lines,
        // AS-661. What the pass did not hear, marked for the model.
        unheard: input.unheard,
        encounterId: input.encounter.id,
        signal: input.signal,
      },
    );
    // AS-497. What is sure, what is in ámbar and what is denied: all seen.
    const all = [...read.kept, ...read.doubtful, ...read.withdrawn];
    if (read.runId === null || all.length === 0) return 0;
    const runId = read.runId;
    // AS-510. What the chart has, or this attention accepted, is written
    // marked `held`: never shown nor counted, and still this reading's, so
    // the reading replaces the one before it (revisión clínica I3).
    const stored = await this.suggestions.ofEncounter(input.encounter.id, { userId: input.requestedBy, sites: 'all' }); // prettier-ignore
    const now = await this.chartNow(input.encounter, stored.filter((each) => isChartKind(each.kind))); // prettier-ignore
    const held = all.map((proposal) => heldAlready(proposal, now));
    const fresh = held.filter((each) => !each).length;
    const kept = await Promise.all(
      all.map((proposal) => this.withConcept(proposal, input.encounter)),
    );
    await this.suggestions.propose(
      kept.map((proposal, at) => ({
        encounterId: input.encounter.id,
        aiRunId: runId,
        kind: proposal.kind,
        // AS-665. The stretches this reading did not hear, kept with it.
        proposal: { ...proposal, demo: this.demo, ...(held[at] ? { held: true } : {}), ...(input.scope === 'PREPARATION' ? { scope: 'PREPARATION' } : {}), ...(input.unheard.length > 0 ? { unheard: input.unheard.map(({ startMs, endMs }) => ({ startMs, endMs })) } : {}) }, // prettier-ignore
        sources: [{ kind: 'transcript' as const, fromMs: proposal.fromMs, toMs: proposal.toMs }], // prettier-ignore
      })),
      { userId: input.requestedBy, sites: 'all' },
    );
    // AS-262. Counts only: no allergy, no history reaches the log.
    this.logger.log(
      {
        encounter_id: input.encounter.id,
        assistant_chart_proposed: read.kept.length,
        assistant_chart_doubtful: read.doubtful.length,
        assistant_chart_withdrawn: read.withdrawn.length,
        assistant_chart_dropped: read.dropped,
        assistant_chart_held_already: all.length - fresh,
        assistant_chart_scope: input.scope,
      },
      'assistant chart read',
    );
    // The screen reads again: this reading replaced the one before.
    return all.length;
  }

  /**
   * EN-084, PR-064. An allergy to a medicine of the cuadro carries its
   * concept, so the receta checks it; only the medicine whose name IS the
   * substance, never a near one. Any failure leaves it as text.
   */
  private async withConcept(
    proposal: ChartProposal,
    encounter: CodingEncounter,
  ): Promise<ChartProposal> {
    if (proposal.kind !== 'chart-allergy' || proposal.withdrawn)
      return proposal;
    try {
      const found = await this.prescribing.searchCnmb(proposal.substance, encounter.clinicalDate, 3); // prettier-ignore
      const same = found.find(
        (medicine) =>
          foldText(medicine.display) === foldText(proposal.substance),
      );
      return { ...proposal, substanceConceptId: same?.conceptId ?? null };
    } catch {
      return { ...proposal, substanceConceptId: null };
    }
  }

  /** AS-263. What Antecedentes shows. A read of the history. */
  async overview(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.ownEncounter(encounterId, requester);
    const overview = await this.overviewOf(encounter, requester);
    await this.trail(encounter, requester);
    return overview;
  }

  /**
   * AS-265. Links a shown proposal to the record the physician just made by
   * the chart's own route: of this patient, of the proposal's class, by
   * whoever accepts and after it was proposed. The store compares what was
   * recorded with what was proposed (AS-022).
   *
   * AS-497. A denied one, or «sin alergias» not backed, is never linked; one
   * in ámbar only with the physician's own confirmation.
   */
  async accept(
    input: {
      encounterId: string;
      suggestionId: string;
      recordId: string;
      /** AS-497. The physician's own tap on a proposal in ámbar. */
      confirmed?: boolean;
    },
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    await this.link(encounter, input, requester, null);
    return this.overviewOf(encounter, requester);
  }

  /**
   * AS-625. AS-265 from the preparation: whoever prepares at a site of theirs,
   * not only the attention's professional; only a proposal of the
   * preparation's reading.
   */
  async acceptPreparation(
    input: {
      encounterId: string;
      suggestionId: string;
      recordId: string;
      confirmed?: boolean;
    },
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.liveEncounter(input.encounterId, requester);
    await this.link(encounter, input, requester, 'PREPARATION');
    return this.preparationOf(encounter, requester);
  }

  /** AS-625. Discards a proposal of the preparation's reading. */
  async discardPreparation(
    input: { encounterId: string; suggestionId: string },
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.liveEncounter(input.encounterId, requester);
    const { preparation } = await this.shownBoth(encounter, requester);
    const view = preparation.find((each) => each.id === input.suggestionId);
    if (!view) throw new SuggestionNotFoundError();
    await this.suggestions.discard(view.id, writer(requester));
    await this.trail(encounter, requester);
    return this.preparationOf(encounter, requester);
  }

  /** AS-624. What the preparation's reading proposes, with who said each line. */
  async preparationOverview(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.encounterAt(encounterId, requester);
    const overview = await this.preparationOf(encounter, requester);
    await this.trail(encounter, requester);
    return overview;
  }

  /**
   * AS-629 (D-394). What the preparation heard of allergies and nobody
   * decided, for whoever prescribes: no `assistant:use`, not the attention's
   * professional; the requester's sites are those where they write the
   * record. A read of the history.
   */
  async preparationAllergies(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.encounterAt(encounterId, requester);
    const overview = await this.preparationAllergiesOf(encounter, requester);
    await this.trail(encounter, requester);
    return overview;
  }

  /** AS-630. AS-625's link, for an allergy proposal of the preparation only. */
  async acceptPreparationAllergy(
    input: {
      encounterId: string;
      suggestionId: string;
      recordId: string;
      confirmed?: boolean;
    },
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.liveEncounter(input.encounterId, requester);
    const pending = await this.pendingOf(encounter, input.suggestionId, requester, 'PREPARATION'); // prettier-ignore
    if (!isAllergyKind(pending.kind)) throw new SuggestionNotFoundError();
    await this.link(encounter, input, requester, 'PREPARATION');
    return this.preparationAllergiesOf(encounter, requester);
  }

  /** AS-630. AS-625's discard, for an allergy proposal of the preparation only. */
  async discardPreparationAllergy(
    input: { encounterId: string; suggestionId: string },
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.liveEncounter(input.encounterId, requester);
    const { proposals } = await this.preparationAllergiesOf(encounter, requester); // prettier-ignore
    const view = proposals.find((each) => each.id === input.suggestionId);
    if (!view) throw new SuggestionNotFoundError();
    await this.suggestions.discard(view.id, writer(requester));
    await this.trail(encounter, requester);
    return this.preparationAllergiesOf(encounter, requester);
  }

  /** AS-629. The preparation's reading, its allergy proposals alone. */
  private async preparationAllergiesOf(
    encounter: CodingEncounter,
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const { proposals, ...rest } = await this.preparationOf(encounter, requester); // prettier-ignore
    return { ...rest, proposals: proposals.filter((each) => isAllergyKind(each.kind)) }; // prettier-ignore
  }

  /** AS-265, AS-625. The proposal linked to the record just made, or refused. */
  private async link(
    encounter: CodingEncounter,
    input: {
      suggestionId: string;
      recordId: string;
      confirmed?: boolean;
    },
    requester: ChartRequester,
    only: ChartScope | null,
  ): Promise<void> {
    // The record is made first, so the chart already has it: the proposal is
    // looked for among the undecided of the reading, not among those shown.
    const suggestion = await this.pendingOf(encounter, input.suggestionId, requester, only); // prettier-ignore
    const proposal = suggestion.proposal as Partial<Record<'withdrawn' | 'registrable' | 'doubt', unknown>>; // prettier-ignore
    if (proposal.withdrawn === true) throw new SuggestionInvalidError('withdrawn'); // prettier-ignore
    if (proposal.registrable === false) throw new SuggestionInvalidError('not-registrable'); // prettier-ignore
    // AS-676. A consultation proposal joined with the preparation's keeps the
    // stronger doubt on screen, so it is the one accepting asks about.
    const doubt = only === null ? await this.joinedDoubtOf(encounter, suggestion, requester) : proposal.doubt; // prettier-ignore
    if (typeof doubt === 'string' && input.confirmed !== true) throw new SuggestionInvalidError('confirmed'); // prettier-ignore
    // AS-264. «Sin alergias» never over an active allergy.
    if (
      suggestion.kind === 'chart-no-allergy' &&
      (await this.allergies.activeForSurvivorOf(encounter.patientId)).length > 0
    ) {
      throw new SuggestionChartMismatchError();
    }
    const record = await this.chart.record(
      CHART_KINDS[suggestion.kind as ChartKind],
      input.recordId,
    );
    // D-169.2. The screen records on the chart that absorbed this one.
    const charts = [encounter.patientId, await this.chart.survivorOf(encounter.patientId)]; // prettier-ignore
    if (
      !record ||
      record.withdrawn ||
      !charts.includes(record.patientId) ||
      record.authorId !== requester.userId ||
      record.recordedAt < suggestion.proposedAt
    ) {
      throw new SuggestionChartMismatchError();
    }
    await this.suggestions.accept(
      { suggestionId: suggestion.id, recordId: input.recordId },
      writer(requester),
    );
    await this.trail(encounter, requester);
  }

  /** AS-265 (AS-038). The physician does not want this one. */
  async discard(
    input: { encounterId: string; suggestionId: string },
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const { suggestion } = await this.shownOf(encounter, input.suggestionId, requester); // prettier-ignore
    await this.suggestions.discard(suggestion.id, writer(requester));
    await this.trail(encounter, requester);
    return this.overviewOf(encounter, requester);
  }

  /**
   * AS-263, AS-264, AS-626. The current readings against the chart as it is
   * now: the consultation's, and the preparation's not also proposed there.
   */
  private async overviewOf(
    encounter: CodingEncounter,
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const { consultation, preparation, unheard, voiceless } = await this.shownBoth(encounter, requester); // prettier-ignore
    return {
      proposals: withPreparation(consultation, preparation),
      demo: this.demo,
      unheard,
      voiceless,
    };
  }

  /** AS-624. The preparation's reading alone. */
  private async preparationOf(
    encounter: CodingEncounter,
    requester: ChartRequester,
  ): Promise<ChartOverview> {
    const { preparation, unheard, voiceless } = await this.shownBoth(encounter, requester); // prettier-ignore
    return { proposals: preparation, demo: this.demo, unheard, voiceless };
  }

  /** Each listening's current reading, as its own transcript backs it. */
  private async shownBoth(
    encounter: CodingEncounter,
    requester: ChartRequester,
  ): Promise<
    Record<'consultation' | 'preparation', ChartProposalOnScreen[]> & {
      unheard: ChartOverview['unheard'];
      voiceless: ChartOverview['voiceless'];
    }
  > {
    const [
      stored,
      transcript,
      preparation,
      unheard,
      preparationUnheard,
      settled,
      preparationSettled,
    ] = await Promise.all([
      this.chartSuggestions(encounter, requester),
      this.transcripts.transcript(encounter.id),
      this.preparationTranscripts.transcript(encounter.id),
      // AS-665. Each listening's stretches not heard, read or not, proposed or not.
      this.transcripts.unheard(encounter.id),
      this.preparationTranscripts.unheard(encounter.id),
      // AS-674. Settled on the listening's own transcript: without voices.
      this.transcripts.settled(encounter.id),
      this.preparationTranscripts.settled(encounter.id),
    ]);
    const now = await this.chartNow(encounter, stored);
    // AS-497. Setting aside a denied one says nothing of a later reading
    // that hears it affirmed: that one is still offered.
    // A ✕ in Signos sets aside the preparation's proposal only: whoever
    // prepares does not silence what the consultation hears again.
    const discardedIn = (scope: ChartScope) =>
      stored.flatMap((each) =>
        each.status === 'DISCARDED' &&
        scopeOf(each) === scope &&
        typeof each.proposal.text === 'string' &&
        each.proposal.withdrawn !== true
          ? [each.proposal.text]
          : [],
      );
    const current = currentChartReadings(stored);
    const shown = (
      scope: ChartScope,
      lines: readonly TranscriptLine[],
    ): ChartProposalOnScreen[] =>
      shownChart(current.filter((each) => scopeOf(each) === scope), discardedIn(scope), now, lines) // prettier-ignore
        .map((view) => ({ ...view, scope, speaker: speakerAt<Speaker>(view, lines) })); // prettier-ignore
    return {
      consultation: shown('CONSULTATION', transcript),
      preparation: shown('PREPARATION', preparation),
      unheard: { consultation: unheard, preparation: preparationUnheard },
      voiceless: {
        consultation: settled === 'listening',
        preparation: preparationSettled === 'listening',
      },
    };
  }

  /**
   * AS-263, AS-510. The chart as it is now —the surviving one, D-169.2— and
   * what this attention accepted, as it was proposed.
   */
  private async chartNow(
    encounter: CodingEncounter,
    stored: readonly SuggestionView[],
  ): Promise<ChartNow> {
    const chart = await this.chart.survivorOf(encounter.patientId);
    const [allergies, absence, history] = await Promise.all([
      this.allergies.activeForSurvivorOf(encounter.patientId),
      this.absences.standingAbsenceFor(chart),
      this.chart.activeHistory(chart),
    ]);
    return {
      allergies: allergies.map((each) => each.substanceText),
      absence: absence !== null,
      history,
      accepted: stored.flatMap((each) =>
        each.status === 'ACCEPTED' || each.status === 'ACCEPTED_WITH_CHANGES'
          ? [each.proposal as unknown as ChartProposal]
          : [],
      ),
    };
  }

  /** AS-676. The doubt of a consultation proposal after joining the preparation's. */
  private async joinedDoubtOf(
    encounter: CodingEncounter,
    suggestion: SuggestionView,
    requester: ChartRequester,
  ): Promise<ChartDoubt | null> {
    if (scopeOf(suggestion) !== 'CONSULTATION') {
      return (suggestion.proposal as { doubt?: ChartDoubt }).doubt ?? null;
    }
    const preparation =
      currentChartReadings(await this.chartSuggestions(encounter, requester)) // prettier-ignore
        .filter(
          (each) =>
            scopeOf(each) === 'PREPARATION' && each.status === 'PROPOSED',
        ) // prettier-ignore
        .map((each) => each.proposal as unknown as ChartProposalView);
    return joinedDoubt(suggestion.proposal as unknown as ChartProposalView, preparation); // prettier-ignore
  }

  /** The proposal by its id, only when the screen shows it now. */
  private async shownOf(
    encounter: CodingEncounter,
    suggestionId: string,
    requester: ChartRequester,
  ): Promise<{ suggestion: SuggestionView; view: ChartProposalView }> {
    const { proposals } = await this.overviewOf(encounter, requester);
    const view = proposals.find((each) => each.id === suggestionId);
    const suggestion = view
      ? (await this.chartSuggestions(encounter, requester)).find((each) => each.id === suggestionId) // prettier-ignore
      : undefined;
    if (!view || !suggestion) throw new SuggestionNotFoundError();
    return { suggestion, view };
  }

  /** AS-265, AS-625. An undecided proposal of a current reading, by its id. */
  private async pendingOf(
    encounter: CodingEncounter,
    suggestionId: string,
    requester: ChartRequester,
    only: ChartScope | null,
  ): Promise<SuggestionView> {
    const stored = await this.chartSuggestions(encounter, requester);
    const found = currentChartReadings(stored).find((each) => each.id === suggestionId); // prettier-ignore
    if (
      !found ||
      found.status !== 'PROPOSED' ||
      (only !== null && scopeOf(found) !== only)
    ) {
      // prettier-ignore
      throw new SuggestionNotFoundError();
    }
    return found;
  }

  private async chartSuggestions(
    encounter: CodingEncounter,
    requester: ChartRequester,
  ): Promise<SuggestionView[]> {
    const all = await this.suggestions.ofEncounter(encounter.id, writer(requester)); // prettier-ignore
    return all.filter((each) => isChartKind(each.kind));
  }

  private async trail(
    encounter: CodingEncounter,
    requester: ChartRequester,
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

  /** AS-263 (AS-039, EN-121). Its own professional, where they write. */
  private async ownEncounter(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.context.encounter(encounterId, requester.writeSites); // prettier-ignore
    if (!encounter) throw new AssistantEncounterNotFoundError();
    if (encounter.practitionerUserId !== requester.userId) {
      throw new AssistantNotEncounterOwnerError();
    }
    return encounter;
  }

  /** AS-623, AS-624. At a site of the requester's; whose it is does not matter. */
  private async encounterAt(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.context.encounter(encounterId, requester.writeSites); // prettier-ignore
    if (!encounter) throw new AssistantEncounterNotFoundError();
    return encounter;
  }

  /** AS-623, AS-625. And still taking new clinical content. */
  private async liveEncounter(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.encounterAt(encounterId, requester);
    if (!acceptsNewContent(encounter.status)) {
      throw new AssistantEncounterClosedError();
    }
    return encounter;
  }

  /** AS-265. And the attention still takes new clinical content. */
  private async ownLiveEncounter(
    encounterId: string,
    requester: ChartRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.ownEncounter(encounterId, requester);
    if (!acceptsNewContent(encounter.status)) {
      throw new AssistantEncounterClosedError();
    }
    return encounter;
  }
}

/** AS-629. An allergy or «sin alergias», never a history entry. */
function isAllergyKind(kind: string): boolean {
  return kind === 'chart-allergy' || kind === 'chart-no-allergy';
}

function writer(requester: ChartRequester): SuggestionRequester {
  return { userId: requester.userId, sites: requester.writeSites };
}
