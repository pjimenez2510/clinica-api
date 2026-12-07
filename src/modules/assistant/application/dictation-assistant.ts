import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
  type AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  CODING_CONTEXT_READER,
  type CodingContextReader,
  type CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import { DomainError } from '../../../shared/domain/errors/domain-error';
import type { PreparationProposal } from '../domain/preparation-reading';

import { whileAuthorized } from '../../../shared/language-model/authorized-llm';
import {
  LLM_CLIENT,
  type LlmClient,
} from '../../../shared/language-model/llm-client.port';
import { PREPARATION_READING_LIMIT_MS } from './preparation-reading.service';
import {
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../../shared/language-model/pseudonymizer.port';
import { readPreparation } from './read-preparation';
import { recordExport } from '../../../shared/language-model/export-trail';

/**
 * AS-458. Whether the provider may read a dictation: the fake provider, or
 * `ASSISTANT_ALLOW_REMOTE` AND `ASSISTANT_DICTATION_REMOTE`.
 */
export const DICTATION_ASSISTANT_ON = Symbol('DICTATION_ASSISTANT_ON');

/** Below this, the model is not even asked: the rules read at once. */
const MIN_ASSISTANT_MS = 3_000;

/** The audit trail's name (EN-122): a dictation left for a provider. */
const EXPORT_RESOURCE = 'assistant_vitals_dictation';

/** AS-458. Who dictates, for the export trail. */
export interface DictationAuthor {
  userId: string;
  ip?: string;
  userAgent?: string;
}

/**
 * AS-457, AS-458 (E27). The dictated vital signs read by the assistant with
 * the preparation's reader (AS-245 to AS-250): only what the copied phrase
 * backs is believed. Null whenever it may not or could not read —switch off,
 * no authorization to record, the provider failed or was late—: then the
 * rules read, and the person dictating never sees an error for it.
 */
@Injectable()
export class DictationAssistant {
  private readonly logger = new Logger(DictationAssistant.name);

  constructor(
    @Inject(DICTATION_ASSISTANT_ON) private readonly on: boolean,
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(RECORDING_AUTHORIZATION)
    private readonly recording: RecordingAuthorization,
    /**
     * EN-122 reads fail open (`record`); AS-621: the EXPORT to a provider
     * fails closed (`recordOrRefuse`, through `recordExport`).
     */
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder & AccessAuditStrictRecorder,
    @Inject(PSEUDONYMIZER) private readonly pseudonymizer: Pseudonymizer,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
  ) {}

  async read(
    encounter: CodingEncounter,
    heard: { text: string; seconds: number },
    author: DictationAuthor | undefined,
    signal?: AbortSignal,
    /** M2. What the route has left: the person dictating never waits into an error. */
    budgetMs: number = PREPARATION_READING_LIMIT_MS,
  ): Promise<PreparationProposal | null> {
    const limitMs = Math.min(PREPARATION_READING_LIMIT_MS, budgetMs);
    if (!this.on || !author || limitMs < MIN_ASSISTANT_MS) return null;
    // AS-251. The deadline of the person waiting, from here (M6): the checks
    // below spend it too. The screen giving up ends it as well.
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new DOMException('plazo', 'TimeoutError')), limitMs); // prettier-ignore
    const gone = () => deadline.abort(signal?.reason);
    signal?.addEventListener('abort', gone, { once: true });
    try {
      // AS-458 (AS-169). Nothing said leaves without it.
      if (!(await this.recording.isAuthorized(encounter.patientId)))
        return null;
      const people = await this.context.people(encounter.id);
      // EN-122. The dictation leaves for a provider: who asked, first.
      await recordExport(this.audit, {
        userId: author.userId,
        resourceType: EXPORT_RESOURCE,
        resourceId: encounter.id,
        ip: author.ip,
        userAgent: author.userAgent,
      });
      const { proposal } = await readPreparation(
        // AS-573. Asked again right before the model: revoked meanwhile,
        // the rules read, as without it.
        { pseudonymizer: this.pseudonymizer, llm: whileAuthorized(this.llm, this.recording, encounter.patientId) }, // prettier-ignore
        {
          subject: encounter.patientId,
          names: people.patient,
          staff: people.staff,
          lines: [
            {
              startMs: 0,
              endMs: Math.round(heard.seconds * 1000),
              text: heard.text,
            },
          ],
          encounterId: encounter.id,
          signal: deadline.signal,
          dictated: true,
        },
      );
      return proposal;
    } catch (error) {
      // AS-457. The rules read; why, by its code alone (AS-184).
      this.logger.warn(
        {
          encounter_id: encounter.id,
          error_code: error instanceof DomainError ? error.code : 'UNEXPECTED',
        },
        'assistant dictation read by the rules',
      );
      return null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', gone);
    }
  }
}
