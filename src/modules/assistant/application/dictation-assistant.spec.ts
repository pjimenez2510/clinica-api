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
import type { LlmClient } from '../../../shared/language-model/llm-client.port';
import {
  DICTATION_INSTRUCTIONS,
  DICTATION_PROMPT_VERSION,
  PREPARATION_INSTRUCTIONS,
  PREPARATION_PROMPT_VERSION,
} from './preparation-reading.prompts';
import type { Pseudonymizer } from '../../../shared/language-model/pseudonymizer.port';
import { VitalsDictationService } from './vitals-dictation.service';
import { withStrictTrail } from '../../../shared/language-model/export-trail.fixtures';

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
  };
}

function assistant(options: {
  on?: boolean;
  /** AS-573. A list answers each check in turn, the last one after. */
  authorized?: boolean | boolean[];
  generate?: () => Promise<unknown>;
  /** AS-621. What the trail answers to the EXPORT row. */
  refuseExport?: boolean;
}) {
  const strict = withStrictTrail({ record: vi.fn(() => Promise.resolve()) });
  const audit = options.refuseExport ? { ...strict, recordOrRefuse: () => Promise.reject(new Error('refused')) } : strict; // prettier-ignore
  const pseudonymize = vi.fn(({ text }: { text: string }) =>
    Promise.resolve({ cleared: text, replacements: [], dateShiftDays: 0 }),
  );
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
    {
      isAuthorized: () => {
        const answer = options.authorized ?? true;
        if (!Array.isArray(answer)) return Promise.resolve(answer);
        return Promise.resolve(answer.length > 1 ? answer.shift()! : answer[0]!); // prettier-ignore
      },
    } as unknown as RecordingAuthorization,
    audit,
    { pseudonymize } as unknown as Pseudonymizer,
    { generate } as unknown as LlmClient,
  );
  return { reader, audit, generate, pseudonymize };
}

function dictation(reader: Reader) {
  return new VitalsDictationService(
    { encounter: () => Promise.resolve(ENCOUNTER) } as unknown as CodingContextReader, // prettier-ignore
    { transcribe: () => Promise.resolve({ text: HEARD, seconds: 4 }) },
    reader,
  );
}

