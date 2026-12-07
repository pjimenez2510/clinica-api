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
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import { transcriptVersion } from '../../../shared/listening/citation';
import {
  heardSentencesOf,
  readConsultationByRules,
  type ConsultationVitalsProposal,
  type HeardLine,
} from '../domain/consultation-vitals';
import { type UnheardStretch } from '../../../shared/listening/transcript';

import { whileAuthorized } from '../../../shared/language-model/authorized-llm';
import {
  CONSULTATION_VITALS_LLM,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import {
  LISTENING_CONVERSATION,
  type ListeningConversation,
} from '../../../shared/listening/conversation.port';
import { PREPARATION_READING_LIMIT_MS } from './preparation-reading.service';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../../shared/language-model/pseudonymizer.port';
import { readConsultationVitals } from './read-consultation-vitals';
import { recordExport } from '../../../shared/language-model/export-trail';
import {
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
} from '../../../shared/domain/errors/transcript-reading.errors';
import { unheardVersion } from '../../../shared/listening/marked-lines';
import { ASSISTANT_DEMO } from '../../../shared/config/assistant-demo';

/**
 * AS-428. Whether the consultation is read for Signos at all
 * (`ASSISTANT_CONSULTATION_VITALS`): off until SC-109 passes (D-286 §4).
 */
export const CONSULTATION_VITALS_ON = Symbol('CONSULTATION_VITALS_ON');

/**
 * AS-432. Whether the assistant reads it: the demonstration, or the remote
 * switch AND this reading's own (`ASSISTANT_CONSULTATION_VITALS_REMOTE`, off
 * until measured with the provider, P7). Off, the rules read the
 * physician's voice only — for the harness and the tests: an installation
 * never switches it on that way (AS-439).
 */
export const CONSULTATION_VITALS_ASSISTANT = Symbol(
  'CONSULTATION_VITALS_ASSISTANT',
);

/** AS-435. The same consultation read again with nothing new said, from memory. */
const KEPT_READING_MS = 10 * 60_000;
const KEPT_READINGS = 100;

/** AS-433 (EN-122). The trail's name: the consultation left for a provider, for Signos. */
const EXPORT_RESOURCE = 'assistant_consultation_vitals_reading';
/** AS-433. Every reading reads the transcript: the trail of reading it. */
const READ_RESOURCE = 'assistant_listening';

/** AS-427. Who asks: where they write the vitals AND use the assistant. */
export interface ConsultationVitalsRequester {
  userId: string;
  sites: 'all' | readonly string[];
  ip?: string;
  userAgent?: string;
}

/** AS-427. What the screen receives. */
export interface ConsultationVitalsReading extends Omit<
  ConsultationVitalsProposal,
  'roles'
> {
  reader: 'assistant' | 'rules';
  demo: boolean;
  upToMs: number;
  /** AS-666. The stretches the reading did not hear: the same the model read marked. */
  unheard: UnheardStretch[];
}

/**
 * AS-427 to AS-435 (D-286). The consultation listened to, read for the Signos
 * tab. Nothing here writes into the taking (P1), and nothing of the reading
 * is kept beyond the ten minutes of AS-435, in memory (AS-433).
 */
@Injectable()
export class ConsultationVitalsReadingService {
  private readonly logger = new Logger(ConsultationVitalsReadingService.name);
  private readonly kept = new Map<string, { heard: string; at: number; proposal: ConsultationVitalsProposal }>(); // prettier-ignore

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    // AS-596. One conversation: the turns, with the switch on.
    @Inject(LISTENING_CONVERSATION)
    private readonly transcripts: ListeningConversation,
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(CONSULTATION_VITALS_LLM) private readonly llm: LlmClient,
    /**
     * EN-122 reads fail open (`record`); AS-621: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    @Inject(RECORDING_AUTHORIZATION)
    private readonly recording: RecordingAuthorization,
    @Inject(ASSISTANT_DEMO) private readonly demo: boolean,
    @Inject(CONSULTATION_VITALS_ASSISTANT) private readonly assistant: boolean,
  ) {}

  async read(
    encounterId: string,
    requester: ConsultationVitalsRequester,
  ): Promise<ConsultationVitalsReading> {
    const encounter = await this.ownEncounter(encounterId, requester);
    // AS-427 (AS-169). The conversation is read only with it.
    if (!(await this.recording.isAuthorized(encounter.patientId))) {
      throw new AssistantRecordingNotAuthorizedError();
    }
    // AS-648. Listening, or its transcript still on the way: proposed once it settles.
    if (await this.transcripts.settling(encounter.id)) throw new AssistantTranscriptNotSettledError(); // prettier-ignore
    const kept: HeardLine[] = (
      await this.transcripts.transcript(encounter.id)
    ).filter((line) => line.text.trim() !== '');
    if (kept.length === 0) throw new AssistantTranscriptEmptyError();
    // AS-661, AS-666. What the pass did not hear: marked for the model, and said beside the proposal.
    const unheard = await this.transcripts.unheard(encounter.id);
    // AS-433. Whoever reads it, the transcript was read: as reading it.
    await this.audit.record({
      userId: requester.userId,
      resourceType: READ_RESOURCE,
      resourceId: encounter.id,
      action: 'READ',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });

    const sentences = heardSentencesOf(kept);
    const upToMs = kept.reduce((most, line) => Math.max(most, line.endMs), 0);
    // AS-435, AS-649. Answered from memory only for the same version of the
    // transcript: nothing new said, nobody relabelled a turn, C6 moved nothing.
    // AS-666. And for the same stretches not heard: the model read them marked.
    const heard = `${transcriptVersion(kept)}|${unheardVersion(unheard)}`;
    const fromMemory = this.assistant
      ? this.keptFor(encounter.id, heard)
      : null;
    const proposal = this.assistant
      ? (fromMemory ??
        (await this.byAssistant(encounter, kept, unheard, requester)))
      : null;
    if (proposal && !fromMemory) this.keep(encounter.id, heard, proposal);
    // AS-432. The assistant on for this and unable to read: nothing is
    // proposed — the rules do not stand in, they read worse what is not now.
    const read = this.assistant
      ? (proposal ?? readConsultationByRules([]))
      : readConsultationByRules(sentences);
    // AS-433. Counts and the reader: never a line, a phrase or a value.
    this.logger.log(
      {
        encounter_id: encounter.id,
        assistant_reader: this.assistant ? 'assistant' : 'rules',
        assistant_read: this.assistant ? proposal !== null : true,
        assistant_values: Object.keys(read.values).length,
        assistant_repeated: read.repeated.length,
        assistant_lines: sentences.length,
      },
      'assistant consultation vitals read',
    );
    return {
      values: read.values,
      heightPosition: read.heightPosition,
      unclear: read.unclear,
      doubtful: read.doubtful,
      repeated: read.repeated,
      reader: this.assistant ? 'assistant' : 'rules',
      demo: proposal !== null && this.demo,
      upToMs,
      unheard,
    };
  }

  /** AS-429, AS-432. The assistant's reading, or null: then nothing is proposed. */
  private async byAssistant(
    encounter: CodingEncounter,
    lines: readonly HeardLine[],
    unheard: readonly UnheardStretch[],
    requester: ConsultationVitalsRequester,
  ): Promise<ConsultationVitalsProposal | null> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new DOMException('plazo', 'TimeoutError')), PREPARATION_READING_LIMIT_MS); // prettier-ignore
    try {
      const people = await this.context.people(encounter.id);
      // AS-433 (EN-122). The conversation leaves for a provider: who asked, first.
      await recordExport(this.audit, {
        userId: requester.userId,
        resourceType: EXPORT_RESOURCE,
        resourceId: encounter.id,
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
      const { proposal } = await readConsultationVitals(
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
      // AS-573. Revoked meanwhile: refused as without it.
      if (error instanceof AssistantRecordingNotAuthorizedError) throw error;
      this.logger.warn(
        {
          encounter_id: encounter.id,
          error_code: error instanceof DomainError ? error.code : 'UNEXPECTED',
        },
        'assistant consultation vitals not read: nothing proposed',
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private keptFor(
    encounterId: string,
    heard: string,
  ): ConsultationVitalsProposal | null {
    const kept = this.kept.get(encounterId);
    if (!kept || kept.heard !== heard) return null;
    return Date.now() - kept.at <= KEPT_READING_MS ? kept.proposal : null;
  }

  private keep(
    encounterId: string,
    heard: string,
    proposal: ConsultationVitalsProposal,
  ): void {
    this.kept.delete(encounterId);
    this.kept.set(encounterId, { heard, at: Date.now(), proposal });
    while (this.kept.size > KEPT_READINGS) {
      this.kept.delete(this.kept.keys().next().value!);
    }
  }

  /** AS-427. The attention's own professional, at a site of theirs, still taking content. */
  private async ownEncounter(
    encounterId: string,
    requester: ConsultationVitalsRequester,
  ): Promise<CodingEncounter> {
    const encounter = await this.context.encounter(encounterId, requester.sites); // prettier-ignore
    if (!encounter) throw new AssistantEncounterNotFoundError();
    if (encounter.practitionerUserId !== requester.userId) {
      throw new AssistantNotEncounterOwnerError();
    }
    if (!acceptsNewContent(encounter.status)) {
      throw new AssistantEncounterClosedError();
    }
    return encounter;
  }
}
