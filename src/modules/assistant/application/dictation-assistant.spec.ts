import { describe, expect, it, vi } from 'vitest';

import type {
  CodingContextReader,
  CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import { readDictatedVitals } from '../domain/dictated-vitals';
import type { PreparationProposal } from '../domain/preparation-reading';

import { mergeDictation } from '../domain/dictation-merge';

import { DictationAssistant } from './dictation-assistant';
import type { DictationAssistant as Reader } from './dictation-assistant';
import type { LlmClient } from './llm-client.port';
import type { Pseudonymizer } from './pseudonymizer.port';
import { VitalsDictationService } from './vitals-dictation.service';

const ENCOUNTER: CodingEncounter = {
  id: '01900000-0000-7000-8000-000000000001',
  patientId: 'p-1',
  siteId: 'site-1',
  practitionerUserId: 'a-doctor',
  status: 'OPEN',
  clinicalDate: 'irrelevant',
};
const AUTHOR = { userId: 'u-1', ip: '127.0.0.1', userAgent: 'test' };
const HEARD =
  'la presión ciento veinte sobre ochenta y el pulso en setenta y dos';

/** The model's answer: the dictation is one line, said by whoever measures. */
function answer(values: { field: string; quote: string; said: number }[]) {
  return {
    lines: [{ line: 'L1', speaker: 'nursing' }],
    values: values.map((each) => ({ ...each, line: 'L1', unit: 'none' })),
    heightPosition: null,
    complaint: null,
  };
}

function assistant(options: {
  on?: boolean;
  authorized?: boolean;
  generate?: () => Promise<unknown>;
}) {
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const generate = vi.fn(
    options.generate ??
      (() =>
        Promise.resolve({
          value: answer([
            { field: 'systolicBp', quote: 'ciento veinte sobre ochenta', said: 120 }, // prettier-ignore
            { field: 'diastolicBp', quote: 'ciento veinte sobre ochenta', said: 80 }, // prettier-ignore
          ]),
          runId: 'run-1',
        })),
  );
  const reader = new DictationAssistant(
    options.on ?? true,
    { people: () => Promise.resolve({ patient: [], staff: [] }) } as unknown as CodingContextReader, // prettier-ignore
    { isAuthorized: () => Promise.resolve(options.authorized ?? true) } as unknown as RecordingAuthorization, // prettier-ignore
    audit,
    {
      pseudonymize: ({ text }: { text: string }) =>
        Promise.resolve({ cleared: text, replacements: [], dateShiftDays: 0 }),
    } as unknown as Pseudonymizer,
    { generate } as unknown as LlmClient,
  );
  return { reader, audit, generate };
}

function dictation(reader: Reader) {
  return new VitalsDictationService(
    { encounter: () => Promise.resolve(ENCOUNTER) } as unknown as CodingContextReader, // prettier-ignore
    { transcribe: () => Promise.resolve({ text: HEARD, seconds: 4 }) },
    reader,
  );
}

describe('AS-457 AS-458 los signos dictados, leídos por el asistente', () => {
  it('AS-457 el asistente lee primero, y las reglas completan el signo que él no dio', async () => {
    const { reader, audit, generate } = assistant({});
    const read = await dictation(reader).dictate(
      ENCOUNTER.id,
      Buffer.from('a'),
      {
        sites: 'all',
        author: AUTHOR,
      },
    );

    expect(generate).toHaveBeenCalledTimes(1);
    // The pulse the model left out comes from the rules.
    expect(read.signs).toEqual({ systolicBp: 120, diastolicBp: 80, heartRate: 72 }); // prettier-ignore
    expect(read.unclear).toEqual([]);
    // AS-458 (EN-122). The export is trailed, with who asked.
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u-1', action: 'EXPORT' }),
    );
  });

  it('AS-457 el asistente entiende lo que las reglas no: «de máxima y de mínima», «le late a», «de fiebre»', async () => {
    const said =
      'Tiene ciento veinte de máxima y ochenta de mínima. El corazón le late a setenta y dos. Está con treinta y ocho de fiebre.';
    // Control positivo: las reglas solas no leen nada de esto.
    expect(readDictatedVitals(said).signs).toEqual({});
    const { reader } = assistant({
      generate: () =>
        Promise.resolve({
          value: {
            lines: [
              { line: 'L1', speaker: 'nursing' },
              { line: 'L2', speaker: 'nursing' },
              { line: 'L3', speaker: 'nursing' },
            ],
            values: [
              { field: 'systolicBp', line: 'L1', quote: 'ciento veinte de máxima', said: 120, unit: 'none' }, // prettier-ignore
              { field: 'diastolicBp', line: 'L1', quote: 'ochenta de mínima', said: 80, unit: 'none' }, // prettier-ignore
              { field: 'heartRate', line: 'L2', quote: 'le late a setenta y dos', said: 72, unit: 'none' }, // prettier-ignore
              { field: 'temperatureC', line: 'L3', quote: 'treinta y ocho de fiebre', said: 38, unit: 'none' }, // prettier-ignore
            ],
            heightPosition: null,
            complaint: null,
          },
          runId: 'run-2',
        }),
    });
    const service = new VitalsDictationService(
      { encounter: () => Promise.resolve(ENCOUNTER) } as unknown as CodingContextReader, // prettier-ignore
      { transcribe: () => Promise.resolve({ text: said, seconds: 6 }) },
      reader,
    );
    const read = await service.dictate(ENCOUNTER.id, Buffer.from('a'), {
      sites: 'all',
      author: AUTHOR,
    });
    expect(read.signs).toEqual({
      systolicBp: 120,
      diastolicBp: 80,
      heartRate: 72,
      temperatureC: 38,
    });
  });

  it('AS-457 SI el proveedor falla, ENTONCES leen las reglas, sin error', async () => {
    const { reader } = assistant({
      generate: () => Promise.reject(new Error('provider down')),
    });
    const read = await dictation(reader).dictate(
      ENCOUNTER.id,
      Buffer.from('a'),
      {
        sites: 'all',
        author: AUTHOR,
      },
    );
    expect(read.signs).toEqual(readDictatedVitals(HEARD).signs);
  });

  it('AS-458 sin el interruptor, sin autorización de grabar o sin autor, nada sale', async () => {
    for (const options of [{ on: false }, { authorized: false }]) {
      const { reader, generate, audit } = assistant(options);
      const read = await dictation(reader).dictate(
        ENCOUNTER.id,
        Buffer.from('a'),
        {
          sites: 'all',
          author: AUTHOR,
        },
      );
      expect(generate).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
      expect(read.signs).toEqual(readDictatedVitals(HEARD).signs);
    }
    const { reader, generate } = assistant({});
    await dictation(reader).dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all' }); // prettier-ignore
    expect(generate).not.toHaveBeenCalled();
  });

  it('AS-457 un signo que el asistente aparta por dicho dos veces no se completa con las reglas', () => {
    const proposal: PreparationProposal = {
      values: {},
      heightPosition: null,
      unclear: [],
      doubtful: [],
      repeated: [
        {
          field: 'heartRate',
          said: [
            { value: 80, startMs: 0, quote: 'pulso 80' },
            { value: 84, startMs: 0, quote: 'pulso 84' },
          ],
        },
      ],
      complaint: null,
      speakers: [],
    };
    const merged = mergeDictation(proposal, {
      signs: { heartRate: 84 },
      unclear: [],
    });
    expect(merged.signs.heartRate).toBeUndefined();
    expect(merged.unclear).toEqual(['heartRate']);
  });

  it('AS-457 un signo que el asistente dejó en duda no lo rellenan las reglas', () => {
    // The rules read 72 here until 18-10-2026 (72.5 was said): whatever
    // they read, what the model named and doubted stays to type by hand.
    const said = 'Pesa setenta y dos kilos con quinientos.';
    const merged = mergeDictation(
      {
        values: {},
        heightPosition: null,
        unclear: ['weightKg'],
        doubtful: [],
        repeated: [],
        complaint: null,
        speakers: [],
      },
      readDictatedVitals(said),
    );
    expect(merged.signs.weightKg).toBeUndefined();
    expect(merged.unclear).toEqual(['weightKg']);
  });

  const EMPTY: PreparationProposal = {
    values: {},
    heightPosition: null,
    unclear: [],
    doubtful: [],
    repeated: [],
    complaint: null,
    speakers: [],
  };
  const at = (value: number) => ({ value, startMs: 0, quote: '' });

  it('AS-457 (G3) si el asistente y las reglas leen valores distintos, queda para escribirlo a mano', () => {
    const merged = mergeDictation(
      { ...EMPTY, values: { heartRate: at(72) } },
      { signs: { heartRate: 82 }, unclear: [] },
    );
    expect(merged.signs.heartRate).toBeUndefined();
    expect(merged.unclear).toEqual(['heartRate']);
  });

  it('AS-457 (G3) la presión sale entera de una sola fuente, nunca una mitad de cada una', () => {
    const merged = mergeDictation(
      { ...EMPTY, values: { systolicBp: at(120) } },
      { signs: { systolicBp: 130, diastolicBp: 90 }, unclear: [] },
    );
    expect(merged.signs.systolicBp).toBeUndefined();
    expect(merged.signs.diastolicBp).toBeUndefined();
    expect(merged.unclear.sort()).toEqual(['diastolicBp', 'systolicBp']);
    // Control: the model silent on the pressure, the rules' pair stands.
    expect(
      mergeDictation(EMPTY, { signs: { systolicBp: 130, diastolicBp: 90 }, unclear: [] }).signs, // prettier-ignore
    ).toEqual({ systolicBp: 130, diastolicBp: 90 });
  });

  it('AS-457 (G3) una presión con la sistólica por debajo de la diastólica no se propone', () => {
    const merged = mergeDictation(
      { ...EMPTY, values: { systolicBp: at(80), diastolicBp: at(120) } },
      { signs: {}, unclear: [] },
    );
    expect(merged.signs).toEqual({});
  });

  it('AS-457 (M2) sin plazo suficiente en la ruta, el modelo ni se llama y leen las reglas', async () => {
    const { reader, generate } = assistant({});
    const read = await reader.read(ENCOUNTER, { text: HEARD, seconds: 4 }, AUTHOR, undefined, 1_000); // prettier-ignore
    expect(read).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });

  it('AS-459 el motivo que dijo el paciente vuelve con la lectura del asistente', async () => {
    const said = 'Me duele la garganta desde ayer. Pulso setenta y dos.';
    const { reader } = assistant({
      generate: () =>
        Promise.resolve({
          value: {
            lines: [
              { line: 'L1', speaker: 'patient' },
              { line: 'L2', speaker: 'nursing' },
            ],
            values: [{ field: 'heartRate', line: 'L2', quote: 'Pulso setenta y dos', said: 72, unit: 'none' }], // prettier-ignore
            heightPosition: null,
            complaint: { line: 'L1', toLine: null, quote: 'Me duele la garganta desde ayer', written: 'Dolor de garganta desde ayer' }, // prettier-ignore
          },
          runId: 'run-3',
        }),
    });
    const service = new VitalsDictationService(
      { encounter: () => Promise.resolve(ENCOUNTER) } as unknown as CodingContextReader, // prettier-ignore
      { transcribe: () => Promise.resolve({ text: said, seconds: 6 }) },
      reader,
    );
    const read = await service.dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all', author: AUTHOR }); // prettier-ignore
    expect(read.signs).toEqual({ heartRate: 72 });
    expect(read.complaint?.quote).toContain('Me duele la garganta');
    expect(read.complaint?.text.length).toBeGreaterThan(0);
  });

  it('AS-457 (4.ª revisión) en una conversación, las reglas no leen lo que el paciente cuenta de la casa', async () => {
    const said =
      'Pulso noventa. Doctor, anoche tuve temperatura de treinta y nueve.';
    // Control: the rules over the whole conversation take the home fever.
    expect(readDictatedVitals(said).signs.temperatureC).toBe(39);
    const { reader } = assistant({
      generate: () =>
        Promise.resolve({
          value: {
            lines: [
              { line: 'L1', speaker: 'nursing' },
              { line: 'L2', speaker: 'patient' },
            ],
            values: [{ field: 'heartRate', line: 'L1', quote: 'Pulso noventa', said: 90, unit: 'none' }], // prettier-ignore
            heightPosition: null,
            complaint: null,
          },
          runId: 'run-4',
        }),
    });
    const service = new VitalsDictationService(
      { encounter: () => Promise.resolve(ENCOUNTER) } as unknown as CodingContextReader, // prettier-ignore
      { transcribe: () => Promise.resolve({ text: said, seconds: 6 }) },
      reader,
    );
    const read = await service.dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all', author: AUTHOR }); // prettier-ignore
    expect(read.signs).toEqual({ heartRate: 90 });
  });
});