describe('AS-562 la instrucción del dictado', () => {
  it('AS-562 dice que solo habla quien mide y no pide descartar lo que dice el paciente; la de la preparación no cambia', () => {
    expect(DICTATION_PROMPT_VERSION).not.toBe(PREPARATION_PROMPT_VERSION);
    expect(DICTATION_INSTRUCTIONS).toMatch(/solo habla quien/);
    expect(DICTATION_INSTRUCTIONS).toMatch(/"nursing"/);
    expect(DICTATION_INSTRUCTIONS).not.toMatch(/"patient"|el paciente \(responde|No des las que dice el paciente/); // prettier-ignore
    // Control: the conversation's still tells the patient apart.
    expect(PREPARATION_INSTRUCTIONS).toMatch(/No des las que dice el paciente/);
    expect(PREPARATION_INSTRUCTIONS).toMatch(/"patient" si es el paciente/);
  });
});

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
    // AS-562. A dictation goes with its own instructions and version.
    const request = (generate.mock.calls[0] as unknown[])[0] as { system: string; promptVersion: string }; // prettier-ignore
    expect(request.system).toBe(DICTATION_INSTRUCTIONS);
    expect(request.promptVersion).toBe(DICTATION_PROMPT_VERSION);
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

  it('AS-621 SI la bitácora rechaza la fila EXPORT, ENTONCES leen las reglas y nada llega al seudonimizador ni al modelo', async () => {
    const { reader, generate, pseudonymize } = assistant({ refuseExport: true }); // prettier-ignore
    const read = await dictation(reader).dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all', author: AUTHOR }); // prettier-ignore
    expect(pseudonymize).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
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

  it('AS-573 revocada mientras se prepara la lectura, el modelo no se llama y leen las reglas, como sin ella', async () => {
    const revoked = assistant({ authorized: [true, false] });
    const read = await dictation(revoked.reader).dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all', author: AUTHOR }); // prettier-ignore
    expect(revoked.generate).not.toHaveBeenCalled();
    expect(read.signs).toEqual(readDictatedVitals(HEARD).signs);
    // Control: vigente en las dos comprobaciones, el modelo lee el dictado.
    const standing = assistant({ authorized: [true, true] });
    await dictation(standing.reader).dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all', author: AUTHOR }); // prettier-ignore
    expect(standing.generate).toHaveBeenCalledTimes(1);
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

  it('AS-467 el motivo que el modelo aún dé no vuelve con la lectura del dictado (D-292 §1)', async () => {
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
    expect(read).not.toHaveProperty('complaint');
  });

  it('AS-457 en una conversación, lo que el paciente cuenta de la casa no se completa con las reglas: queda a mano', async () => {
    const said =
      'Pulso noventa. Doctor, anoche tuve temperatura de treinta y nueve.';
    // AS-514: the rules alone no longer take the fever of last night either.
    expect(readDictatedVitals(said).signs.temperatureC).toBeUndefined();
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
    expect(read.unclear).toEqual(['temperatureC']);
  });

  /** What the route proposes for `said`, the model answering `lines` and `values`. */
  async function route(
    said: string,
    lines: ('nursing' | 'patient')[],
    values: { field: string; line: string; quote: string; said: number }[],
  ) {
    const { reader } = assistant({
      generate: () =>
        Promise.resolve({
          value: {
            lines: lines.map((speaker, at) => ({
              line: `L${at + 1}`,
              speaker,
            })),
            values: values.map((each) => ({ ...each, unit: 'none' })),
            heightPosition: null,
          },
          runId: 'run-5',
        }),
    });
    const service = new VitalsDictationService(
      { encounter: () => Promise.resolve(ENCOUNTER) } as unknown as CodingContextReader, // prettier-ignore
      { transcribe: () => Promise.resolve({ text: said, seconds: 6 }) },
      reader,
    );
    return service.dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all', author: AUTHOR }); // prettier-ignore
  }

  it('AS-514 I4 lo dicho de otro momento no es duda sobre lo que el modelo lee de ahora', async () => {
    const said = 'Anoche la temperatura fue treinta y nueve. Ahora tiene fiebre de treinta y ocho.'; // prettier-ignore
    const read = await route(said, ['nursing', 'nursing'], [{ field: 'temperatureC', line: 'L2', quote: 'tiene fiebre de treinta y ocho', said: 38 }]); // prettier-ignore
    expect(read).toEqual({
      heard: said,
      signs: { temperatureC: 38 },
      unclear: [],
    });
  });

  it('AS-514 I4 control: lo que sólo se dijo de antes, con el modelo copiándolo, queda vacío y marcado, sin `referred` en la respuesta', async () => {
    const said = 'Pulso ochenta. Temperatura en la casa. Treinta y nueve.';
    const read = await route(said, ['nursing', 'nursing', 'nursing'], [
      { field: 'heartRate', line: 'L1', quote: 'Pulso ochenta', said: 80 },
      { field: 'temperatureC', line: 'L3', quote: 'Treinta y nueve', said: 39 },
    ]); // prettier-ignore
    expect(read).toEqual({ heard: said, signs: { heartRate: 80 }, unclear: ['temperatureC'] }); // prettier-ignore
  });

  it('AS-514 sin asistente, la respuesta tampoco lleva `referred`', async () => {
    const said = 'Pulso ochenta. Temperatura en la casa treinta y nueve.';
    const service = new VitalsDictationService(
      { encounter: () => Promise.resolve(ENCOUNTER) } as unknown as CodingContextReader, // prettier-ignore
      { transcribe: () => Promise.resolve({ text: said, seconds: 6 }) },
      { read: () => Promise.resolve(null) } as unknown as DictationAssistant,
    );
    const read = await service.dictate(ENCOUNTER.id, Buffer.from('a'), { sites: 'all', author: AUTHOR }); // prettier-ignore
    expect(read).toEqual({ heard: said, signs: { heartRate: 80 }, unclear: ['temperatureC'] }); // prettier-ignore
  });

  // Revisión del 25-10-2026: each of these proposed a value that was not the
  // one taken; each is typed by hand, never proposed with another value.
  it('AS-182 AS-457 la duda de las reglas sigue valiendo aunque el modelo dé el primer valor', async () => {
    const cases: [string, string, string, number][] = [
      ['Pulso ochenta u ochenta y cinco.', 'heartRate', 'Pulso ochenta', 80],
      ['Pulso ochenta, creo.', 'heartRate', 'Pulso ochenta', 80],
      ['Temperatura treinta y siete. Espera. Treinta y ocho.', 'temperatureC', 'Temperatura treinta y siete', 37], // prettier-ignore
      ['Satura noventa y cuatro, espere, ochenta y nueve.', 'oxygenSaturation', 'Satura noventa y cuatro', 94], // prettier-ignore
      ['Saturación noventa y cuatro. Perdón, era ochenta y nueve.', 'oxygenSaturation', 'Saturación noventa y cuatro', 94], // prettier-ignore
    ];
    for (const [said, field, quote, value] of cases) {
      const read = await route(said, ['nursing', 'nursing', 'nursing'], [{ field, line: 'L1', quote, said: value }]); // prettier-ignore
      expect(read.signs, said).not.toHaveProperty(field);
      expect(read.unclear, said).toContain(field);
    }
  });

  it('AS-181 AS-457 la corrección de quien mide que el modelo dio al paciente no deja el valor retirado', async () => {
    for (const [said, field, quote, value] of [
      ['Temperatura treinta y siete. No, perdón, treinta y ocho.', 'temperatureC', 'Temperatura treinta y siete', 37], // prettier-ignore
      ['Pulso ochenta. No, perdón, noventa.', 'heartRate', 'Pulso ochenta', 80],
    ] as const) {
      const read = await route(said, ['nursing', 'patient'], [{ field, line: 'L1', quote, said: value }]); // prettier-ignore
      expect(read.signs[field], said).not.toBe(value);
    }
  });

  it('AS-570 en un dictado, lo que el modelo da al paciente queda en duda en su casilla: ni el modelo ni las reglas lo rellenan', async () => {
    const said = 'Pulso ochenta. Pesa como setenta kilos.';
    const values = [
      { field: 'heartRate', line: 'L1', quote: 'Pulso ochenta', said: 80 },
      { field: 'weightKg', line: 'L2', quote: 'como setenta kilos', said: 70 },
    ];
    expect(await route(said, ['nursing', 'patient'], values)).toEqual({ heard: said, signs: { heartRate: 80 }, unclear: ['weightKg'] }); // prettier-ignore
    // Control: la misma línea, de quien mide, se propone.
    expect((await route(said, ['nursing', 'nursing'], values)).signs).toEqual({ heartRate: 80, weightKg: 70 }); // prettier-ignore
  });

  it('AS-570 lo que las reglas leen de una línea que el modelo dio al paciente tampoco se propone', async () => {
    const said = 'Pulso ochenta. Pesa setenta kilos.';
    const values = [{ field: 'heartRate', line: 'L1', quote: 'Pulso ochenta', said: 80 }]; // prettier-ignore
    expect(await route(said, ['nursing', 'patient'], values)).toEqual({ heard: said, signs: { heartRate: 80 }, unclear: ['weightKg'] }); // prettier-ignore
    // Control: de quien mide, las reglas lo completan (AS-457).
    expect((await route(said, ['nursing', 'nursing'], values)).signs).toEqual({ heartRate: 80, weightKg: 70 }); // prettier-ignore
  });

  it('AS-570 (revisión) lo que las reglas leen uniendo una línea del paciente con otra tampoco se propone', async () => {
    const pulse = [{ field: 'heartRate', line: 'L1', quote: 'Pulso ochenta', said: 80 }]; // prettier-ignore
    for (const said of [
      'Pulso ochenta. Peso. Setenta kilos.',
      'Pulso ochenta. Temperatura. Treinta y ocho.',
    ]) {
      const read = await route(said, ['nursing', 'nursing', 'patient'], pulse);
      expect(read.signs, said).toEqual({ heartRate: 80 });
      expect(read.unclear.length, said).toBe(1);
    }
    const bare = await route('Peso. Como setenta kilos.', ['nursing', 'patient'], []); // prettier-ignore
    expect(bare).toEqual({ heard: 'Peso. Como setenta kilos.', signs: {}, unclear: ['weightKg'] }); // prettier-ignore
  });

  it('AS-570 (revisión) control: lo que quien mide dice también en su línea se propone, aunque el paciente lo repita', async () => {
    const said = 'Pulso ochenta. Peso setenta kilos. Pesa setenta kilos.';
    const read = await route(said, ['nursing', 'nursing', 'patient'], [{ field: 'heartRate', line: 'L1', quote: 'Pulso ochenta', said: 80 }]); // prettier-ignore
    expect(read.signs).toEqual({ heartRate: 80, weightKg: 70 });
    expect(read.unclear).toEqual([]);
  });

  it('AS-457 una frase quitada en medio no empalma el número de la siguiente con el signo anterior', async () => {
    const read = await route('Pulso. La saturación estaba igual que antes. Noventa y cuatro.', ['nursing', 'nursing', 'nursing'], [{ field: 'oxygenSaturation', line: 'L3', quote: 'Noventa y cuatro', said: 94 }]); // prettier-ignore
    expect(read.signs.heartRate).toBeUndefined();
  });

  it('AS-457 un signo cambiado por otro en la frase copiada no se propone', async () => {
    const read = await route(
      'Satura ochenta y ocho, le late a ochenta.',
      ['nursing'],
      [
        { field: 'oxygenSaturation', line: 'L1', quote: 'ochenta', said: 80 },
        { field: 'heartRate', line: 'L1', quote: 'ochenta y ocho', said: 88 },
      ],
    );
    expect(read.signs.oxygenSaturation).not.toBe(80);
    expect(read.signs.heartRate).not.toBe(88);
  });
});
