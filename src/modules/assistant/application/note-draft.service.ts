import {
  ASSISTANT_INSTANCE_LOCK,
  type AssistantInstanceLock,
} from '../../../shared/contracts/assistant-instance-lock.port';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';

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
  NOTE_DRAFT_WRITER,
  type NoteDraftWriter,
} from '../../../shared/clinical/note-draft-writer.port';
import {
  NOTE_DRAFT_CONTEXT_READER,
  type NoteDraftContextReader,
} from '../../../shared/clinical/note-draft-context.port';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../../shared/clinical/assistant-site-switch.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import { DomainError } from '../../../shared/domain/errors/domain-error';
import { LiveEventBus } from '../../../shared/events/live-event-bus';
import {
  AssistantDraftCancelledError,
  AssistantDraftFailedError,
  AssistantDraftInterruptedError,
  AssistantDraftRetryLimitError,
  AssistantNoteNotOpenError,
  AssistantProposalNotKeptError,
  SuggestionInvalidError,
  SuggestionNotFoundError,
  AssistantDraftTranscriptChangedError,
} from '../domain/assistant.errors';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import {
  BACKGROUND_PRINCIPAL,
  type BackgroundPrincipals,
} from '../../../shared/authorisation/background-principal.port';
import { sitesWithin } from '../../../shared/authorisation/site-scope';
import { withAssistant } from '../../../shared/authorisation/assistant-sites';
import { chartFacts, exportResourceOf } from '../domain/chart-context';
import { transcriptVersion } from '../../../shared/listening/citation';
import {
  asStoredSection,
  type DraftDoubt,
  draftReads,
  type DraftPhrase,
  type NoteDraftStatus,
  shownSections,
  unheardWithin,
} from '../domain/note-draft';
import { type UnheardStretch } from '../../../shared/listening/transcript';
import type { SuggestionStatus, SuggestionView } from '../domain/suggestion';
import type { SettledSource } from '../../../shared/listening/transcript';

