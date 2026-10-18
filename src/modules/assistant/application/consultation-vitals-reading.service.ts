import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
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
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
  AssistantRecordingNotAuthorizedError,
  AssistantTranscriptEmptyError,
} from '../domain/assistant.errors';
import {
  heardSentencesOf,
  readConsultationByRules,
  voiceOf,
  type ConsultationRole,
  type ConsultationVitalsProposal,
  type HeardLine,
  type Voice,
} from '../domain/consultation-vitals';

import { ASSISTANT_DEMO } from './diagnosis-proposal.service';
import { LLM_CLIENT, type LlmClient } from './llm-client.port';
import { LISTENING_STORE, type ListeningStore } from './listening.store';
import { PREPARATION_READING_LIMIT_MS } from './preparation-reading.service';
import { PSEUDONYMIZER, type Pseudonymizer } from './pseudonymizer.port';
import { readConsultationVitals } from './read-consultation-vitals';

/**
 * AS-428. Whether the consultation is read for Signos at all
 * (`ASSISTANT_CONSULTATION_VITALS`): off until SC-109 passes (D-286 §4).
 */
export const CONSULTATION_VITALS_ON = Symbol('CONSULTATION_VITALS_ON');

/**
 * AS-432. Whether the assistant reads it: the demonstration, or the remote
 * switch AND this reading's own (`ASSISTANT_CONSULTATION_VITALS_REMOTE`, off
 * until measured with the provider, P7). Off, the rules read the
 * physician's voice only.
 */
export const CONSULTATION_VITALS_ASSISTANT = Symbol(
  'CONSULTATION_VITALS_ASSISTANT',
);

/** AS-435. The same consultation read again with nothing new said, from memory. */
const KEPT_READING_MS = 10 * 60_000;
const KEPT_READINGS = 100;

/** AS-433 (EN-122). The trail's name: the consultation left for a provider, for Signos. */
const EXPORT_RESOURCE = 'assistant_consultation_vitals_reading';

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
  lines: {
    startMs: number;
    endMs: number;
    text: string;
    role: ConsultationRole | null;
    voice: Voice | null;
  }[];
  upToMs: number;
}

/**
 * AS-427 to AS-435 (D-286). The consultation listened to, read for the Signos
 * tab. Nothing here writes into the taking (P1), and nothing of the reading
 * is kept beyond the ten minutes of AS-435, in memory (AS-433).
 */
@Injectable()
export class ConsultationVitalsReadingService {
  private readonly logger = new Logger(ConsultationVitalsReadingService.name);
  private readonly kept = new Map<string, { upToMs: number; at: number; proposal: ConsultationVitalsProposal }>(); // prettier-ignore

  constructor(
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(LISTENING_STORE) private readonly transcripts: ListeningStore,
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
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
    const kept: HeardLine[] = (
      await this.transcripts.transcript(encounter.id)
    ).filter((line) => line.text.trim() !== '');
    if (kept.length === 0) throw new AssistantTranscriptEmptyError();

    const sentences = heardSentencesOf(kept);
    const upToMs = kept.reduce((most, line) => Math.max(most, line.endMs), 0);
    const proposal = this.assistant
      ? (this.keptFor(encounter.id, upToMs) ??
        (await this.byAssistant(encounter, kept, requester)))
      : null;
    if (proposal) this.keep(encounter.id, upToMs, proposal);
    const read = proposal ?? readConsultationByRules(sentences);
    // AS-433. Counts and the reader: never a line, a phrase or a value.
    this.logger.log(
      {
        encounter_id: encounter.id,
        assistant_reader: proposal ? 'assistant' : 'rules',
        assistant_values: Object.keys(read.values).length,
        assistant_repeated: read.repeated.length,
        assistant_lines: sentences.length,
      },
      'assistant consultation vitals read',
    );
    const { roles, ...rest } = read;
    return {
      ...rest,
      reader: proposal ? 'assistant' : 'rules',
      demo: proposal !== null && this.demo,
      lines: sentences.map((line, at) => ({
        startMs: line.startMs,
        endMs: line.endMs,
        text: line.text,
        role: roles[at] ?? null,
        voice: voiceOf(line),
      })),
      upToMs,
    };
  }

  /** AS-429, AS-432. The assistant's reading, or null: then the rules read. */
  private async byAssistant(
    encounter: CodingEncounter,
    lines: readonly HeardLine[],
    requester: ConsultationVitalsRequester,
  ): Promise<ConsultationVitalsProposal | null> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new DOMException('plazo', 'TimeoutError')), PREPARATION_READING_LIMIT_MS); // prettier-ignore
    try {
      const people = await this.context.people(encounter.id);
      // AS-433 (EN-122). The conversation leaves for a provider: who asked, first.
      await this.audit.record({
        userId: requester.userId,
        resourceType: EXPORT_RESOURCE,
        resourceId: encounter.id,
        action: 'EXPORT',
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
      const { proposal } = await readConsultationVitals(
        { pseudonymizer: this.pseudonymizer, llm: this.llm },
        {
          subject: encounter.patientId,
          names: people.patient,
          staff: people.staff,
          lines,
          encounterId: encounter.id,
          signal: deadline.signal,
        },
      );
      return proposal;
    } catch (error) {
      this.logger.warn(
        {
          encounter_id: encounter.id,
          error_code: error instanceof DomainError ? error.code : 'UNEXPECTED',
        },
        'assistant consultation vitals read by the rules',
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private keptFor(
    encounterId: string,
    upToMs: number,
  ): ConsultationVitalsProposal | null {
    const kept = this.kept.get(encounterId);
    if (!kept || kept.upToMs !== upToMs) return null;
    return Date.now() - kept.at <= KEPT_READING_MS ? kept.proposal : null;
  }

  private keep(
    encounterId: string,
    upToMs: number,
    proposal: ConsultationVitalsProposal,
  ): void {
    this.kept.delete(encounterId);
    this.kept.set(encounterId, { upToMs, at: Date.now(), proposal });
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
