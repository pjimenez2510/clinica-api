import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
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
import type {
  DictatedVitalField,
  DictatedVitals,
} from '../domain/dictated-vitals';
import type { PreparationProposal } from '../domain/preparation-reading';

import { LLM_CLIENT, type LlmClient } from './llm-client.port';
import { PREPARATION_READING_LIMIT_MS } from './preparation-reading.service';
import { PSEUDONYMIZER, type Pseudonymizer } from './pseudonymizer.port';
import { readPreparation } from './read-preparation';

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
    @Inject(ACCESS_AUDIT_RECORDER) private readonly audit: AccessAuditRecorder,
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
      await this.audit.record({
        userId: author.userId,
        resourceType: EXPORT_RESOURCE,
        resourceId: encounter.id,
        action: 'EXPORT',
        ip: author.ip,
        userAgent: author.userAgent,
      });
      const { proposal } = await readPreparation(
        { pseudonymizer: this.pseudonymizer, llm: this.llm },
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

/** The two halves of a pressure: one taking, so one source (revisión clínica G3). */
const PRESSURE: readonly DictatedVitalField[] = ['systolicBp', 'diastolicBp'];

/**
 * AS-457. The assistant's reading first, checked against the rules:
 * - a sign both read with different values is typed by hand (G3): «le late a
 *   setenta y dos, no, el pulso ochenta y dos» is 82 for the rules;
 * - a sign the assistant named but did not believe —unclear, said twice, or
 *   naming another sign— is typed by hand too: «setenta y dos kilos con
 *   quinientos» left unclear by the model is 72 for the rules, and 72.5 was
 *   said (real provider, 18-10-2026);
 * - a sign the assistant did not mention at all is the rules';
 * - a pressure comes whole from one source, systolic above diastolic.
 */
export function mergeDictation(
  assistant: PreparationProposal,
  rules: DictatedVitals,
): DictatedVitals {
  const byModel: DictatedVitals['signs'] = {};
  for (const [field, proposed] of Object.entries(assistant.values)) {
    if (proposed) byModel[field as DictatedVitalField] = proposed.value;
  }
  const doubt = new Set<DictatedVitalField>([
    ...assistant.unclear,
    ...assistant.doubtful.map((each) => each.field),
    ...(assistant.repeated ?? []).map((each) => each.field),
    ...rules.unclear,
  ]);
  for (const [field, value] of Object.entries(rules.signs)) {
    const key = field as DictatedVitalField;
    const model = byModel[key];
    if (model !== undefined && value !== undefined && Math.abs(model - value) > 0.05) doubt.add(key); // prettier-ignore
  }
  const signs: DictatedVitals['signs'] = {};
  for (const [field, value] of Object.entries(byModel)) {
    const key = field as DictatedVitalField;
    if (!doubt.has(key) && !PRESSURE.includes(key)) signs[key] = value;
  }
  for (const [field, value] of Object.entries(rules.signs)) {
    const key = field as DictatedVitalField;
    if (value !== undefined && !doubt.has(key) && !PRESSURE.includes(key) && signs[key] === undefined) signs[key] = value; // prettier-ignore
  }
  // The pressure: the model's pair, else the rules' pair, never one of each.
  const pressureDoubt = PRESSURE.some((each) => doubt.has(each));
  const pair = (from: DictatedVitals['signs']) =>
    from.systolicBp !== undefined && from.diastolicBp !== undefined && from.systolicBp > from.diastolicBp // prettier-ignore
      ? { systolicBp: from.systolicBp, diastolicBp: from.diastolicBp }
      : null;
  const named = PRESSURE.some((each) => byModel[each] !== undefined || rules.signs[each] !== undefined); // prettier-ignore
  const pressure = pressureDoubt ? null : (pair(byModel) ?? (PRESSURE.some((each) => byModel[each] !== undefined) ? null : pair(rules.signs))); // prettier-ignore
  if (pressure) Object.assign(signs, pressure);
  else if (named) for (const each of PRESSURE) doubt.add(each);
  const unclear = [...doubt].filter((field) => signs[field] === undefined);
  const heightPosition =
    assistant.heightPosition?.value ?? rules.heightPosition;
  return {
    signs,
    unclear,
    ...(heightPosition ? { heightPosition } : {}),
  };
}
