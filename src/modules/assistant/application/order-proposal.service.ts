import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  acceptsNewContent,
  CODING_CONTEXT_READER,
  type CodingContextReader,
  type CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import {
  ORDERING_CONTEXT_READER,
  type OrderableExam,
  type OrderingContextReader,
} from '../../../shared/clinical/ordering-context.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import {
  AssistantNoteEmptyError,
  AssistantProposalNotKeptError,
  AssistantReadingInProgressError,
  PseudonymizerFailedError,
  SuggestionAlreadyDecidedError,
  SuggestionInvalidError,
  SuggestionNotFoundError,
  SuggestionOrderMismatchError,
} from '../domain/assistant.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import {
  readCertificate,
  type SaidCertificate,
} from '../domain/certificate-reading';
import {
  backedExams,
  blockOf,
  offeredCandidates,
  ofTheSpecimenSaid,
  shownText,
  spokenIn,
  stillAsked,
  stillSaid,
  type ExamDoubt,
  type CandidateBlock,
  type ExamCandidate,
  type ExamOrigin,
  type NamedSpan,
  type OrderProposal,
  type SpokenSegment,
} from '../domain/order-reading';
import { carriesAnIdentifier, currentReading } from '../domain/problem-coding';
import type {
  SuggestionSource,
  SuggestionStatus,
  SuggestionView,
} from '../domain/suggestion';

