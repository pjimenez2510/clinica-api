import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  CODING_CONTEXT_READER,
  acceptsNewContent,
  type CodingContextReader,
  type CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import { DomainError } from '../../../shared/domain/errors/domain-error';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
} from '../../../shared/domain/errors/encounter-access.errors';
import { transcriptVersion } from '../../../shared/listening/citation';
import { type UnheardStretch } from '../../../shared/listening/transcript';
import {
  readingLinesOf,
  readPreparationByRules,
  type PreparationProposal,
  type Speaker,
} from '../domain/preparation-reading';

import { whileAuthorized } from '../../../shared/language-model/authorized-llm';
import {
  LLM_CLIENT,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import {
  PREPARATION_LISTENING_CONVERSATION,
  type ListeningConversation,
} from '../../../shared/listening/conversation.port';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../../shared/language-model/pseudonymizer.port';
import { readPreparation } from './read-preparation';
import { recordExport } from '../../../shared/language-model/export-trail';
import {
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
} from '../../../shared/domain/errors/transcript-reading.errors';
import {
  unheardVersion,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';
import { ASSISTANT_DEMO } from '../../../shared/config/assistant-demo';
import { sentencesOf } from '../../../shared/listening/marked-lines';

/** AS-251. How long the person preparing waits for the assistant before the rules read. */
export const PREPARATION_READING_LIMIT_MS = 20_000;

/**
 * AS-251. Whether the assistant may read at all: the demonstration, or the
 * remote switch on (`ASSISTANT_ALLOW_REMOTE`) AND the preparation's own
 * (`ASSISTANT_PREPARATION_REMOTE`, off until measured, P7). Off, nothing is
 * pseudonymized, sent or trailed as sent.
 */
export const PREPARATION_ASSISTANT = Symbol('PREPARATION_ASSISTANT');

/**
 * Revisión (seguridad): the same preparation read again with nothing new said
 * is answered from memory, not paid again, for this long.
 */
const KEPT_READING_MS = 10 * 60_000;
const KEPT_READINGS = 100;

/** The audit trail's name (EN-122): the preparation left for a provider. */
const EXPORT_RESOURCE = 'assistant_preparation_reading';

/** AS-245. Who asks: where they take and dictate the vitals, with the assistant on. */
export interface PreparationRequester {
  userId: string;
  sites: 'all' | readonly string[];
  ip?: string;
  userAgent?: string;
}

/** AS-245. What the screen receives: the proposal, the lines it was read from, and by whom. */
export interface PreparationReading extends Omit<
  PreparationProposal,
  'speakers' | 'repeated'
> {
  repeated: NonNullable<PreparationProposal['repeated']>;
  reader: 'assistant' | 'rules';
  demo: boolean;
  lines: (Pick<TranscriptLine, 'startMs' | 'endMs' | 'text'> & { speaker: Speaker | null })[]; // prettier-ignore
  upToMs: number;
  /** AS-666. The stretches the reading did not hear: the same the model read marked. */
  unheard: UnheardStretch[];
}

/**
 * AS-245 to AS-252 (B3). The preparation listened to, read into a proposal for
 * the taking's form. Nothing here writes into the taking (P1), and nothing of
 * the reading is kept (AS-252): the transcript stays where the listening put
 * it, the proposal goes back to the screen.
 */
@Injectable()
export class PreparationReadingService {
  private readonly logger = new Logger(PreparationReadingService.name);
  /** By attention: the last reading by the assistant, the stretch it read, and when. */
  private readonly kept = new Map<string, { heard: string; at: number; proposal: PreparationProposal }>(); // prettier-ignore
  /** AS-681. The reading by the assistant in course, by attention and version. */
  private readonly inCourse = new Map<string, Promise<PreparationProposal | null>>(); // prettier-ignore

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    // AS-596. One conversation: the turns, with the switch on.
    @Inject(PREPARATION_LISTENING_CONVERSATION)
    private readonly transcripts: ListeningConversation,
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    /**
     * EN-122 reads fail open (`record`); AS-621: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    @Inject(RECORDING_AUTHORIZATION)
    private readonly recording: RecordingAuthorization,
    @Inject(ASSISTANT_DEMO) private readonly demo: boolean,
    @Inject(PREPARATION_ASSISTANT) private readonly assistant: boolean,
  ) {}

  async read(
    encounterId: string,
    requester: PreparationRequester,
  ): Promise<PreparationReading> {
    const encounter = await this.liveEncounter(encounterId, requester);
    // AS-245 (AS-169). The conversation leaves for a provider only with it.
    if (!(await this.recording.isAuthorized(encounter.patientId))) {
      throw new AssistantRecordingNotAuthorizedError();
    }
    // AS-648. Listening, or its transcript still on the way: proposed once it settles.
    if (await this.transcripts.settling(encounter.id)) throw new AssistantTranscriptNotSettledError(); // prettier-ignore
    const lines = (await this.transcripts.transcript(encounter.id)).filter(
      (line) => line.text.trim() !== '',
    );
    if (lines.length === 0) throw new AssistantTranscriptEmptyError();
    // AS-661, AS-666. What the pass did not hear: marked for the model, and said beside the proposal.
    const unheard = await this.transcripts.unheard(encounter.id);

    // AS-250. Read by sentence: a line of the recogniser holds more than one
    // turn. AS-612: and a sentence the voice cut is one.
    const sentences = sentencesOf(readingLinesOf(lines));
    const upToMs = lines.reduce((most, line) => Math.max(most, line.endMs), 0);
    // AS-245, AS-649. Answered from memory only for the same version of the
    // transcript: C6 moves edges and words without moving the end.
    // AS-666. And for the same stretches not heard: the model read them marked.
    const heard = `${transcriptVersion(lines)}|${unheardVersion(unheard)}`;
    const proposal = this.assistant
      ? (this.keptFor(encounter.id, heard) ??
        (await this.once(encounter.id, heard, () => this.byAssistant(encounter, lines, unheard, requester)))) // prettier-ignore
      : null;
    if (proposal) this.keep(encounter.id, heard, proposal);
    const read = proposal ?? readPreparationByRules(sentences);
    // AS-252. Counts and the reader: never a line, a phrase or a value.
    this.logger.log(
      {
        encounter_id: encounter.id,
        assistant_reader: proposal ? 'assistant' : 'rules',
        assistant_values: Object.keys(read.values).length,
        assistant_unclear: read.unclear.length,
        assistant_lines: sentences.length,
      },
      'assistant preparation read',
    );
    const { speakers, ...rest } = read;
    return {
      ...rest,
      repeated: rest.repeated ?? [],
      reader: proposal ? 'assistant' : 'rules',
      demo: proposal !== null && this.demo,
      // The screen gets the sentence and who said it: nothing of the turn.
      lines: sentences.map((line, at) => ({ startMs: line.startMs, endMs: line.endMs, text: line.text, speaker: speakers[at] ?? null })), // prettier-ignore
      upToMs,
      unheard,
    };
  }

  /** AS-245, AS-251. The assistant's reading, or null: then the rules read. */
  private async byAssistant(
    encounter: CodingEncounter,
    lines: readonly TranscriptLine[],
    unheard: readonly UnheardStretch[],
    requester: PreparationRequester,
  ): Promise<PreparationProposal | null> {
    // AS-251. The deadline of the person waiting, cleared as soon as it is read.
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new DOMException('plazo', 'TimeoutError')), PREPARATION_READING_LIMIT_MS); // prettier-ignore
    try {
      const people = await this.context.people(encounter.id);
      // EN-122. The conversation leaves for a provider: who asked, first.
      await recordExport(this.audit, {
        userId: requester.userId,
        resourceType: EXPORT_RESOURCE,
        resourceId: encounter.id,
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
      const { proposal } = await readPreparation(
        // AS-573. Asked again right before the model, not only on asking.
        { pseudonymizer: this.pseudonymizer, llm: whileAuthorized(this.llm, this.recording, encounter.patientId) }, // prettier-ignore
        {
          subject: encounter.patientId,
          names: people.patient,
          staff: people.staff,
          lines,
          // AS-661. What the pass did not hear, marked for the model.
          unheard,
          encounterId: encounter.id,
          signal: deadline.signal,
        },
      );
      return proposal;
    } catch (error) {
      // AS-573. Revoked meanwhile: refused as without it, not read by the rules.
      if (error instanceof AssistantRecordingNotAuthorizedError) throw error;
      // AS-251, AS-252. Read without it, and say why by its code alone.
      this.logger.warn(
        {
          encounter_id: encounter.id,
          error_code: error instanceof DomainError ? error.code : 'UNEXPECTED',
        },
        'assistant preparation read by the rules',
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * AS-681. The same version asked while it is being read —the server at
   * settle and a screen that reloaded— waits for that reading: one call.
   */
  private once(
    encounterId: string,
    heard: string,
    read: () => Promise<PreparationProposal | null>,
  ): Promise<PreparationProposal | null> {
    const key = `${encounterId}|${heard}`;
    const going = this.inCourse.get(key);
    if (going) return going;
    const reading = read().finally(() => this.inCourse.delete(key));
    this.inCourse.set(key, reading);
    return reading;
  }

  private keptFor(
    encounterId: string,
    heard: string,
  ): PreparationProposal | null {
    // prettier-ignore
    const kept = this.kept.get(encounterId);
    if (!kept || kept.heard !== heard) return null;
    return Date.now() - kept.at <= KEPT_READING_MS ? kept.proposal : null;
  }

  private keep(
    encounterId: string,
    heard: string,
    proposal: PreparationProposal,
  ): void {
    // prettier-ignore
    this.kept.delete(encounterId);
    this.kept.set(encounterId, { heard, at: Date.now(), proposal });
    // The oldest go first: a map, kept in the order of insertion.
    while (this.kept.size > KEPT_READINGS) {
      this.kept.delete(this.kept.keys().next().value!);
    }
  }

  /** AS-245. At a site of the requester's, still taking content; whose it is does not matter. */
  private async liveEncounter(
    encounterId: string,
    requester: PreparationRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.context.encounter(encounterId, requester.sites); // prettier-ignore
    if (!encounter) throw new AssistantEncounterNotFoundError();
    if (!acceptsNewContent(encounter.status)) {
      throw new AssistantEncounterClosedError();
    }
    return encounter;
  }
}
