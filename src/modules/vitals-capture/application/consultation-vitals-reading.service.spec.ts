import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  CodingContextReader,
  CodingEncounter,
  CodingEncounterStatus,
} from '../../../shared/clinical/coding-context.port';
import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import type { HeardLine } from '../domain/consultation-vitals';

import { ConsultationVitalsReadingService } from './consultation-vitals-reading.service';
import type {
  LlmClient,
  PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import type { ListeningConversation } from '../../../shared/listening/conversation.port';
import type { Pseudonymizer } from '../../../shared/language-model/pseudonymizer.port';
import { withStrictTrail } from '../../../shared/language-model/export-trail.fixtures';
import {
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
} from '../../../shared/domain/errors/transcript-reading.errors';
import { LlmCallFailed } from '../../../shared/domain/errors/language-model.errors';

const ENCOUNTER_ID = '01900000-0000-7000-8000-000000000002';
const DOCTOR = 'a-doctor';

/** An invented consultation: the physician by the voiceprint, the patient, a nurse. */
const LINES: HeardLine[] = [
  { startMs: 0, endMs: 4_000, text: '¿Cómo ha estado, señora Rosa Quishpe?', speaker: 'PROFESSIONAL', speakerSource: 'MODEL' }, // prettier-ignore
  { startMs: 4_000, endMs: 8_000, text: 'En la casa me salió 150 sobre 90.', speaker: 'PATIENT', speakerSource: 'MODEL' }, // prettier-ignore
  { startMs: 8_000, endMs: 12_000, text: 'Ahora la presión está en 130 sobre 85.', speaker: 'PROFESSIONAL', speakerSource: 'MODEL' }, // prettier-ignore
  { startMs: 12_000, endMs: 16_000, text: 'Pulso 72.', speaker: 'PATIENT', speakerSource: 'MODEL' }, // prettier-ignore
];

const ANSWER = {
  lines: [
    { line: 'L1', role: 'physician' },
    { line: 'L2', role: 'patient' },
    { line: 'L3', role: 'physician' },
    { line: 'L4', role: 'nursing' },
  ],
  values: [
    { field: 'systolicBp', line: 'L2', quote: '150 sobre 90', said: 150, unit: 'none', kind: 'before' }, // prettier-ignore
    { field: 'systolicBp', line: 'L3', quote: 'la presión está en 130 sobre 85', said: 130, unit: 'none', kind: 'now' }, // prettier-ignore
    { field: 'diastolicBp', line: 'L3', quote: 'la presión está en 130 sobre 85', said: 85, unit: 'none', kind: 'now' }, // prettier-ignore
    { field: 'heartRate', line: 'L4', quote: 'Pulso 72', said: 72, unit: 'none', kind: 'now' }, // prettier-ignore
  ],
  heightPosition: null,
};

function encounter(
  status: CodingEncounterStatus = 'OPEN',
  practitionerUserId = DOCTOR,
): CodingEncounter {
  // prettier-ignore
  return { id: ENCOUNTER_ID, patientId: 'patient-1', siteId: 'site-1', practitionerUserId, status, clinicalDate: 'irrelevant' }; // prettier-ignore
}

function scene(
  over: {
    /** AS-661. What the pass did not hear. */
    unheard?: { startMs: number; endMs: number }[];
    found?: CodingEncounter | null;
    lines?: HeardLine[];
    authorized?: boolean | boolean[];
    assistant?: boolean;
    llm?: () => Promise<unknown>;
    /** AS-621. What the trail answers to the EXPORT row. */
    refuseExport?: boolean;
    /** AS-648. The listening is open, or its transcript still on the way. */
    settling?: boolean;
  } = {},
) {
  const context = {
    encounter: vi.fn(() => Promise.resolve(over.found === undefined ? encounter() : over.found)), // prettier-ignore
    people: vi.fn(() => Promise.resolve({ patient: ['Rosa Quishpe'], staff: [] })), // prettier-ignore
  } as unknown as CodingContextReader;
  const store = { transcript: vi.fn(() => Promise.resolve(over.lines ?? LINES)), settling: vi.fn(() => Promise.resolve(over.settling ?? false)), unheard: vi.fn(() => Promise.resolve(over.unheard ?? [])) } as unknown as ListeningConversation; // prettier-ignore
  const pseudonymizer = {
    pseudonymize: vi.fn((input: { text: string }) =>
      Promise.resolve({
        cleared: input.text.replace('Rosa Quishpe', '[PERSONA_1]') as PseudonymizedText, // prettier-ignore
        replacements: [{ placeholder: '[PERSONA_1]', original: 'Rosa Quishpe', kind: 'PERSON' }], // prettier-ignore
        dateShiftDays: 0,
      }),
    ),
  } as unknown as Pseudonymizer;
  const llm = {
    generate: vi.fn(over.llm ?? (() => Promise.resolve({ value: ANSWER, provider: 'fake', model: 'm', requestId: 'r', runId: 'run-1' }))), // prettier-ignore
  } as unknown as LlmClient;
  const strict = withStrictTrail({ record: vi.fn(() => Promise.resolve()) }); // prettier-ignore
  const audit = over.refuseExport ? { ...strict, recordOrRefuse: () => Promise.reject(new Error('refused')) } : strict; // prettier-ignore
  const recording = {
    isAuthorized: vi.fn(() => {
      // AS-573. A list answers each check in turn, the last one after.
      const answer = over.authorized ?? true;
      if (!Array.isArray(answer)) return Promise.resolve(answer);
      return Promise.resolve(answer.length > 1 ? answer.shift()! : answer[0]!);
    }),
    grant: vi.fn(),
  } as unknown as RecordingAuthorization;
  const service = new ConsultationVitalsReadingService(context, store, pseudonymizer, llm, audit, recording, false, over.assistant ?? true); // prettier-ignore
  return {
    service,
    transcript: store.transcript as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
    unheard: store.unheard as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
    generate: llm.generate as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
    pseudonymize: pseudonymizer.pseudonymize as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
    record: audit.record as ReturnType<typeof vi.fn>,
  };
}

const REQUESTER = { userId: DOCTOR, sites: ['site-1'] as const };

afterEach(() => vi.restoreAllMocks());

describe('AS-427 AS-429 AS-431 AS-433 ConsultationVitalsReadingService', () => {
  it('AS-427 AS-429 AS-431 AS-433 reads the consultation: only what was measured now, with the voice of the physician, and the export trailed first', async () => {
    const { service, record } = scene();

    const reading = await service.read(ENCOUNTER_ID, REQUESTER);

    expect(reading).toMatchObject({
      reader: 'assistant',
      demo: false,
      upToMs: 16_000,
      values: {
        systolicBp: { value: 130, startMs: 8_000, voice: 'PHYSICIAN' },
        diastolicBp: { value: 85, voice: 'PHYSICIAN' },
        heartRate: { value: 72, startMs: 12_000, voice: null },
      },
      repeated: [],
    });
    expect(reading).not.toHaveProperty('lines');
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: 'EXPORT', resourceType: 'assistant_consultation_vitals_reading', resourceId: ENCOUNTER_ID, userId: DOCTOR })); // prettier-ignore
  });

  it('AS-427 refuses another professional, an attention out of reach, a closed one, one without the authorization and an empty transcript — before reading', async () => {
    const other = scene({ found: encounter('OPEN', 'another-doctor') });
    await expect(other.service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantNotEncounterOwnerError); // prettier-ignore
    expect(other.transcript).not.toHaveBeenCalled();
    await expect(scene({ found: null }).service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantEncounterNotFoundError); // prettier-ignore
    await expect(scene({ found: encounter('DISCHARGED') }).service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantEncounterClosedError); // prettier-ignore
    const unauthorized = scene({ authorized: false });
    await expect(unauthorized.service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(unauthorized.generate).not.toHaveBeenCalled();
    await expect(scene({ lines: [{ startMs: 0, endMs: 1_000, text: ' ' }] }).service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantTranscriptEmptyError); // prettier-ignore
  });

  it('AS-573 revoked while the reading was prepared: the model is not called and it is refused as without it', async () => {
    const revoked = scene({ authorized: [true, false] });
    await expect(revoked.service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(revoked.generate).not.toHaveBeenCalled();
    // Control: standing at both checks, the assistant reads it.
    const standing = scene({ authorized: [true, true] });
    await expect(standing.service.read(ENCOUNTER_ID, REQUESTER)).resolves.toMatchObject({ reader: 'assistant' }); // prettier-ignore
    expect(standing.generate).toHaveBeenCalledTimes(1);
  });

  it('AS-432 AS-433 AS-611 without the assistant reads by the rules whatever the voice, sends nothing and trails the reading but no export', async () => {
    const { service, generate, record } = scene({ assistant: false });

    const reading = await service.read(ENCOUNTER_ID, REQUESTER);

    expect(reading.reader).toBe('rules');
    expect(reading.values).toMatchObject({ systolicBp: { value: 130, voice: 'PHYSICIAN' }, diastolicBp: { value: 85 } }); // prettier-ignore
    // D-353 §1: the nurse's pulse, another voice, is read too, as nobody's.
    expect(reading.values.heartRate).toMatchObject({ voice: null });
    expect(generate).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: 'READ', resourceType: 'assistant_listening', resourceId: ENCOUNTER_ID, userId: DOCTOR })); // prettier-ignore
  });

  it('AS-432 the assistant on and unable to read proposes nothing: the rules do not stand in', async () => {
    const failed = scene({ llm: () => Promise.reject(new LlmCallFailed('gemini', 'provider-error', { model: 'm', raw: null })) }); // prettier-ignore
    const reading = await failed.service.read(ENCOUNTER_ID, REQUESTER);
    expect(reading).toMatchObject({ reader: 'assistant', values: {}, unclear: [], doubtful: [], repeated: [] }); // prettier-ignore
    // Control positivo: the same transcript read by the rules does give 130.
    const rules = await scene({ assistant: false }).service.read(ENCOUNTER_ID, REQUESTER); // prettier-ignore
    expect(rules.values.systolicBp?.value).toBe(130);
  });

  it('AS-621 AS-432 a trail that refuses the EXPORT row proposes nothing, and nothing reaches the pseudonymizer nor the model', async () => {
    const { service, pseudonymize, generate } = scene({ refuseExport: true });

    const reading = await service.read(ENCOUNTER_ID, REQUESTER);

    expect(reading).toMatchObject({ reader: 'assistant', values: {}, unclear: [], doubtful: [], repeated: [] }); // prettier-ignore
    expect(pseudonymize).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('AS-433 logs counts and codes, never the transcript, a phrase, a value or a name', async () => {
    const logged: unknown[][] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((...args) => void logged.push(args)); // prettier-ignore
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((...args) => void logged.push(args)); // prettier-ignore

    await scene().service.read(ENCOUNTER_ID, REQUESTER);
    await scene({ llm: () => Promise.reject(new LlmCallFailed('gemini', 'provider-error', { model: 'm', raw: null })) }).service.read(ENCOUNTER_ID, REQUESTER); // prettier-ignore

    const text = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    for (const said of ['presión', 'Quishpe', '130', '150']) {
      expect(text).not.toContain(said);
    }
  });

  it('AS-433 AS-435 the same consultation read again with nothing new said costs nothing, and still trails the reading', async () => {
    const { service, generate, record } = scene();
    await service.read(ENCOUNTER_ID, REQUESTER);
    await expect(service.read(ENCOUNTER_ID, REQUESTER)).resolves.toMatchObject({ reader: 'assistant' }); // prettier-ignore
    expect(generate).toHaveBeenCalledTimes(1);
    expect(record.mock.calls.filter(([entry]) => (entry as { action: string }).action === 'READ')).toHaveLength(2); // prettier-ignore
  });

  it('AS-435 a line relabelled since (AS-317) is read again, not answered from memory', async () => {
    const lines = LINES.map((line) => ({ ...line }));
    const { service, generate } = scene({ lines });
    await service.read(ENCOUNTER_ID, REQUESTER);
    lines[0] = {
      ...lines[0]!,
      speaker: 'PATIENT',
      speakerSource: 'PROFESSIONAL',
    };
    await service.read(ENCOUNTER_ID, REQUESTER);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('AS-435 the ten minutes count from the reading, not from each answer out of memory', async () => {
    vi.useFakeTimers();
    try {
      const { service, generate } = scene();
      await service.read(ENCOUNTER_ID, REQUESTER);
      vi.advanceTimersByTime(6 * 60_000);
      await service.read(ENCOUNTER_ID, REQUESTER);
      vi.advanceTimersByTime(6 * 60_000);
      await service.read(ENCOUNTER_ID, REQUESTER);
      expect(generate).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('AS-666 a stretch marked after a reading is read again, not from memory: the model read the other one', async () => {
    const { service, generate, unheard } = scene();
    await service.read(ENCOUNTER_ID, REQUESTER);
    await service.read(ENCOUNTER_ID, REQUESTER);
    // Control: the same stretches again cost nothing.
    expect(generate).toHaveBeenCalledTimes(1);
    unheard.mockResolvedValue([{ startMs: 41_000, endMs: 72_000 }]);
    await service.read(ENCOUNTER_ID, REQUESTER);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('AS-666 gives the stretches it read without hearing them, beside its proposal; also when the rules read; none without', async () => {
    const hole = { startMs: 41_000, endMs: 72_000 };
    expect((await scene({ unheard: [hole] }).service.read(ENCOUNTER_ID, REQUESTER)).unheard).toEqual([hole]); // prettier-ignore
    expect((await scene({ unheard: [hole], assistant: false }).service.read(ENCOUNTER_ID, REQUESTER)).unheard).toEqual([hole]); // prettier-ignore
    expect((await scene().service.read(ENCOUNTER_ID, REQUESTER)).unheard).toEqual([]); // prettier-ignore
  });

  it('AS-661 sends what the pass did not hear, marked in its place, with the rule (d286-consultation-vitals-5-unheard-1)', async () => {
    const { service, generate } = scene({
      unheard: [{ startMs: 41_000, endMs: 72_000 }],
    });
    await service.read(ENCOUNTER_ID, REQUESTER);

    const request = generate.mock.calls[0]![0] as { prompt: string; system: string; promptVersion: string }; // prettier-ignore
    expect(request.prompt).toContain('[no se oyó: 0:41 a 1:12]');
    expect(request.system).toContain('No des por dicho ni por negado');
    expect(request.promptVersion).toBe('d286-consultation-vitals-5-unheard-1');
  });

  it('AS-661 without a stretch not heard the instructions and their version are the ones before (d286-consultation-vitals-5)', async () => {
    const { service, generate } = scene();
    await service.read(ENCOUNTER_ID, REQUESTER);

    const request = generate.mock.calls[0]![0] as { prompt: string; system: string; promptVersion: string }; // prettier-ignore
    expect(request.prompt).not.toContain('no se oyó');
    expect(request.system).not.toContain('No des por dicho ni por negado');
    expect(request.promptVersion).toBe('d286-consultation-vitals-5');
  });

  it('AS-429 asks the model for the kind of each number and its answer schema refuses an unknown kind', async () => {
    const { service, generate } = scene();
    await service.read(ENCOUNTER_ID, REQUESTER);
    const request = generate.mock.calls[0]![0] as { system: string; purpose: string; answer: { safeParse: (value: unknown) => { success: boolean } } }; // prettier-ignore
    expect(request.purpose).toBe('consultation-vitals-reading');
    expect(request.system).toContain('"kind"');
    expect(request.answer.safeParse(ANSWER).success).toBe(true);
    expect(request.answer.safeParse({ ...ANSWER, values: [{ ...ANSWER.values[0], kind: 'maybe' }] }).success).toBe(false); // prettier-ignore
  });
});

describe('ConsultationVitalsReadingService — not while the transcript settles (AS-648)', () => {
  it('AS-648 read by hand with the listening open or its transcript on the way answers 409 and calls no provider', async () => {
    const { service, generate } = scene({ settling: true });

    await expect(service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantTranscriptNotSettledError); // prettier-ignore
    expect(generate).not.toHaveBeenCalled();
  });
});