import { type ProposalRequester } from './diagnosis-proposal.service';
import { whileAuthorized } from '../../../shared/language-model/authorized-llm';
import {
  LISTENING_CONVERSATION,
  type ListeningConversation,
} from '../../../shared/listening/conversation.port';
import {
  LLM_CLIENT,
  withContext,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import {
  catalogueContext,
  consultationText,
  EXAMS_INSTRUCTIONS,
  EXAMS_MAX_TOKENS,
  EXAMS_PROMPT_VERSION,
  EXAMS_PURPOSE,
  examsAnswer,
  MOST_EXAMS,
} from './order-reading.prompts';
import { withUnheard } from '../../../shared/language-model/placeholder-rule.prompts';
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
import { AssistantTranscriptNotSettledError } from '../../../shared/domain/errors/transcript-reading.errors';
import { ASSISTANT_DEMO } from '../../../shared/config/assistant-demo';

/** AS-112. The same deadline as the other readings: a physician is waiting. */
export const ORDER_READING_LIMIT_MS = 90_000;

/** The trail's names: what is read, and the text sent cleared (EN-122). */
const RESOURCE_TYPE = 'assistant_orders';
const READING_RESOURCE_TYPE = 'assistant_orders_reading';

export interface ExamCandidateView extends ExamCandidate {
  /** AS-106. Why it cannot be accepted now, or null. */
  block: CandidateBlock | null;
}

export interface ExamLineView {
  id: string;
  /** AS-492. In ámbar, and why; null when sure. */
  doubt: ExamDoubt | null;
  /** AS-492. Said not to be asked for: seen, never linked. */
  withdrawn: boolean;
  /** AS-492 (G2). What was said right after, when it makes it ámbar. */
  after: string | null;
  quote: string;
  origin: ExamOrigin;
  /** AS-115. Where the physician named the exam in `quote`. */
  named: NamedSpan | null;
  candidates: ExamCandidateView[];
  status: SuggestionStatus;
  /** The order it went to, once linked. */
  serviceOrderId: string | null;
  /** The code it was accepted as, once linked. */
  acceptedCode: string | null;
  demo: boolean;
}

export interface OrdersOverview {
  lines: ExamLineView[];
  readAt: Date | null;
  demo: boolean;
}

export interface OrdersReadingResult extends OrdersOverview {
  found: number;
  dropped: number;
}

/**
 * AS-103 to AS-113. The exams the assistant proposes in Exámenes: what the
 * note and the conversation ask for, each with up to five exams of the
 * clinic's catalogue. Nothing here writes an order (P1, AS-108): the
 * physician adds the one chosen to the draft through the order's own route.
 */
@Injectable()
export class OrderProposalService {
  private readonly logger = new Logger(OrderProposalService.name);
  private readonly reading = new Set<string>();

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(ORDERING_CONTEXT_READER) private readonly ordering: OrderingContextReader, // prettier-ignore
    // AS-596. One conversation: the turns, with the switch on.
    @Inject(LISTENING_CONVERSATION)
    private readonly listening: ListeningConversation,
    @Inject(RECORDING_AUTHORIZATION) private readonly recording: RecordingAuthorization, // prettier-ignore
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

  /** AS-106, AS-111. What Exámenes shows: resolved again, now. */
  async overview(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<OrdersOverview> {
    const encounter = await this.encounterFor(encounterId, requester.readSites);
    const overview = await this.overviewOf(encounter, requester);
    await this.trail(encounter, requester);
    return overview;
  }

  /**
   * AS-299. The certificate said in the conversation, read by rules and no
   * model. Only the attention's professional sees what the transcript says
   * (AS-056): anyone else gets null.
   */
  async certificate(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<SaidCertificate | null> {
    const encounter = await this.encounterFor(encounterId, requester.readSites);
    await this.trail(encounter, requester);
    if (encounter.practitionerUserId !== requester.userId) return null;
    return readCertificate(await this.listening.transcript(encounter.id));
  }

  /** AS-103 to AS-107, AS-112, AS-113. Reads the exams out of the consultation. */
  async read(
    encounterId: string,
    requester: ProposalRequester,
  ): Promise<OrdersReadingResult> {
    const encounter = await this.ownLiveEncounter(encounterId, requester);
    if (this.reading.has(encounter.id)) {
      throw new AssistantReadingInProgressError();
    }
    this.reading.add(encounter.id);
    try {
      return await this.readConsultation(encounter, requester);
    } finally {
      this.reading.delete(encounter.id);
    }
  }

  private async readConsultation(
    encounter: CodingEncounter,
    requester: ProposalRequester,
  ): Promise<OrdersReadingResult> {
    const [note, transcript] = await Promise.all([
      this.context.consultationNote(encounter.id),
      this.conversationOf(encounter),
    ]);
    const sections = note?.sections ?? [];
    const spoken = transcript.filter((each) => each.text.trim() !== '');
    if (sections.length === 0 && spoken.length === 0) {
      throw new AssistantNoteEmptyError();
    }
    const [catalogue, ordered] = await Promise.all([
      this.ordering.orderableExams(),
      this.ordering.orderedCodes(encounter.id),
    ]);

    // EN-122. The consultation leaves for a provider: who asked, first.
    await recordExport(this.audit, {
      userId: requester.userId,
      resourceType: READING_RESOURCE_TYPE,
      resourceId: encounter.id,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    const signal = AbortSignal.timeout(ORDER_READING_LIMIT_MS);
    const people = await this.context.people(encounter.id);
    // AS-667. What the pass did not hear, marked in the conversation it reads.
    const unheard = spoken.length > 0 ? await this.listening.unheard(encounter.id) : []; // prettier-ignore
    const text = consultationText(sections, spoken, unheard);
    const cleared = await this.pseudonymizer.pseudonymize(
      { text, subject: encounter.patientId, names: people.patient, staff: people.staff }, // prettier-ignore
      signal,
    );
    // AS-025 (P4). An identifier still in the cleared text: fail closed.
    if (carriesAnIdentifier(cleared.cleared)) {
      throw new PseudonymizerFailedError('invalid-answer');
    }
    // AS-572, AS-573 (AS-169). Revoked while this was prepared, or before
    // the next provider: the conversation does not leave; asked again, the
    // note alone is read.
    const llm =
      spoken.length > 0
        ? whileAuthorized(this.llm, this.recording, encounter.patientId)
        : this.llm;

    const answer = await llm.generate({
      tier: 'quality',
      purpose: EXAMS_PURPOSE,
      // AS-667. The rule of what was not heard only when the text carries it.
      ...withUnheard({ promptVersion: EXAMS_PROMPT_VERSION, system: EXAMS_INSTRUCTIONS }, unheard.length > 0), // prettier-ignore
      prompt: withContext(cleared.cleared, catalogueContext(catalogue)),
      answer: examsAnswer,
      maxTokens: EXAMS_MAX_TOKENS,
      signal,
      encounterId: encounter.id,
    });
    if (answer.runId === null) throw new AssistantProposalNotKeptError();

    const backed = backedExams({
      read: answer.value.exams.slice(0, MOST_EXAMS),
      cleared: cleared.cleared,
      sections,
      transcript: spoken,
      restore: (part) => restoreOriginal(part, cleared),
    });

    // AS-492. What is sure, what is in ámbar and what is not asked for.
    const read = [...backed.kept, ...backed.doubtful, ...backed.withdrawn];
    const proposals = read.map((exam): OrderProposal => {
      // AS-104. Only numbers offered; names are the catalogue's.
      const candidates = ofTheSpecimenSaid(
        offeredCandidates(exam.candidates, catalogue).map(candidateOf),
        exam.quote,
      );
      const codes = candidates.map((each) => each.code);
      return {
        // AS-058 (review G2). The conversation's sentence is not kept.
        quote: exam.origin.kind === 'note' ? exam.quote : null,
        origin: exam.origin,
        named: exam.named,
        candidates,
        codes,
        orderedAtReading: codes.filter((code) => ordered.includes(code)),
        demo: this.demo,
        doubt: exam.doubt ?? null,
        withdrawn: exam.withdrawn === true,
        after: exam.after ?? null,
      };
    });

    // AS-112. Up to 90 s went by: nothing is kept on an attention closed since.
    await this.ownLiveEncounter(encounter.id, requester);
    if (proposals.length > 0) {
      await this.suggestions.propose(
        proposals.map((proposal) => ({
          encounterId: encounter.id,
          aiRunId: answer.runId!,
          kind: 'order-item',
          proposal: { ...proposal },
          sources: [sourceOf(proposal.origin, note?.id)],
        })),
        writer(requester),
      );
    }

    // AS-113. Counts only: no exam, no phrase reaches the log.
    this.logger.log(
      {
        assistant_exams: proposals.length,
        assistant_exams_without_quote: backed.dropped,
        assistant_exams_without_candidates: proposals.filter((each) => each.candidates.length === 0).length, // prettier-ignore
        assistant_exams_doubtful: backed.doubtful.length,
        assistant_exams_withdrawn: backed.withdrawn.length,
      },
      'assistant exams read',
    );

    return {
      ...(await this.overviewOf(encounter, requester)),
      found: proposals.length,
      dropped: backed.dropped,
    };
  }

  /**
   * AS-572 (AS-169). The conversation leaves for a provider only while the
   * patient's authorization to record stands; without it, the note alone.
   */
  private async conversationOf(
    encounter: CodingEncounter,
  ): Promise<SpokenSegment[]> {
    if (!(await this.recording.isAuthorized(encounter.patientId))) return [];
    // AS-648. Listening, or its transcript still on the way: proposed once it settles.
    if (await this.listening.settling(encounter.id)) throw new AssistantTranscriptNotSettledError(); // prettier-ignore
    return this.listening.transcript(encounter.id);
  }

  /**
   * AS-109. Links each proposal to the order its exam was saved in, reading
   * that order: of this attention, not discarded, with a live line of the
   * exam, which is one of the proposal's candidates and the answer of no
   * other proposal there. Everything is checked before anything is written.
   */
  async link(
    input: {
      encounterId: string;
      serviceOrderId: string;
      lines: readonly {
        suggestionId: string;
        serviceId: string;
        /** AS-493. The physician's own tap on an exam in ámbar. */
        confirmed?: boolean;
      }[];
    },
    requester: ProposalRequester,
  ): Promise<OrdersOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const ids = input.lines.map((each) => each.suggestionId);
    const services = input.lines.map((each) => each.serviceId);
    if (
      ids.length === 0 ||
      new Set(ids).size !== ids.length ||
      new Set(services).size !== services.length
    ) {
      throw new SuggestionInvalidError('lines');
    }
    const stored = await this.suggestions.ofEncounter(encounter.id, writer(requester), 'order-item'); // prettier-ignore
    const { shown } = await this.shownOf(encounter, stored, requester);
    const saved = await this.ordering.orderCodes(encounter.id, input.serviceOrderId); // prettier-ignore
    if (saved === null) throw new SuggestionOrderMismatchError();
    // The exams of that order other proposals already answer for.
    const taken = new Set(
      stored.flatMap((each) =>
        each.record?.kind === 'service_order' &&
        each.record.id === input.serviceOrderId
          ? acceptedCodeOf(each)
          : [],
      ),
    );

    const accepted = input.lines.map(
      ({ suggestionId, serviceId, confirmed }) => {
        const suggestion = shown.find((each) => each.id === suggestionId);
        if (!suggestion) throw new SuggestionNotFoundError();
        if (suggestion.status !== 'PROPOSED') {
          throw new SuggestionAlreadyDecidedError();
        }
        const proposal = proposalOf(suggestion);
        // AS-493. Not asked for: never; in ámbar: only with its own tap.
        if (proposal.withdrawn === true) throw new SuggestionInvalidError('withdrawn'); // prettier-ignore
        if (proposal.doubt && confirmed !== true) throw new SuggestionInvalidError('confirmed'); // prettier-ignore
        const candidate = proposal.candidates.find(
          (each) => each.serviceId === serviceId,
        );
        // Review M2: an exam already ordered when it was read is the
        // physician's doing, not the proposal's.
        if (
          !candidate ||
          !saved.includes(candidate.code) ||
          taken.has(candidate.code) ||
          proposal.orderedAtReading.includes(candidate.code)
        ) {
          throw new SuggestionOrderMismatchError();
        }
        return { suggestionId, code: candidate.code };
      },
    );
    for (const { suggestionId, code } of accepted) {
      await this.suggestions.accept(
        { suggestionId, recordId: input.serviceOrderId, saved: code },
        writer(requester),
      );
    }
    await this.trail(encounter, requester);
    return this.overviewOf(encounter, requester);
  }

  /** AS-110. The physician says no to a line. */
  async discard(
    input: { encounterId: string; suggestionId: string },
    requester: ProposalRequester,
  ): Promise<OrdersOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const stored = await this.suggestions.ofEncounter(encounter.id, writer(requester), 'order-item'); // prettier-ignore
    if (!stored.some((each) => each.id === input.suggestionId)) {
      throw new SuggestionNotFoundError();
    }
    await this.suggestions.discard(input.suggestionId, writer(requester));
    await this.trail(encounter, requester);
    return this.overviewOf(encounter, requester);
  }

  /** AS-106, AS-107. The current reading, its candidates resolved now. */
  private async overviewOf(
    encounter: CodingEncounter,
    requester: ProposalRequester,
  ): Promise<OrdersOverview> {
    const stored = await this.suggestions.ofEncounter(
      encounter.id,
      { userId: requester.userId, sites: requester.readSites },
      'order-item',
    );
    const [{ shown, transcript }, catalogue, ordered] = await Promise.all([
      this.shownOf(encounter, stored, requester),
      this.ordering.orderableExams(),
      this.ordering.orderedCodes(encounter.id),
    ]);
    const now = new Map(catalogue.map((exam) => [exam.serviceId, exam]));
    const taken = new Set(ordered);

    return {
      lines: shown.map((suggestion) => {
        const proposal = proposalOf(suggestion);
        const quote = shownText(
          proposal.origin.kind === 'transcript'
            ? spokenIn(proposal.origin, transcript)
            : (proposal.quote ?? ''),
        );
        // AS-106. Only what the catalogue still orders, as it names it now.
        const candidates = proposal.candidates.flatMap((stored) => {
          const exam = now.get(stored.serviceId);
          if (!exam) return [];
          const candidate = candidateOf(exam);
          return [
            {
              ...candidate,
              block:
                suggestion.status === 'PROPOSED'
                  ? blockOf(candidate, taken)
                  : null,
            },
          ];
        });
        return {
          id: suggestion.id,
          doubt: proposal.doubt ?? null,
          withdrawn: proposal.withdrawn === true,
          after: proposal.after ?? null,
          // AS-106. Said aloud: read back from its stretch, never stored.
          quote,
          named:
            proposal.named &&
            proposal.named.start + proposal.named.length <= quote.length
              ? proposal.named
              : null,
          origin: proposal.origin,
          candidates,
          status: suggestion.status,
          serviceOrderId:
            suggestion.record?.kind === 'service_order'
              ? suggestion.record.id
              : null,
          acceptedCode: acceptedCodeOf(suggestion)[0] ?? null,
          demo: proposal.demo,
        };
      }),
      readAt: shown[0]?.proposedAt ?? null,
      demo: this.demo,
    };
  }

  /**
   * AS-106, AS-107. The lines of the latest reading, less the discarded,
   * whose sentence is still said and still asks. One said in the
   * conversation is shown only to the attention's professional, who alone
   * sees the transcript (AS-056), and only while the transcript has it.
   */
  private async shownOf(
    encounter: CodingEncounter,
    stored: readonly SuggestionView[],
    requester: ProposalRequester,
  ): Promise<{ shown: SuggestionView[]; transcript: SpokenSegment[] }> {
    const own = encounter.practitionerUserId === requester.userId;
    const [note, transcript] = await Promise.all([
      this.context.consultationNote(encounter.id),
      own
        ? this.listening.transcript(encounter.id)
        : Promise.resolve<SpokenSegment[]>([]),
    ]);
    const sections = note?.sections ?? [];
    const shown = currentReading(stored).filter((suggestion) => {
      const { quote, origin } = suggestion.proposal as Partial<OrderProposal>;
      if (origin?.kind === 'transcript') {
        // AS-056: only its professional; and gone once the purge took it.
        return own && spokenIn(origin, transcript) !== '';
      }
      // AS-492. In ámbar or not asked for: shown while its sentence is there.
      const sure = !(suggestion.proposal as Partial<OrderProposal>).doubt && (suggestion.proposal as Partial<OrderProposal>).withdrawn !== true; // prettier-ignore
      return typeof quote === 'string' && (sure ? stillAsked(quote, sections) : stillSaid(quote, sections)); // prettier-ignore
    });
    return { shown, transcript };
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

  /** AS-111 (AS-039, M-02). Its own professional, where they write, while live. */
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

function proposalOf(suggestion: SuggestionView): OrderProposal {
  return suggestion.proposal as unknown as OrderProposal;
}

function candidateOf(exam: OrderableExam): ExamCandidate {
  return {
    serviceId: exam.serviceId,
    code: exam.code,
    name: exam.name,
    category: exam.category,
  };
}

/** AS-109. The exam an accepted proposal was chosen as, when it was. */
function acceptedCodeOf(suggestion: SuggestionView): string[] {
  return suggestion.acceptedCode ? [suggestion.acceptedCode] : [];
}

/** AS-107 (AS-020). The note's row, or the stretch of the conversation. */
function sourceOf(
  origin: ExamOrigin,
  noteId: string | undefined,
): SuggestionSource {
  if (origin.kind === 'transcript') {
    return { kind: 'transcript', fromMs: origin.fromMs, toMs: origin.toMs };
  }
  return { kind: 'chart', table: 'clinical_note', id: noteId! };
}
