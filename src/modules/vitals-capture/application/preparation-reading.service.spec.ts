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
} from '../../../shared/domain/errors/encounter-access.errors';

import type {
  LlmClient,
  PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import type { ListeningConversation } from '../../../shared/listening/conversation.port';
import { PreparationReadingService } from './preparation-reading.service';
import type { Pseudonymizer } from '../../../shared/language-model/pseudonymizer.port';
import { withStrictTrail } from '../../../shared/language-model/export-trail.fixtures';
import {
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
} from '../../../shared/domain/errors/transcript-reading.errors';
import { type TranscriptLine } from '../../../shared/listening/marked-lines';
import {
  LlmCallFailed,
  PseudonymizerFailedError,
} from '../../../shared/domain/errors/language-model.errors';

const ENCOUNTER_ID = '01900000-0000-7000-8000-000000000001';
const LINES: TranscriptLine[] = [
  { startMs: 0, endMs: 3_000, text: '¿Qué le trae por aquí, señora Rosa Quishpe?' }, // prettier-ignore
  { startMs: 3_000, endMs: 6_000, text: 'Me duele la espalda y el pecho.' },
  { startMs: 6_000, endMs: 9_000, text: 'Presión 120 sobre 80, pulso 72.' },
];

function encounter(status: CodingEncounterStatus = 'OPEN'): CodingEncounter {
  return {
    id: ENCOUNTER_ID,
    patientId: 'patient-1',
    siteId: 'site-1',
    practitionerUserId: 'a-doctor',
    status,
    clinicalDate: 'irrelevant',
  };
}

/** The model's answer for LINES, as a provider would give it. */
const ANSWER = {
  lines: [
    { line: 'L1', speaker: 'nursing' },
    { line: 'L2', speaker: 'patient' },
    { line: 'L3', speaker: 'nursing' },
  ],
  values: [
    { field: 'systolicBp', line: 'L3', quote: 'Presión 120 sobre 80', said: 120, unit: 'none' }, // prettier-ignore
    { field: 'diastolicBp', line: 'L3', quote: 'Presión 120 sobre 80', said: 80, unit: 'none' }, // prettier-ignore
    {
      field: 'heartRate',
      line: 'L3',
      quote: 'pulso 72',
      said: 72,
      unit: 'none',
    },
  ],
  heightPosition: null,
};

function scene(
  over: {
    /** AS-661. What the pass did not hear. */
    unheard?: { startMs: number; endMs: number }[];
    found?: CodingEncounter | null;
    lines?: TranscriptLine[];
    authorized?: boolean | boolean[];
    assistant?: boolean;
    llm?: () => Promise<unknown>;
    pseudonymizer?: () => Promise<unknown>;
    /** AS-621. What the trail answers to the EXPORT row. */
    refuseExport?: boolean;
    /** AS-648. The listening is open, or its transcript still on the way. */
    settling?: boolean;
  } = {},
) {
  const context = {
    encounter: vi.fn(() => Promise.resolve(over.found === undefined ? encounter() : over.found)), // prettier-ignore
    people: vi.fn(() => Promise.resolve({ patient: ['Rosa Quishpe'], staff: ['Carmen Salazar'] })), // prettier-ignore
  } as unknown as CodingContextReader;
  const store = { transcript: vi.fn(() => Promise.resolve(over.lines ?? LINES)), settling: vi.fn(() => Promise.resolve(over.settling ?? false)), unheard: vi.fn(() => Promise.resolve(over.unheard ?? [])) } as unknown as ListeningConversation; // prettier-ignore
  const pseudonymizer = {
    pseudonymize: vi.fn(
      over.pseudonymizer ??
        ((input: { text: string }) =>
          Promise.resolve({
            cleared: input.text.replace('Rosa Quishpe', '[PERSONA_1]') as PseudonymizedText, // prettier-ignore
            replacements: [{ placeholder: '[PERSONA_1]', original: 'Rosa Quishpe', kind: 'PERSON' }], // prettier-ignore
            dateShiftDays: 0,
          })),
    ),
  } as unknown as Pseudonymizer;
  const llm = {
    generate: vi.fn(
      over.llm ?? (() => Promise.resolve({ value: ANSWER, provider: 'fake', model: 'm', requestId: 'r', runId: 'run-1' })), // prettier-ignore
    ),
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
  const service = new PreparationReadingService(
    context,
    store,
    pseudonymizer,
    llm,
    audit,
    recording,
    false,
    over.assistant ?? true,
  );
  return {
    service,
    pseudonymize: pseudonymizer.pseudonymize as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
    generate: llm.generate as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
    record: audit.record as ReturnType<typeof vi.fn>,
    transcript: store.transcript as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
    unheard: store.unheard as ReturnType<typeof vi.fn>, // eslint-disable-line @typescript-eslint/unbound-method
  };
}

const REQUESTER = { userId: 'nurse', sites: ['site-1'] as const };

afterEach(() => vi.restoreAllMocks());

describe('AS-245 AS-251 AS-252 PreparationReadingService', () => {
  it('AS-245 reads the preparation’s transcript with the assistant: values with their phrase, speakers, the reason, and the export trailed', async () => {
    const { service, record, pseudonymize } = scene();

    const reading = await service.read(ENCOUNTER_ID, REQUESTER);

    expect(reading).toMatchObject({
      reader: 'assistant',
      demo: false,
      upToMs: 9_000,
      values: {
        systolicBp: {
          value: 120,
          startMs: 6_000,
          quote: 'Presión 120 sobre 80',
        },
        heartRate: { value: 72, startMs: 6_000, quote: 'pulso 72' },
      },
      unclear: [],
    });
    expect(reading.lines.map((line) => line.speaker)).toEqual(['nursing', 'patient', 'nursing']); // prettier-ignore
    expect(pseudonymize).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'patient-1', names: ['Rosa Quishpe'], staff: ['Carmen Salazar'] }), // prettier-ignore
      expect.anything(),
    );
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: 'EXPORT', resourceType: 'assistant_preparation_reading', resourceId: ENCOUNTER_ID })); // prettier-ignore
  });

  it('AS-245 refuses an attention out of reach, a closed one, one without the authorization, and an empty transcript — before reading', async () => {
    await expect(scene({ found: null }).service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantEncounterNotFoundError); // prettier-ignore
    await expect(scene({ found: encounter('DISCHARGED') }).service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantEncounterClosedError); // prettier-ignore
    const unauthorized = scene({ authorized: false });
    await expect(unauthorized.service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(unauthorized.generate).not.toHaveBeenCalled();
    const empty = scene({ lines: [{ startMs: 0, endMs: 1_000, text: '  ' }] });
    await expect(empty.service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantTranscriptEmptyError); // prettier-ignore
  });

  it('AS-573 revoked while the reading was prepared: the model is not called and it is refused as without it, not read by the rules', async () => {
    const revoked = scene({ authorized: [true, false] });
    await expect(revoked.service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(revoked.generate).not.toHaveBeenCalled();
    // Control: standing at both checks, the assistant reads it.
    const standing = scene({ authorized: [true, true] });
    await expect(standing.service.read(ENCOUNTER_ID, REQUESTER)).resolves.toMatchObject({ reader: 'assistant' }); // prettier-ignore
    expect(standing.generate).toHaveBeenCalledTimes(1);
  });

  it('AS-251 without the assistant reads with the rules, sends nothing and trails no export', async () => {
    const { service, pseudonymize, generate, record } = scene({
      assistant: false,
    });

    const reading = await service.read(ENCOUNTER_ID, REQUESTER);

    expect(reading).toMatchObject({
      reader: 'rules',
      values: { systolicBp: { value: 120 }, diastolicBp: { value: 80 }, heartRate: { value: 72 } }, // prettier-ignore
    });
    expect(reading.lines.map((line) => line.speaker)).toEqual([null, null, null]); // prettier-ignore
    expect(pseudonymize).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('AS-251 falls back to the rules when the pseudonymizer or the provider fail', async () => {
    const cleared = scene({ pseudonymizer: () => Promise.reject(new PseudonymizerFailedError('unavailable')) }); // prettier-ignore
    await expect(cleared.service.read(ENCOUNTER_ID, REQUESTER)).resolves.toMatchObject({ reader: 'rules' }); // prettier-ignore
    expect(cleared.generate).not.toHaveBeenCalled();

    const failed = scene({ llm: () => Promise.reject(new LlmCallFailed('gemini', 'provider-error', { model: 'm', raw: null })) }); // prettier-ignore
    await expect(failed.service.read(ENCOUNTER_ID, REQUESTER)).resolves.toMatchObject({ reader: 'rules', values: { heartRate: { value: 72 } } }); // prettier-ignore
  });

  it('AS-621 AS-251 a trail that refuses the EXPORT row reads with the rules, and nothing reaches the pseudonymizer nor the model', async () => {
    const { service, pseudonymize, generate } = scene({ refuseExport: true });

    const reading = await service.read(ENCOUNTER_ID, REQUESTER);

    expect(reading).toMatchObject({ reader: 'rules', values: { systolicBp: { value: 120 }, heartRate: { value: 72 } } }); // prettier-ignore
    expect(pseudonymize).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('AS-251 gives up on the assistant after 20 s and reads with the rules', async () => {
    vi.useFakeTimers();
    try {
      const { service } = scene({
        llm: (request?: unknown) =>
          new Promise((_, reject) => {
            const signal = (request as { signal: AbortSignal }).signal;
            signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      });
      const reading = service.read(ENCOUNTER_ID, REQUESTER);
      await vi.advanceTimersByTimeAsync(20_000);
      await expect(reading).resolves.toMatchObject({ reader: 'rules' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('AS-252 logs counts and codes, never the transcript, a phrase or a name', async () => {
    const logged: unknown[][] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((...args) => void logged.push(args)); // prettier-ignore
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((...args) => void logged.push(args)); // prettier-ignore

    await scene().service.read(ENCOUNTER_ID, REQUESTER);
    await scene({ llm: () => Promise.reject(new LlmCallFailed('gemini', 'provider-error', { model: 'm', raw: null })) }).service.read(ENCOUNTER_ID, REQUESTER); // prettier-ignore

    const text = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    for (const said of ['espalda', 'Presión', 'Quishpe', '120']) {
      expect(text).not.toContain(said);
    }
  });
});

describe('PreparationReadingService, revisión', () => {
  it('AS-245 the same preparation read again with nothing new said costs nothing', async () => {
    const { service, generate } = scene();
    await service.read(ENCOUNTER_ID, REQUESTER);
    await expect(service.read(ENCOUNTER_ID, REQUESTER)).resolves.toMatchObject({ reader: 'assistant' }); // prettier-ignore
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('AS-245 AS-596 the same end, but the lines changed (the final pass joined two turns): read again, not from memory', async () => {
    const before = [
      { startMs: 0, endMs: 3_000, text: 'presión', speaker: 'PROFESSIONAL' as const, speakerSource: 'MODEL' as const, definitive: true as const, turnStartMs: 0 }, // prettier-ignore
      { startMs: 4_000, endMs: 6_000, text: '150 con 100', speaker: 'PROFESSIONAL' as const, speakerSource: 'MODEL' as const, definitive: true as const, turnStartMs: 4_000 }, // prettier-ignore
    ];
    const joined = [
      { ...before[0]!, endMs: 6_000, text: 'presión 150 con 100' },
    ];
    const { service, generate, transcript } = scene({ lines: before });
    await service.read(ENCOUNTER_ID, REQUESTER);
    transcript.mockResolvedValue(joined);
    await service.read(ENCOUNTER_ID, REQUESTER);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('AS-245 AS-649 C6 moved an edge and kept the end: another version, read again, not from memory', async () => {
    const listening = [
      { startMs: 0, endMs: 3_000, text: 'temperatura', speaker: 'PROFESSIONAL' as const }, // prettier-ignore
      { startMs: 3_000, endMs: 5_000, text: '36.5', speaker: 'PROFESSIONAL' as const }, // prettier-ignore
    ];
    const { service, generate, transcript } = scene({ lines: listening });
    await service.read(ENCOUNTER_ID, REQUESTER);
    await service.read(ENCOUNTER_ID, REQUESTER);
    // Control: the very same version again costs nothing.
    expect(generate).toHaveBeenCalledTimes(1);
    transcript.mockResolvedValue([{ ...listening[0]!, endMs: 2_980 }, { ...listening[1]!, startMs: 2_990 }]); // prettier-ignore
    await service.read(ENCOUNTER_ID, REQUESTER);
    expect(generate).toHaveBeenCalledTimes(2);
  });
});

describe('AS-467 the preparation proposes no reason for the visit (D-292 §1)', () => {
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

  it('AS-661 sends what the pass did not hear, marked in its place, with the rule (b3-preparation-8-unheard-1)', async () => {
    const { service, generate } = scene({
      unheard: [{ startMs: 41_000, endMs: 72_000 }],
    });
    await service.read(ENCOUNTER_ID, REQUESTER);

    const request = generate.mock.calls[0]![0] as { prompt: string; system: string; promptVersion: string }; // prettier-ignore
    expect(request.prompt).toContain('[no se oyó: 0:41 a 1:12]');
    expect(request.system).toContain('No des por dicho ni por negado');
    expect(request.promptVersion).toBe('b3-preparation-8-unheard-1');
  });

  it('AS-661 without a stretch not heard the instructions and their version are the ones before (b3-preparation-8)', async () => {
    const { service, generate } = scene();
    await service.read(ENCOUNTER_ID, REQUESTER);

    const request = generate.mock.calls[0]![0] as { prompt: string; system: string; promptVersion: string }; // prettier-ignore
    expect(request.prompt).not.toContain('no se oyó');
    expect(request.system).not.toContain('No des por dicho ni por negado');
    expect(request.promptVersion).toBe('b3-preparation-8');
  });

  it('AS-467 the model is not asked for the reason (b3-preparation-6), and one it gives is not proposed: AS-249, AS-281, AS-282, AS-294 and AS-460 are retired', async () => {
    const said = 'El paciente acude porque le duele la cabeza.';
    const lines = [
      { startMs: 0, endMs: 3_000, text: said },
      { startMs: 3_000, endMs: 6_000, text: 'Me duele la espalda y el pecho desde ayer.' }, // prettier-ignore
    ];
    // A model that still answers one, as an older prompt asked.
    const answer = { lines: [{ line: 'L1', speaker: 'nursing' }, { line: 'L2', speaker: 'patient' }], values: [], heightPosition: null, complaint: { line: 'L2', quote: 'Me duele la espalda', written: 'Dolor de espalda' } }; // prettier-ignore
    const { service, generate } = scene({
      lines,
      llm: () => Promise.resolve({ value: answer, provider: 'fake', model: 'm', requestId: 'r', runId: 'run-1' }), // prettier-ignore
    });

    const reading = await service.read(ENCOUNTER_ID, REQUESTER);

    const request = generate.mock.calls[0]![0] as { promptVersion: string; system: string }; // prettier-ignore
    expect(request.promptVersion).toBe('b3-preparation-8');
    expect(request.system).not.toMatch(/complaint|motivo/i);
    expect(reading).not.toHaveProperty('complaint');
  });
});

describe('PreparationReadingService — not while the transcript settles (AS-648)', () => {
  it('AS-648 read by hand with the preparation still listening or its transcript on the way answers 409 and calls no provider', async () => {
    const { service, generate } = scene({ settling: true });

    await expect(service.read(ENCOUNTER_ID, REQUESTER)).rejects.toBeInstanceOf(AssistantTranscriptNotSettledError); // prettier-ignore
    expect(generate).not.toHaveBeenCalled();
  });
});

describe('AS-681 one reading in course per version is shared', () => {
  it('AS-681 two readings of the same version at once (the server at settle, the screen reloaded): one call to the model, the same proposal', async () => {
    let answer!: (value: unknown) => void;
    const { service, generate } = scene({
      llm: () => new Promise((resolve) => (answer = resolve)),
    });

    const first = service.read(ENCOUNTER_ID, REQUESTER);
    const second = service.read(ENCOUNTER_ID, REQUESTER);
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    answer({ value: ANSWER, provider: 'fake', model: 'm', requestId: 'r', runId: 'run-1' }); // prettier-ignore

    const [a, b] = await Promise.all([first, second]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(b.values).toEqual(a.values);
    expect(b.reader).toBe('assistant');
  });

  it('AS-681 control: another version while one is in course is read on its own', async () => {
    const answers: ((value: unknown) => void)[] = [];
    const { service, generate, transcript } = scene({
      llm: () => new Promise((resolve) => answers.push(resolve)),
    });

    const first = service.read(ENCOUNTER_ID, REQUESTER);
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    transcript.mockResolvedValue([{ ...LINES[0]!, text: `${LINES[0]!.text} otra` }, ...LINES.slice(1)]); // prettier-ignore
    const second = service.read(ENCOUNTER_ID, REQUESTER);
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
    for (const answer of answers) answer({ value: ANSWER, provider: 'fake', model: 'm', requestId: 'r', runId: 'run-1' }); // prettier-ignore
    await Promise.all([first, second]);
  });
});