import { whileAuthorized } from '../../../shared/language-model/authorized-llm';
import { ChartContextService } from './chart-context.service';
import { LexiconCache } from './lexicon-cache';
import {
  LISTENING_CONVERSATION,
  PREPARATION_LISTENING_CONVERSATION,
  type ListeningConversation,
} from '../../../shared/listening/conversation.port';
import {
  LISTENING_SESSIONS,
  type ListeningSessions,
} from '../../../shared/listening/listening.port';
import {
  LLM_CLIENT,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import {
  NOTE_DRAFT_STORE,
  type NoteDraftStore,
  type StoredNoteDraft,
} from './note-draft.store';
import { draftableSections, writeNoteDraft } from './note-writer';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../../shared/language-model/pseudonymizer.port';
import { ChartProposalService } from './chart-proposal.service';
import {
  type SuggestionRequester,
  SuggestionService,
} from './suggestion.service';
import { recordExport } from '../../../shared/language-model/export-trail';
import {
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
} from '../../../shared/domain/errors/transcript-reading.errors';
import { ASSISTANT_DEMO } from '../../../shared/config/assistant-demo';

export const NOTE_DRAFT_CLOCK = Symbol('NOTE_DRAFT_CLOCK');

/** AS-093. The draft's own deadline: a physician is waiting for it. */
export const DRAFT_LIMIT_MS = 60_000;
/** AS-086. Drafts written at once in this installation (SigmAI wrote one, for every attention: R-02). */
export const DRAFTS_AT_ONCE = 4;
/** AS-093. Times a stretch may be asked for: each one paid a call. */
export const DRAFT_MAX_ATTEMPTS = 3;

/** The audit trail's names (EN-122): the transcript sent, the draft read. */
const EXPORT_RESOURCE = 'assistant_note_draft_reading';
const READ_RESOURCE = 'assistant_note_draft';

export interface DraftRequester {
  userId: string;
  /** Where the requester may write the history (`record:write`) and use the assistant. */
  writeSites: 'all' | readonly string[];
  ip?: string;
  userAgent?: string;
}

/** A section of the draft as the screen shows it (AS-096). */
export interface DraftSectionView {
  id: string;
  section: string;
  title: string;
  text: string;
  /** AS-480, AS-499. `heardIn` and `doubt` always present on screen: null when heard in the consultation, null when said. */
  phrases: (Omit<DraftPhrase, 'heardIn'> & { heardIn: 'preparation' | null })[];
  status: SuggestionStatus;
  /** The text accepted earlier for this section: «Actualizar» swaps it instead of adding twice. */
  acceptedBefore: string | null;
  /** AS-029, AS-099. Written by the demonstration's script, not by a model. */
  demo: boolean;
}

export interface DraftOverview {
  /** The newest draft asked for, whatever its state; null when none was. */
  draft: {
    id: string;
    status: NoteDraftStatus;
    upToMs: number;
    /** AS-649, AS-655. Which transcript it read: C6's, or the final pass's. */
    source: SettledSource | null;
    failureCode: string | null;
    requestedAt: Date;
    finishedAt: Date | null;
  } | null; // prettier-ignore
  /** How far the sections shown go, in the listening's clock. */
  coveredUpToMs: number;
  /** How far the transcript goes. */
  transcriptUpToMs: number;
  /** AS-662. The stretches not heard that the last finished draft read. */
  unheard: UnheardStretch[];
  sections: DraftSectionView[];
  demo: boolean;
}

/** What `ai_suggestion.proposal` holds for a section of the draft. */
interface SectionProposal {
  draftId: string;
  section: string;
  title: string;
  text: string;
  /** AS-499. A proposal kept before the reason of the amber existed lacks `doubt`. */
  phrases: (Omit<DraftPhrase, 'doubt'> & { doubt?: DraftDoubt | null })[];
  demo: boolean;
}

/**
 * AS-086 to AS-097. The draft of the consultation note (C2): asked for by the
 * physician or by the listening, written apart — at most four at once, one
 * per attention —, kept as one proposal per section, and accepted or
 * discarded section by section.
 *
 * Nothing is written into the note here (P1): accepting only links the
 * proposal to the note the screen saved, with `If-Match`, through the note's
 * own route. Nothing signs.
 *
 * The drafts are written in this process (D-249 §6); `note_draft` keeps the
 * state, so a restart leaves what was in flight failed with its reason.
 */
@Injectable()
export class NoteDraftService implements OnModuleInit {
  private readonly logger = new Logger(NoteDraftService.name);
  private readonly waiting: StoredNoteDraft[] = [];
  private running = 0;
  private readonly inProgress = new Set<Promise<void>>();
  /** AS-087. Asked for while another was in flight: asked again after it. */
  private readonly again = new Map<string, string>();
  /** AS-143, AS-147. Each attempt being written, and how to cut its call. */
  private readonly writing = new Set<{ id: string; attempts: number; stop: AbortController }>(); // prettier-ignore
  private readonly lexicon: LexiconCache;

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(NOTE_DRAFT_CONTEXT_READER) private readonly notes: NoteDraftContextReader, // prettier-ignore
    // AS-596. One conversation: the turns, with the switch on.
    @Inject(LISTENING_CONVERSATION)
    private readonly transcripts: ListeningConversation,
    @Inject(NOTE_DRAFT_STORE) private readonly drafts: NoteDraftStore,
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    private readonly suggestions: SuggestionService,
    /**
     * EN-122 reads fail open (`record`); AS-621: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    private readonly events: LiveEventBus,
    @Inject(NOTE_DRAFT_CLOCK) private readonly clock: () => Date,
    @Inject(ASSISTANT_DEMO) private readonly demo: boolean,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly siteSwitch: AssistantSiteSwitch,
    @Inject(RECORDING_AUTHORIZATION)
    private readonly recording: RecordingAuthorization,
    private readonly chart: ChartProposalService,
    private readonly charts: ChartContextService,
    @Inject(PREPARATION_LISTENING_CONVERSATION)
    private readonly preparation: ListeningConversation,
    @Inject(NOTE_DRAFT_WRITER) private readonly noteWriter: NoteDraftWriter,
    // Who opened the listening (the conversation reads only its words).
    @Inject(LISTENING_SESSIONS)
    private readonly sessions: ListeningSessions,
    // AS-619. Only the instance holding it fails the drafts in flight.
    @Inject(ASSISTANT_INSTANCE_LOCK)
    private readonly lock: AssistantInstanceLock,
    // AS-679. The professional as the base holds them now.
    @Inject(BACKGROUND_PRINCIPAL)
    private readonly principals: BackgroundPrincipals,
  ) {
    this.lexicon = new LexiconCache(notes, clock, this.logger, codeOf);
  }

  /**
   * AS-093. What a previous process left in flight did not finish. AS-619:
   * only once this process holds the assistant's lock — another instance's
   * drafts in flight are not «left» by anybody.
   */
  async onModuleInit(): Promise<void> {
    if (await this.lock.acquire()) await this.failInterrupted();
    else this.lock.onceHeld(() => this.failInterrupted());
  }

  private async failInterrupted(): Promise<void> {
    try {
      const failed = await this.drafts.failInFlight(
        new AssistantDraftInterruptedError().code,
        this.clock(),
      );
      if (failed > 0) {
        this.logger.warn({ count: failed }, 'drafts interrupted by a restart');
      }
    } catch (error) {
      this.logger.warn({ error_code: codeOf(error) }, 'interrupted drafts could not be marked'); // prettier-ignore
    }
  }

  /** AS-086. «Pedir borrador» and «Volver a pedir». */
  async request(
    encounterId: string,
    requester: DraftRequester,
  ): Promise<DraftOverview> {
    const encounter = await this.ownLiveEncounter(encounterId, requester);
    // AS-169 (revisión clínica G1). The draft is written from the patient's
    // voice: without the authorization it does not leave for a provider.
    if (!(await this.recording.isAuthorized(encounter.patientId))) {
      throw new AssistantRecordingNotAuthorizedError();
    }
    // AS-648. Listening, or its transcript still on the way: proposed once it settles.
    if (await this.transcripts.settling(encounter.id)) throw new AssistantTranscriptNotSettledError(); // prettier-ignore
    await this.ask(encounter, requester.userId);
    return this.overview(encounter.id, requester);
  }

  /** AS-096. What the Nota tab shows. A read of the history. */
  async overview(
    encounterId: string,
    requester: DraftRequester,
  ): Promise<DraftOverview> {
    const encounter = await this.ownEncounter(encounterId, requester);
    const overview = await this.overviewOf(encounter, requester);
    await this.trail(encounter, requester, 'READ', READ_RESOURCE);
    return overview;
  }

  /** AS-094. Links a section to the note the screen saved it into. */
  async accept(
    input: { encounterId: string; suggestionId: string; noteId: string },
    requester: DraftRequester,
  ): Promise<DraftOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const note = await this.notes.consultationDraft(encounter.id);
    if (!note || note.id !== input.noteId)
      throw new AssistantNoteNotOpenError();
    await this.sectionOf(encounter, input.suggestionId, requester);
    // AS-022. The store reads the section from the note itself, in the
    // transaction that decides: what the caller says is not the saved value.
    await this.suggestions.accept(
      { suggestionId: input.suggestionId, recordId: note.id },
      writer(requester),
    );
    this.announce(encounter.siteId, requester.userId);
    return this.overview(encounter.id, requester);
  }

  /**
   * AS-549 (D-320). «Aceptar las N» in one request: the note's content and
   * every section named commit together, each read from the note just written
   * (AS-022), or nothing does. Every section is checked as on screen first, so
   * a stale list is refused before anything is written; a decision taken
   * meanwhile in another tab is refused inside the transaction (AS-023).
   */
  async acceptAll(
    input: {
      encounterId: string;
      noteId: string;
      revision: number;
      content: Readonly<Record<string, unknown>>;
      suggestionIds: readonly string[];
    },
    requester: DraftRequester,
  ): Promise<{ revision: number; overview: DraftOverview }> {
    const ids = input.suggestionIds;
    if (ids.length === 0 || new Set(ids).size !== ids.length) {
      throw new SuggestionInvalidError('suggestionIds');
    }
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    const note = await this.notes.consultationDraft(encounter.id);
    if (!note || note.id !== input.noteId) throw new AssistantNoteNotOpenError(); // prettier-ignore
    for (const id of ids) await this.sectionOf(encounter, id, requester);

    const { revision } = await this.noteWriter.writeDraft(
      {
        encounterId: encounter.id,
        noteId: note.id,
        content: input.content,
        revision: input.revision,
        userId: requester.userId,
        sites: requester.writeSites,
        ip: requester.ip,
        userAgent: requester.userAgent,
      },
      async (scope) => {
        for (const suggestionId of ids) {
          await this.suggestions.accept(
            { suggestionId, recordId: note.id },
            writer(requester),
            scope,
          );
        }
      },
    );
    this.announce(encounter.siteId, requester.userId);
    return { revision, overview: await this.overview(encounter.id, requester) };
  }

  /** AS-094, AS-038. The physician does not want this section. */
  async discard(
    input: { encounterId: string; suggestionId: string },
    requester: DraftRequester,
  ): Promise<DraftOverview> {
    const encounter = await this.ownLiveEncounter(input.encounterId, requester);
    await this.sectionOf(encounter, input.suggestionId, requester);
    await this.suggestions.discard(input.suggestionId, writer(requester));
    this.announce(encounter.siteId, requester.userId);
    return this.overview(encounter.id, requester);
  }

  /**
   * AS-147. «Dejar de esperar»: the draft queued or being written is
   * cancelled, as at the signature (AS-143); without one, nothing changes.
   */
  async stopWaiting(
    encounterId: string,
    requester: DraftRequester,
  ): Promise<DraftOverview> {
    const encounter = await this.ownLiveEncounter(encounterId, requester);
    if ((await this.cancel(encounter.id)) > 0) {
      // Who stopped it: `requested_by` still names who asked for it.
      await this.audit.record({
        userId: requester.userId,
        resourceType: READ_RESOURCE,
        resourceId: encounter.id,
        action: 'UPDATE',
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
      this.announce(encounter.siteId, requester.userId);
    }
    return this.overview(encounter.id, requester);
  }

  /**
   * AS-143, AS-147. Cancels what the attention has queued or being written:
   * failed with `ASSISTANT_DRAFT_CANCELLED`, its call cut, nothing it returns
   * kept, and no later stretch asked for behind it. Answers how many.
   */
  async cancel(encounterId: string): Promise<number> {
    this.again.delete(encounterId);
    for (let index = this.waiting.length - 1; index >= 0; index -= 1) {
      if (this.waiting[index]!.encounterId === encounterId) this.waiting.splice(index, 1); // prettier-ignore
    }
    const cancelled = await this.drafts.cancelInFlight(
      encounterId,
      new AssistantDraftCancelledError().code,
      this.clock(),
    );
    // Only the attempts this cancelled: one asked again meanwhile is written.
    for (const each of this.writing) {
      if (cancelled.some((one) => one.id === each.id && one.attempts === each.attempts)) each.stop.abort(); // prettier-ignore
    }
    return cancelled.length;
  }

  /** AS-141. A draft of the attention is queued or being written. */
  async drafting(encounterId: string): Promise<boolean> {
    return (await this.drafts.inFlight(encounterId)) !== null;
  }

  /**
   * AS-647. The consultation's transcript settled (AS-646): its draft, once,
   * for its professional, on the conditions AS-087 had.
   */
  transcriptSettled(encounterId: string): Promise<void> {
    return this.quietly(encounterId, () => this.askForOwner(encounterId));
  }

  /** Every draft this process is writing, has queued or was asked to ask for, settled. For tests. */
  async settled(): Promise<void> {
    while (this.inProgress.size > 0 || this.waiting.length > 0) {
      await Promise.allSettled([...this.inProgress]);
    }
  }

  /**
   * AS-086. The draft of the stretch transcribed so far: the one it already
   * has, the failed one put back in the queue, or a new one — unless another
   * stretch is in flight, which this one waits behind.
   */
  private async ask(
    encounter: CodingEncounter,
    userId: string,
    again = true,
  ): Promise<StoredNoteDraft> {
    const note = await this.notes.consultationDraft(encounter.id);
    // A template without prose sections has nothing a draft could write.
    if (!note || draftableSections(note.sections).length === 0) {
      throw new AssistantNoteNotOpenError();
    }
    const lines = await this.transcripts.transcript(encounter.id);
    if (lines.length === 0) throw new AssistantTranscriptEmptyError();
    const upToMs = Math.max(...lines.map((line) => line.endMs));
    // AS-649. One draft per version: C6 may move edges and words and keep the end.
    const version = transcriptVersion(lines);
    // Not settled yet, what it reads is the final pass's words.
    const source =
      (await this.transcripts.settled(encounter.id)) ?? 'listening';

    const existing = await this.drafts.ofVersion(encounter.id, version);
    if (existing?.status === 'FAILED') {
      if (existing.attempts >= DRAFT_MAX_ATTEMPTS) {
        throw new AssistantDraftRetryLimitError();
      }
      const requeued = await this.drafts.requeue(
        existing.id,
        userId,
        this.clock(),
        DRAFT_MAX_ATTEMPTS,
      );
      if (requeued) return this.enqueue(requeued, encounter.siteId);
      // Another stretch is in flight: this one waits behind it, below.
    } else if (existing) {
      return existing;
    }
    // The wish is written down BEFORE looking at what is in flight: a draft
    // that finishes in between still sees it and asks again (review I2).
    this.again.set(encounter.id, userId);
    const inFlight = await this.drafts.inFlight(encounter.id);
    if (inFlight) return inFlight;
    this.again.delete(encounter.id);
    const queued = await this.drafts.queue({
      encounterId: encounter.id,
      upToMs,
      transcriptVersion: version,
      source,
      requestedBy: userId,
      at: this.clock(),
    });
    if (queued) return this.enqueue(queued, encounter.siteId);
    // Another request got there first.
    const taken = await this.drafts.ofVersion(encounter.id, version);
    if (taken) return taken;
    // Another stretch got the one place in flight: ask again behind it, or —
    // if it already finished — once more now.
    this.again.set(encounter.id, userId);
    const behind = await this.drafts.inFlight(encounter.id);
    if (behind) return behind;
    this.again.delete(encounter.id);
    if (again) return this.ask(encounter, userId, false);
    throw new AssistantDraftFailedError();
  }

  /** AS-161, AS-169. The site has the assistant on and the patient allows it. */
  private async transcriptUsable(encounter: CodingEncounter): Promise<boolean> {
    const enabled = await this.siteSwitch.enabledSites();
    return (
      enabled.includes(encounter.siteId) &&
      (await this.recording.isAuthorized(encounter.patientId))
    );
  }

  /** AS-647. In the name of the attention's professional, only while it is live with its note open. */
  private async askForOwner(encounterId: string): Promise<void> {
    const encounter = await this.context.encounter(encounterId, 'all');
    if (!encounter || !acceptsNewContent(encounter.status)) return;
    // AS-161, AS-169. The site switched off or the authorization revoked: a
    // run that settled asks for nothing, and what is queued
    // or being written stops (revisión clínica G1, M1).
    if (!(await this.transcriptUsable(encounter))) {
      await this.cancel(encounterId);
      return;
    }
    if (!(await this.notes.consultationDraft(encounterId))) return;
    // Only for the professional who listens: a listening started by someone
    // else, or an attention handed over since, asks for nothing (review).
    const listening = await this.sessions.find(encounterId);
    if (listening?.startedBy !== encounter.practitionerUserId) return;
    // AS-679. In their name only with what they may do NOW: the account
    // active, writing the record with the assistant at the attention's site
    // (AS-026). Otherwise nothing, and «Proponer» is there for whoever may.
    if (!(await this.ownerMayAsk(encounter))) return;
    // AS-647, AS-680. Never while the transcript may still change: what
    // settles later asks for itself.
    if (await this.transcripts.settling(encounterId)) return;
    try {
      await this.ask(encounter, encounter.practitionerUserId);
    } catch (error) {
      if (error instanceof AssistantTranscriptEmptyError) return;
      throw error;
    }
  }

  /** AS-679. The professional's principal now, at the attention's site. */
  private async ownerMayAsk(encounter: CodingEncounter): Promise<boolean> {
    const principal = await this.principals.of(encounter.practitionerUserId);
    if (!principal) return false;
    const enabled = await this.siteSwitch.enabledSites();
    const sites = withAssistant(principal, 'record:write', enabled);
    return sitesWithin(sites, [encounter.siteId]).length > 0;
  }

  private enqueue(draft: StoredNoteDraft, siteId: string): StoredNoteDraft {
    this.waiting.push(draft);
    this.drain();
    // AS-102. The screen learns it is being written, and reads until it is.
    this.announce(siteId, draft.requestedBy);
    return draft;
  }

  /** AS-097. The fact of a change, to whoever it concerns; never its content. */
  private announce(siteId: string, userId: string): void {
    this.events.publish({ kind: 'assistant-draft', siteId, userIds: [userId] });
  }

  private drain(): void {
    while (this.running < DRAFTS_AT_ONCE && this.waiting.length > 0) {
      const draft = this.waiting.shift()!;
      this.running += 1;
      const done: Promise<void> = this.write(draft)
        // Nothing of a draft may bring the API down (review C1).
        .catch((error: unknown) =>
          this.logger.warn(
            { encounter_id: draft.encounterId, error_code: codeOf(error) },
            'assistant note draft could not be written',
          ),
        ) // prettier-ignore
        .finally(() => {
          this.running -= 1;
          this.inProgress.delete(done);
          this.drain();
        });
      this.inProgress.add(done);
    }
  }

  /**
   * AS-088 to AS-093, AS-095, AS-097. Writes one draft. Any failure leaves it
   * failed with its code and keeps nothing; the proposals of earlier drafts
   * are not touched.
   */
  private async write(draft: StoredNoteDraft): Promise<void> {
    let siteId: string | null = null;
    const stop = new AbortController();
    // One entry per attempt: a cancelled one still finishing must not take
    // away the entry of the one asked again since (AS-147).
    const writing = { id: draft.id, attempts: draft.attempts, stop };
    this.writing.add(writing);
    try {
      if (!(await this.drafts.start(draft.id, draft.attempts, this.clock()))) return; // prettier-ignore
      const encounter = await this.context.encounter(draft.encounterId, 'all');
      if (!encounter) throw new AssistantEncounterNotFoundError();
      siteId = encounter.siteId;
      if (!acceptsNewContent(encounter.status)) {
        throw new AssistantEncounterClosedError();
      }
      // AS-161, AS-169. Asked again when its turn comes: a draft queued
      // before the site was switched off, or the authorization revoked,
      // reaches no provider.
      if (!(await this.siteSwitch.enabledSites()).includes(encounter.siteId)) {
        throw new AssistantEncounterNotFoundError();
      }
      if (!(await this.recording.isAuthorized(encounter.patientId))) {
        throw new AssistantRecordingNotAuthorizedError();
      }
      const note = await this.notes.consultationDraft(encounter.id);
      if (!note) throw new AssistantNoteNotOpenError();
      const heard = await this.transcripts.transcript(encounter.id);
      // AS-680 (clinical review M1). Written over the version it was asked
      // for, or not at all: the whole pass, a voice by hand or another run
      // change it without moving its end. The new one is asked for, once
      // settled, behind this one (`again`).
      if (transcriptVersion(heard) !== draft.transcriptVersion) {
        this.again.set(draft.encounterId, draft.requestedBy);
        throw new AssistantDraftTranscriptChangedError();
      }
      const lines = heard.filter((line) => draftReads(line, draft.upToMs));
      if (lines.length === 0) throw new AssistantTranscriptEmptyError();
      // AS-661. What the pass did not hear within the stretch, marked for the model.
      const unheard = unheardWithin(heard, await this.transcripts.unheard(encounter.id), draft.upToMs); // prettier-ignore
      const people = await this.context.people(encounter.id);
      // AS-470. What the chart records goes with it, as context only: the
      // note never cites it (AS-472). The earlier diagnoses of this site
      // only: the draft is written in the professional's name, without their
      // sites (EN-121).
      const chart = chartFacts(await this.charts.read(encounter, [encounter.siteId])); // prettier-ignore
      // AS-480. What was heard in Signos, as the source of the reason only.
      // Unreadable, the draft is written as before: it costs nothing else.
      const [heardInSignos, unheardInSignos] = await Promise.all([
        this.preparation.transcript(encounter.id),
        this.preparation.unheard(encounter.id),
      ]).catch((error: unknown) => {
        this.logger.warn({ encounter_id: encounter.id, error_code: codeOf(error) }, 'assistant draft without the preparation'); // prettier-ignore
        return [[], []] as const;
      });
      // EN-122. The transcript leaves for a provider: who asked is in the
      // trail first.
      await recordExport(this.audit, {
        userId: draft.requestedBy,
        resourceType: exportResourceOf(EXPORT_RESOURCE, chart),
        resourceId: encounter.id,
      });

      const written = await writeNoteDraft(
        {
          pseudonymizer: this.pseudonymizer,
          // AS-573. Asked again right before the model: revoked while this
          // was prepared, the draft fails as without it.
          llm: whileAuthorized(this.llm, this.recording, encounter.patientId),
          lexicon: await this.lexicon.get(),
        },
        {
          subject: encounter.patientId,
          names: people.patient,
          staff: people.staff,
          lines,
          unheard,
          template: draftableSections(note.sections),
          chart,
          preparation: heardInSignos,
          preparationUnheard: unheardInSignos,
          encounterId: encounter.id,
          signal: AbortSignal.any([AbortSignal.timeout(DRAFT_LIMIT_MS), stop.signal]), // prettier-ignore
        },
      );
      // AS-143, AS-147. Cancelled while the model answered: nothing is kept.
      if (stop.signal.aborted) throw new AssistantDraftCancelledError();
      // AS-169, AS-573. Revoked while the model answered, with the listening
      // closed too: the draft being written is cancelled, nothing is kept.
      if (!(await this.recording.isAuthorized(encounter.patientId))) {
        throw new AssistantDraftCancelledError();
      }
      if (written.runId === null) throw new AssistantProposalNotKeptError();
      const runId = written.runId;

      const sections = written.sections.map((section) => {
        const proposal: SectionProposal = {
          draftId: draft.id,
          section: section.section,
          title: section.title,
          text: section.text,
          phrases: section.phrases,
          demo: this.demo,
        };
        return {
          encounterId: encounter.id,
          aiRunId: runId,
          kind: 'note-section' as const,
          proposal: { ...proposal },
          sources: section.sources,
        };
      });
      // AS-685 (D-335 §1). The sections and the end in one transaction:
      // cancelled before the end («Dejar de esperar», the signature, the
      // authorization revoked), nothing of this attempt is kept, not even hidden.
      const finished = await this.drafts.succeed(
        draft.id,
        draft.attempts,
        runId,
        this.clock(),
        unheard,
        async (scope) => {
          // The store locks the attention: one closed meanwhile keeps nothing.
          if (sections.length > 0) {
            await this.suggestions.propose(
              sections,
              { userId: draft.requestedBy, sites: 'all' },
              scope,
            );
          }
          // AS-685, AS-573. Revoked since it was asked after the model:
          // undone. Another pooled connection, while the attention is locked:
          // a few milliseconds; a pool exhausted past the transaction's limit
          // fails the draft and keeps nothing (fails closed).
          if (!(await this.recording.isAuthorized(encounter.patientId))) {
            throw new AssistantDraftCancelledError();
          }
        },
      );
      if (!finished) {
        // It was failed meanwhile (cancelled, or a restart elsewhere): its
        // sections went with it (AS-685), and the chart is not read.
        this.logger.warn({ encounter_id: encounter.id }, 'a draft finished after it was failed');
        return;
      } // prettier-ignore
      // AS-260. What the same stretch says of the chart, read apart: its
      // failure is logged and never costs the draft already kept.
      const lexicon = await this.lexicon.get();
      void this.quietly(encounter.id, async () => {
        const proposed = await this.chart.readFrom({
          encounter,
          lines,
          // AS-661. The same stretches the draft read, never the whole listening's.
          unheard,
          requestedBy: draft.requestedBy,
          lexicon,
          signal: AbortSignal.timeout(DRAFT_LIMIT_MS),
        });
        // AS-097. The fact of a change, never its content.
        if (proposed > 0) this.announce(encounter.siteId, draft.requestedBy);
      });
      // AS-095. Counts only: no phrase, no section text reaches the log.
      this.logger.log(
        {
          encounter_id: encounter.id,
          assistant_draft_sections: written.sections.length,
          assistant_draft_unsaid: written.sections.reduce((sum, section) => sum + section.phrases.filter((phrase) => phrase.unsaid).length, 0), // prettier-ignore
          assistant_draft_corrected: written.corrected,
          assistant_draft_cited_chart: written.citedChart,
          duration_ms: this.clock().getTime() - draft.requestedAt.getTime(),
        },
        'assistant note draft written',
      );
    } catch (error) {
      await this.drafts
        .fail(draft.id, draft.attempts, codeOf(error), this.clock())
        .catch(() => undefined);
      this.logger.warn(
        { encounter_id: draft.encounterId, error_code: codeOf(error) },
        'assistant note draft failed',
      );
    } finally {
      this.writing.delete(writing);
      if (siteId !== null) this.announce(siteId, draft.requestedBy);
      const waiting = this.again.get(draft.encounterId);
      if (waiting !== undefined) {
        this.again.delete(draft.encounterId);
        void this.quietly(draft.encounterId, () => this.askForOwner(draft.encounterId)); // prettier-ignore
      }
    }
  }

  private async overviewOf(
    encounter: CodingEncounter,
    requester: DraftRequester,
  ): Promise<DraftOverview> {
    const [latest, done, doneRunIds, lines, stored] = await Promise.all([
      this.drafts.latest(encounter.id),
      this.drafts.latestDone(encounter.id),
      this.drafts.doneRunIds(encounter.id),
      this.transcripts.transcript(encounter.id),
      this.suggestions.ofEncounter(encounter.id, writer(requester), 'note-section'), // prettier-ignore
    ]);
    const views = new Map(stored.map((each) => [each.id, each]));
    const shown = shownSections(
      stored.map(asStoredSection),
      new Set(doneRunIds),
    );
    return {
      draft: latest && {
        id: latest.id,
        status: latest.status,
        upToMs: latest.upToMs,
        source: latest.source,
        failureCode: latest.failureCode,
        requestedAt: latest.requestedAt,
        finishedAt: latest.finishedAt,
      },
      coveredUpToMs: done?.upToMs ?? 0,
      transcriptUpToMs: lines.reduce((most, line) => Math.max(most, line.endMs), 0), // prettier-ignore
      // AS-662. What the draft shown read without hearing it, as it was kept.
      unheard: done?.unheard ?? [],
      sections: shown.map((each) => sectionView(views.get(each.section.id)!, each.acceptedBefore)), // prettier-ignore
      demo: this.demo,
    };
  }

  private async trail(
    encounter: CodingEncounter,
    requester: DraftRequester,
    action: 'READ',
    resourceType: string,
  ): Promise<void> {
    await this.audit.record({
      userId: requester.userId,
      resourceType,
      resourceId: encounter.id,
      action,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
  }

  /**
   * AS-096, AS-039. Its own professional, where they write. Absent and out of
   * reach are one answer (EN-121); another professional of the site is told
   * it is not theirs, as the listening and the CIE-10 do (AS-039, AS-045).
   */
  private async ownEncounter(
    encounterId: string,
    requester: DraftRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.context.encounter(encounterId, requester.writeSites); // prettier-ignore
    if (!encounter) throw new AssistantEncounterNotFoundError();
    if (encounter.practitionerUserId !== requester.userId) {
      throw new AssistantNotEncounterOwnerError();
    }
    return encounter;
  }

  /** AS-086, AS-094. And the attention still takes new clinical content. */
  private async ownLiveEncounter(
    encounterId: string,
    requester: DraftRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.ownEncounter(encounterId, requester);
    if (!acceptsNewContent(encounter.status)) {
      throw new AssistantEncounterClosedError();
    }
    return encounter;
  }

  /**
   * The proposal, only when it is a section of this attention's draft that
   * the screen shows undecided: an older version, or one of a draft that did
   * not finish, is not accepted by its id (review M4).
   */
  private async sectionOf(
    encounter: CodingEncounter,
    suggestionId: string,
    requester: DraftRequester,
  ): Promise<SuggestionView> {
    const [stored, doneRunIds] = await Promise.all([
      this.suggestions.ofEncounter(encounter.id, writer(requester), 'note-section'), // prettier-ignore
      this.drafts.doneRunIds(encounter.id),
    ]);
    const shown = shownSections(
      stored.map(asStoredSection),
      new Set(doneRunIds),
    );
    const found = shown.find(
      (each) => each.section.id === suggestionId && each.section.status === 'PROPOSED', // prettier-ignore
    );
    const view = found && stored.find((each) => each.id === suggestionId);
    if (!view) throw new SuggestionNotFoundError();
    return view;
  }

  /** AS-087. What the listening asked for runs apart, and its failure stays in the log. */
  private quietly(
    encounterId: string,
    work: () => Promise<void>,
  ): Promise<void> {
    const done: Promise<void> = work()
      .catch((error: unknown) => {
        this.logger.warn(
          { encounter_id: encounterId, error_code: codeOf(error) },
          'the listening could not ask for a draft',
        );
      })
      .finally(() => this.inProgress.delete(done));
    this.inProgress.add(done);
    return done;
  }
}

function writer(requester: DraftRequester): SuggestionRequester {
  return { userId: requester.userId, sites: requester.writeSites };
}

/** AS-093, AS-095. A failure is its code; anything else is the generic one. */
function codeOf(error: unknown): string {
  return error instanceof DomainError
    ? error.code
    : new AssistantDraftFailedError().code;
}

function sectionView(
  view: SuggestionView,
  acceptedBefore: string | null,
): DraftSectionView {
  const proposal = view.proposal as unknown as SectionProposal;
  return {
    id: view.id,
    section: proposal.section,
    title: proposal.title,
    text: proposal.text,
    phrases: proposal.phrases.map((phrase) => ({ ...phrase, heardIn: phrase.heardIn ?? null, doubt: phrase.doubt ?? null })), // prettier-ignore
    status: view.status,
    acceptedBefore,
    demo: proposal.demo,
  };
}
