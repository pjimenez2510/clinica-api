import { describe, expect, it } from 'vitest';

import {
  readPreparationAnswer,
  readPreparationByRules,
  saidIn,
  type AnsweredPreparation,
} from './preparation-reading';
import {
  conversationOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';
import { sentencesOf } from '../../../shared/listening/marked-lines';

/** An invented preparation: the nurse asks, the patient answers. */
const LINES: TranscriptLine[] = [
  { startMs: 0, endMs: 3_000, text: 'Buenos días, ¿qué le trae por aquí?' },
  { startMs: 3_000, endMs: 7_000, text: 'Me duele la espalda y el pecho desde ayer.' }, // prettier-ignore
  { startMs: 7_000, endMs: 12_000, text: 'Presión sistólica ciento veinte, presión diastólica 100.' }, // prettier-ignore
  {
    startMs: 12_000,
    endMs: 16_000,
    text: 'Mide uno sesenta, se lo midió de pie.',
  },
  { startMs: 16_000, endMs: 20_000, text: 'Pesa ciento cincuenta libras y tiene treinta y seis y medio de temperatura.' }, // prettier-ignore
  { startMs: 20_000, endMs: 24_000, text: 'Hemoglobina 22.5, frecuencia respiratoria 92,5.' }, // prettier-ignore
];

const { markers } = conversationOf(LINES);

function answer(over: Partial<AnsweredPreparation> = {}): AnsweredPreparation {
  return {
    lines: [
      { line: 'L1', speaker: 'nursing' },
      { line: 'L2', speaker: 'patient' },
      { line: 'L3', speaker: 'nursing' },
    ],
    values: [],
    heightPosition: null,
    ...over,
  };
}

const read = (over: Partial<AnsweredPreparation>) =>
  readPreparationAnswer({
    answer: answer(over),
    lines: LINES,
    markers,
    restore: (text) => text,
  });

describe('AS-247 saidIn: the numbers a phrase says', () => {
  it('AS-247 reads figures, decimals and numbers said in words', () => {
    expect(saidIn('Presión sistólica ciento veinte')).toContain(120);
    expect(saidIn('treinta y seis y medio de temperatura')).toContain(36.5);
    expect(saidIn('Hemoglobina 22.5')).toContain(22.5);
    expect(saidIn('frecuencia respiratoria 92,5')).toContain(92.5);
    expect(saidIn('Mide uno sesenta', 'heightCm')).toContain(1.6);
    expect(saidIn('Presión 120/80')).toEqual(expect.arrayContaining([120, 80]));
    expect(saidIn('temperatura treinta y seis ocho', 'temperatureC')).toContain(
      36.8,
    );
  });

  it('AS-247 reads «36 y media» in figures as 36.5, as it reads it in words', () => {
    expect(saidIn('temperatura 36 y media', 'temperatureC')).toContain(36.5);
    expect(saidIn('Y el termómetro, temperatura 36 y media.')).toContain(36.5);
  });

  it('AS-247 says no number where there is none', () => {
    expect(saidIn('Me duele la espalda')).toEqual([]);
  });
});

describe('AS-246 AS-247 readPreparationAnswer: the number comes from the phrase', () => {
  it('AS-246 proposes a value with the start of its line and its phrase', () => {
    const proposal = read({
      values: [{ field: 'systolicBp', line: 'L3', quote: 'Presión sistólica ciento veinte', said: 120, unit: 'none' }], // prettier-ignore
    });
    expect(proposal.values.systolicBp).toEqual({
      value: 120,
      startMs: 7_000,
      quote: 'Presión sistólica ciento veinte',
    });
    expect(proposal.unclear).toEqual([]);
  });

  it('AS-247 never proposes a number the phrase does not say: the field is named unclear', () => {
    const proposal = read({
      values: [{ field: 'systolicBp', line: 'L3', quote: 'Presión sistólica ciento veinte', said: 130, unit: 'none' }], // prettier-ignore
    });
    expect(proposal.values).toEqual({});
    expect(proposal.unclear).toEqual(['systolicBp']);
  });

  it('AS-247 refuses a phrase that is not in its line, and a line it was never given', () => {
    const elsewhere = read({
      values: [{ field: 'diastolicBp', line: 'L1', quote: 'presión diastólica 100', said: 100, unit: 'none' }], // prettier-ignore
    });
    expect(elsewhere.unclear).toEqual(['diastolicBp']);
    const unknown = read({
      values: [{ field: 'diastolicBp', line: 'L9', quote: 'presión diastólica 100', said: 100, unit: 'none' }], // prettier-ignore
    });
    expect(unknown.unclear).toEqual(['diastolicBp']);
  });

  it('AS-247 compares the phrase without case, accents or punctuation', () => {
    const proposal = read({
      values: [{ field: 'diastolicBp', line: 'L3', quote: 'presion DIASTOLICA 100', said: 100, unit: 'none' }], // prettier-ignore
    });
    expect(proposal.values.diastolicBp?.value).toBe(100);
  });

  it('AS-247 converts pounds and metres in code, never trusting a converted number from the model', () => {
    const proposal = read({
      values: [
        { field: 'weightKg', line: 'L5', quote: 'Pesa ciento cincuenta libras', said: 150, unit: 'lb' }, // prettier-ignore
        { field: 'heightCm', line: 'L4', quote: 'Mide uno sesenta', said: 1.6, unit: 'm' }, // prettier-ignore
        { field: 'temperatureC', line: 'L5', quote: 'treinta y seis y medio de temperatura', said: 36.5, unit: 'none' }, // prettier-ignore
      ],
    });
    expect(proposal.values.weightKg?.value).toBe(68);
    expect(proposal.values.heightCm?.value).toBe(160);
    expect(proposal.values.temperatureC?.value).toBe(36.5);

    const converted = read({
      values: [{ field: 'weightKg', line: 'L5', quote: 'Pesa ciento cincuenta libras', said: 68, unit: 'kg' }], // prettier-ignore
    });
    expect(converted.unclear).toEqual(['weightKg']);
  });

  it('AS-247 refuses a decimal in a reading that is a whole number', () => {
    const proposal = read({
      values: [{ field: 'respiratoryRate', line: 'L6', quote: 'frecuencia respiratoria 92,5', said: 92.5, unit: 'none' }], // prettier-ignore
    });
    expect(proposal.unclear).toEqual(['respiratoryRate']);
  });
});

describe('AS-248 readPreparationAnswer: what a person can measure', () => {
  it('AS-248 leaves out what is beyond the limits, and keeps the haemoglobin the database admits', () => {
    const proposal = read({
      values: [
        { field: 'temperatureC', line: 'L6', quote: 'frecuencia respiratoria 92,5', said: 92.5, unit: 'none' }, // prettier-ignore
        { field: 'hemoglobinGDl', line: 'L6', quote: 'Hemoglobina 22.5', said: 22.5, unit: 'none' }, // prettier-ignore
      ],
    });
    expect(proposal.unclear).toEqual(['temperatureC']);
    expect(proposal.values.hemoglobinGDl?.value).toBe(22.5);
  });

  it('AS-248 a diastolic not below the systolic leaves both out', () => {
    const lines = [{ startMs: 0, endMs: 3_000, text: 'Sistólica 90, diastólica 100.' }]; // prettier-ignore
    const proposal = readPreparationAnswer({
      answer: answer({
        values: [
          { field: 'systolicBp', line: 'L1', quote: 'Sistólica 90', said: 90, unit: 'none' }, // prettier-ignore
          { field: 'diastolicBp', line: 'L1', quote: 'diastólica 100', said: 100, unit: 'none' }, // prettier-ignore
        ],
      }),
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });
    expect(proposal.values).toEqual({});
    expect(proposal.unclear.sort()).toEqual(['diastolicBp', 'systolicBp']);
  });

  it('AS-248 two different values for one field leave it out', () => {
    const lines = [{ startMs: 0, endMs: 3_000, text: 'Pulso 80, no, pulso 84.' }]; // prettier-ignore
    const proposal = readPreparationAnswer({
      answer: answer({
        values: [
          { field: 'heartRate', line: 'L1', quote: 'Pulso 80', said: 80, unit: 'none' }, // prettier-ignore
          { field: 'heartRate', line: 'L1', quote: 'pulso 84', said: 84, unit: 'none' }, // prettier-ignore
        ],
      }),
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });
    expect(proposal.unclear).toEqual(['heartRate']);
  });

  it('AS-248 a corrected haemoglobin above the measured one is left out', () => {
    const lines = [{ startMs: 0, endMs: 3_000, text: 'Hemoglobina 12, corregida 14.' }]; // prettier-ignore
    const proposal = readPreparationAnswer({
      answer: answer({
        values: [
          { field: 'hemoglobinGDl', line: 'L1', quote: 'Hemoglobina 12', said: 12, unit: 'none' }, // prettier-ignore
          { field: 'hemoglobinCorrectedGDl', line: 'L1', quote: 'corregida 14', said: 14, unit: 'none' }, // prettier-ignore
        ],
      }),
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });
    expect(proposal.values.hemoglobinGDl?.value).toBe(12);
    expect(proposal.unclear).toEqual(['hemoglobinCorrectedGDl']);
  });

  it('AS-248 proposes how the height was taken only when its words are in the phrase and a height is proposed', () => {
    const height = { field: 'heightCm' as const, line: 'L4', quote: 'Mide uno sesenta', said: 1.6, unit: 'm' as const }; // prettier-ignore
    const standing = read({
      values: [height],
      heightPosition: { position: 'STANDING', line: 'L4', quote: 'se lo midió de pie' }, // prettier-ignore
    });
    expect(standing.heightPosition).toEqual({ value: 'STANDING', startMs: 12_000, quote: 'se lo midió de pie' }); // prettier-ignore

    const wrongWord = read({
      values: [height],
      heightPosition: { position: 'LYING', line: 'L4', quote: 'se lo midió de pie' }, // prettier-ignore
    });
    expect(wrongWord.heightPosition).toBeNull();
    const withoutHeight = read({
      heightPosition: { position: 'STANDING', line: 'L4', quote: 'se lo midió de pie' }, // prettier-ignore
    });
    expect(withoutHeight.heightPosition).toBeNull();
  });
});

describe('AS-250 readPreparationAnswer: who said each line', () => {
  it('AS-250 says who said each line, and «other» for a line the reader did not label', () => {
    expect(read({}).speakers).toEqual(['nursing', 'patient', 'nursing', 'other', 'other', 'other']); // prettier-ignore
  });
});

describe('AS-251 readPreparationByRules: without the assistant', () => {
  it('AS-251 reads the conversation with the rules, with the phrase of a value when one line holds it', () => {
    const lines: TranscriptLine[] = [
      { startMs: 0, endMs: 2_000, text: '¿Cuánto pesa?' },
      { startMs: 2_000, endMs: 4_000, text: 'Setenta kilos.' },
      { startMs: 4_000, endMs: 8_000, text: 'Hemoglobina 22.5, se lo midió de pie, desde hace 3 días.' }, // prettier-ignore
      { startMs: 8_000, endMs: 10_000, text: 'Talla 160 y de pie.' },
    ];
    const proposal = readPreparationByRules(lines);
    expect(proposal.values).toEqual({
      weightKg: { value: 70, startMs: 2_000, quote: 'Setenta kilos.' },
      hemoglobinGDl: { value: 22.5, startMs: 4_000, quote: 'Hemoglobina 22.5, se lo midió de pie, desde hace 3 días.' }, // prettier-ignore
      heightCm: { value: 160, startMs: 8_000, quote: 'Talla 160 y de pie.' },
    });
    expect(proposal.heightPosition).toEqual({ value: 'STANDING', startMs: null, quote: null }); // prettier-ignore
    expect(proposal.speakers).toEqual([null, null, null, null]);
  });
});

describe('AS-250 sentencesOf: who speaks changes within a window of the recogniser', () => {
  it('AS-250 splits a line into its sentences, each with a start inside the line, in order', () => {
    const window: TranscriptLine = {
      startMs: 0,
      endMs: 20_000,
      text: 'Buenos días, siéntese por favor. ¿Qué le trae por aquí? Me duele la espalda y el pecho desde ayer. Hemoglobina 22.5, talla 1,60.',
    };
    const sentences = sentencesOf([window, { startMs: 20_000, endMs: 24_000, text: 'Frecuencia respiratoria 18.' }]); // prettier-ignore

    expect(sentences.map((each) => each.text)).toEqual([
      'Buenos días, siéntese por favor.',
      '¿Qué le trae por aquí?',
      'Me duele la espalda y el pecho desde ayer.',
      'Hemoglobina 22.5, talla 1,60.',
      'Frecuencia respiratoria 18.',
    ]);
    const starts = sentences.map((each) => each.startMs);
    expect(starts[0]).toBe(0);
    expect(starts[4]).toBe(20_000);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(new Set(starts).size).toBe(starts.length);
    expect(sentences.every((each) => each.endMs > each.startMs && each.endMs <= (each.startMs < 20_000 ? 20_000 : 24_000))).toBe(true); // prettier-ignore
  });

  it('AS-250 leaves a line of one sentence as it is', () => {
    const line = { startMs: 3_000, endMs: 5_000, text: 'Pulso 72' };
    expect(sentencesOf([line])).toEqual([line]);
  });
});

describe('AS-247 the barrier against what the review found (13-10-2026)', () => {
  const one = (
    text: string,
    values: AnsweredPreparation['values'],
    speaker: 'nursing' | 'patient' = 'nursing',
  ) => {
    // prettier-ignore
    const lines = [{ startMs: 0, endMs: 4_000, text }];
    return readPreparationAnswer({
      answer: { lines: [{ line: 'L1', speaker }], values, heightPosition: null }, // prettier-ignore
      lines,
      markers: conversationOf(lines).markers,
      restore: (phrase) => phrase,
    });
  };

  it('AS-247 never joins numbers with words between them', () => {
    expect(saidIn('Desde hace 2 días con fiebre de 38', 'heightCm')).not.toContain(2.38); // prettier-ignore
    expect(saidIn('Tengo 38 de fiebre desde hace 3 días', 'temperatureC')).not.toContain(38.3); // prettier-ignore
    expect(saidIn('tomo 1 pastilla y peso 70 kilos', 'heightCm')).not.toContain(1.7); // prettier-ignore
    expect(one('Temperatura treinta y siete desde hace cinco días.', [{ field: 'temperatureC', line: 'L1', quote: 'Temperatura treinta y siete desde hace cinco', said: 37.5, unit: 'none' }]).unclear).toEqual(['temperatureC']); // prettier-ignore
  });

  it('AS-247 a number goes only to the field named before it (saturation and pulse swapped)', () => {
    const swapped = one('Saturación noventa y ocho, pulso ochenta y ocho.', [
      { field: 'oxygenSaturation', line: 'L1', quote: 'ochenta y ocho', said: 88, unit: 'none' }, // prettier-ignore
      { field: 'heartRate', line: 'L1', quote: 'noventa y ocho', said: 98, unit: 'none' }, // prettier-ignore
    ]);
    expect(swapped.values).toEqual({});
    expect(swapped.unclear.sort()).toEqual(['heartRate', 'oxygenSaturation']);
    // Control: the right fields pass.
    const right = one('Saturación noventa y ocho, pulso ochenta y ocho.', [
      { field: 'oxygenSaturation', line: 'L1', quote: 'Saturación noventa y ocho', said: 98, unit: 'none' }, // prettier-ignore
      { field: 'heartRate', line: 'L1', quote: 'pulso ochenta y ocho', said: 88, unit: 'none' }, // prettier-ignore
    ]);
    expect(right.values).toMatchObject({ oxygenSaturation: { value: 98 }, heartRate: { value: 88 } }); // prettier-ignore
  });

  it('AS-247 the answer to a question belongs to the field the question named', () => {
    const lines = [
      { startMs: 0, endMs: 2_000, text: '¿Cuánto pesa?' },
      { startMs: 2_000, endMs: 4_000, text: 'Setenta kilos.' },
    ];
    const proposal = readPreparationAnswer({
      answer: { lines: [{ line: 'L1', speaker: 'nursing' }, { line: 'L2', speaker: 'nursing' }], values: [{ field: 'weightKg', line: 'L2', quote: 'Setenta kilos', said: 70, unit: 'kg' }], heightPosition: null }, // prettier-ignore
      lines,
      markers: conversationOf(lines).markers,
      restore: (phrase) => phrase,
    });
    expect(proposal.values.weightKg?.value).toBe(70);
  });

  it('AS-247 the unit is the one said: pounds only where pounds were said, never kilos', () => {
    expect(one('Pesa ciento cincuenta libras.', [{ field: 'weightKg', line: 'L1', quote: 'Pesa ciento cincuenta libras', said: 150, unit: 'kg' }]).unclear).toEqual(['weightKg']); // prettier-ignore
    expect(one('Pesa 70 kilos.', [{ field: 'weightKg', line: 'L1', quote: 'Pesa 70 kilos', said: 70, unit: 'lb' }]).unclear).toEqual(['weightKg']); // prettier-ignore
    expect(one('Pulso 72.', [{ field: 'heartRate', line: 'L1', quote: 'Pulso 72', said: 72, unit: 'kg' }]).unclear).toEqual(['heartRate']); // prettier-ignore
  });

  it('AS-247 a value taken back by a correction is not proposed', () => {
    expect(one('Presión 150 con 95, perdón, 130 con 85.', [{ field: 'systolicBp', line: 'L1', quote: 'Presión 150 con 95', said: 150, unit: 'none' }]).unclear).toEqual(['systolicBp']); // prettier-ignore
    expect(one('Presión 150 con 95, perdón, 130 con 85.', [{ field: 'systolicBp', line: 'L1', quote: '130 con 85', said: 130, unit: 'none' }]).values.systolicBp?.value).toBe(130); // prettier-ignore
  });

  it('AS-247 what the patient says was measured elsewhere is not the taking', () => {
    const home = one('En la casa me tomé la presión y tenía ciento sesenta con cien.', [{ field: 'systolicBp', line: 'L1', quote: 'presión y tenía ciento sesenta', said: 160, unit: 'none' }], 'patient'); // prettier-ignore
    expect(home.values).toEqual({});
    expect(home.unclear).toEqual([]);
  });

  it('AS-251 by the rules, a value no single sentence holds is typed by hand', () => {
    const proposal = readPreparationByRules([
      { startMs: 0, endMs: 2_000, text: 'Pulso 72.' },
      { startMs: 2_000, endMs: 4_000, text: 'Repito, 72.' },
    ]);
    expect(proposal.values.heartRate).toBeUndefined();
    expect(proposal.unclear).toContain('heartRate');
  });
});

describe('AS-280 the height whisper writes «150 y 8»', () => {
  const ROSA: TranscriptLine[] = [
    { startMs: 0, endMs: 6_000, text: 'Ay, señorita, tengo un dolor de cabeza muy fuerte desde hace dos días y me siento mareada.' }, // prettier-ignore
    { startMs: 6_000, endMs: 12_000, text: 'Bueno, pesa 72 kilos y la talla 150 y 8 centímetros un medida de pie.' }, // prettier-ignore
  ];

  it('AS-280 saidIn reads «150 y 8» as 158, and leaves a pressure, a half and a list as they are', () => {
    expect(saidIn('la talla 150 y 8 centímetros', 'heightCm')).toEqual([158]);
    expect(saidIn('saturación 90 y 4', 'oxygenSaturation')).toEqual([94]);
    expect(saidIn('150 y ocho', 'heightCm')).toEqual([158]);
    // Only for the readings said whole: a temperature keeps its tenth.
    expect(saidIn('temperatura 40 y 2', 'temperatureC')).not.toContain(42);
    expect(saidIn('peso 70 y 5', 'weightKg')).not.toContain(75);
    expect(saidIn('150 y 8')).toEqual([150, 8]);
    expect(saidIn('10 y 5', 'heartRate')).toEqual([10, 5]);
    expect(saidIn('saturación 90 y 3 litros', 'oxygenSaturation')).toEqual([
      90, 3,
    ]);
    expect(saidIn('presión 120 y 80')).toEqual([120, 80]);
    expect(saidIn('36 y medio')).toEqual([36.5]);
    expect(saidIn('18 y 97')).toEqual([18, 97]);
    expect(saidIn('100 y 8')).toEqual([100, 8]);
    expect(saidIn('70 y 2.5')).toEqual([70, 2.5]);
  });

  it('AS-280 proposes the height 158 with its phrase as said', () => {
    const proposal = readPreparationAnswer({
      answer: answer({
        lines: [
          { line: 'L1', speaker: 'patient' },
          { line: 'L2', speaker: 'nursing' },
        ],
        values: [{ field: 'heightCm', line: 'L2', quote: 'la talla 150 y 8 centímetros', said: 158, unit: 'cm' }], // prettier-ignore
      }),
      lines: ROSA,
      markers: conversationOf(ROSA).markers,
      restore: (text) => text,
    });
    expect(proposal.values.heightCm).toEqual({ value: 158, startMs: 6_000, quote: 'la talla 150 y 8 centímetros' }); // prettier-ignore
    expect(proposal.unclear).toEqual([]);
  });

  it('AS-280 where «X y U» is not joined, neither of its numbers is a reading: «peso 80 y 3» is no weight of 3', () => {
    const lines = [{ startMs: 0, endMs: 5_000, text: 'Peso 80 y 3 kilos, temperatura 40 y 2.' }]; // prettier-ignore
    const proposal = readPreparationAnswer({
      answer: answer({
        lines: [{ line: 'L1', speaker: 'nursing' }],
        values: [
          { field: 'weightKg', line: 'L1', quote: 'Peso 80 y 3 kilos', said: 3, unit: 'kg' },
          { field: 'temperatureC', line: 'L1', quote: 'temperatura 40 y 2', said: 40, unit: 'none' },
        ],
      }), // prettier-ignore
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });
    expect(proposal.values).toEqual({});
    expect(proposal.unclear).toEqual(['weightKg', 'temperatureC']);
  });

  it('AS-280 by the rules too, the height is 158 from its one sentence', () => {
    const proposal = readPreparationByRules(sentencesOf(ROSA));
    expect(proposal.values.heightCm?.value).toBe(158);
    expect(proposal.values.weightKg?.value).toBe(72);
  });
});

/** The preparation of the author's libreto (Carmen, 13-10-2026), as the recogniser wrote it. */
const CARMEN: TranscriptLine[] = [
  'Buenos días, [NOMBRE_1].',
  'Sídese, por favor.',
  '¿Qué le trae hoy?',
  'Señorita, desde hace tres días me arde mucho al orinar y voy al baño.',
  'A cada rato.',
  'Hoy me duele un poco la parte de abajo de la orilla.',
  'Ha tenido fiebre.',
  'Anoche me sentí caliente, pero no me tomé la temperatura.',
  'Bueno, vamos a tomarle los signos.',
  'La presión, 110 sobre 70.',
  '110 sobre 70.',
  'El pulso, 88%.',
  'Por un minuto.',
  'Frecuencia cardíaca 16.',
].map((text, at) => ({ startMs: at * 5_000, endMs: at * 5_000 + 4_000, text }));

const carmenSpeakers = CARMEN.map((_, at) => ({
  line: `L${at + 1}`,
  speaker: [3, 4, 5, 7].includes(at) ? ('patient' as const) : ('nursing' as const), // prettier-ignore
}));

const readCarmen = (over: Partial<AnsweredPreparation>) =>
  readPreparationAnswer({
    answer: { lines: carmenSpeakers, values: [], heightPosition: null, ...over }, // prettier-ignore
    lines: CARMEN,
    markers: conversationOf(CARMEN).markers,
    restore: (text) => text,
  });

describe('AS-295 a value whose phrase names another sign is proposed apart, as doubtful', () => {
  it('AS-295 «Frecuencia cardíaca 16» proposed as the breathing is doubtful, not proposed and not unclear', () => {
    const read = readCarmen({
      values: [{ field: 'respiratoryRate', line: 'L14', quote: 'Frecuencia cardíaca 16', said: 16, unit: 'none' }], // prettier-ignore
    });

    expect(read.values).toEqual({});
    expect(read.unclear).toEqual([]);
    expect(read.doubtful).toEqual([
      { field: 'respiratoryRate', value: 16, startMs: 65_000, quote: 'Frecuencia cardíaca 16', named: 'heartRate' }, // prettier-ignore
    ]);
  });

  it('AS-295 a field that already has a believed value has no doubt', () => {
    const lines = [
      { startMs: 0, endMs: 4_000, text: 'Frecuencia cardíaca 16.' },
      { startMs: 5_000, endMs: 9_000, text: 'Frecuencia respiratoria 18.' },
    ];
    const read = readPreparationAnswer({
      answer: answer({
        lines: [{ line: 'L1', speaker: 'nursing' }, { line: 'L2', speaker: 'nursing' }], // prettier-ignore
        values: [
          { field: 'respiratoryRate', line: 'L1', quote: 'Frecuencia cardíaca 16', said: 16, unit: 'none' }, // prettier-ignore
          { field: 'respiratoryRate', line: 'L2', quote: 'Frecuencia respiratoria 18', said: 18, unit: 'none' }, // prettier-ignore
        ],
      }),
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });

    expect(read.values.respiratoryRate?.value).toBe(18);
    expect(read.doubtful).toEqual([]);
  });

  it('AS-295 a number the phrase gives to no sign is unclear, as before', () => {
    const read = readCarmen({
      values: [{ field: 'respiratoryRate', line: 'L13', quote: 'Por un minuto', said: 1, unit: 'none' }], // prettier-ignore
    });
    expect(read.doubtful).toEqual([]);
    expect(read.unclear).toEqual(['respiratoryRate']);
  });
});

describe('AS-365 a reading said twice with two values is proposed apart, as repeated', () => {
  const tail = [
    'Temperatura 37.2, saturación de oxígeno 98%.',
    'Suba hacia la balanza, pesa 58 kilos, la talla 162 centímetros de pie.',
    'Y la cintura, benímetro abdominal, 74 centímetros.',
    'Listo, esperen a la sala, ya le llaman la doctora.',
    'El perímetro abdominal...',
    '64 centímetros y frecuencia respiratoria 16.',
  ];
  const lines = [...CARMEN.map((line) => line.text), ...tail].map(
    (text, at) => ({ startMs: at * 5_000, endMs: at * 5_000 + 4_000, text }),
  );
  const speakers = lines.map((_, at) => ({
    line: `L${at + 1}`,
    speaker: [3, 4, 5, 7].includes(at) ? ('patient' as const) : ('nursing' as const), // prettier-ignore
  }));
  const read = (values: AnsweredPreparation['values'], at = lines) =>
    readPreparationAnswer({
      answer: {
        lines: speakers,
        values,
        heightPosition: null,
      },
      lines: at,
      markers: conversationOf(at).markers,
      restore: (text) => text,
    });
  const said64 = { field: 'abdominalCircumferenceCm', line: 'L20', quote: '64 centímetros', said: 64, unit: 'cm' } as const; // prettier-ignore

  it('AS-365 Carmen: the model proposes 64 and the transcript also says 74 → neither is proposed, both shown with their phrase', () => {
    const got = read([said64]);

    expect(got.values.abdominalCircumferenceCm).toBeUndefined();
    expect(got.doubtful).toEqual([]);
    expect(got.unclear).not.toContain('abdominalCircumferenceCm');
    expect(got.repeated).toEqual([
      {
        field: 'abdominalCircumferenceCm',
        said: [
          { value: 74, startMs: 80_000, quote: 'Y la cintura, benímetro abdominal, 74 centímetros.' }, // prettier-ignore
          { value: 64, startMs: 95_000, quote: '64 centímetros' },
        ],
      },
    ]);
  });

  it('AS-365 the model proposing both values gives them as repeated, not as unclear', () => {
    const got = read([
      { field: 'abdominalCircumferenceCm', line: 'L17', quote: '74 centímetros', said: 74, unit: 'cm' }, // prettier-ignore
      said64,
    ]);

    expect(got.unclear).not.toContain('abdominalCircumferenceCm');
    expect(got.repeated?.map((each) => each.said.map((one) => one.value))).toEqual([[74, 64]]); // prettier-ignore
  });

  it('AS-365 control: the same value said twice is proposed, and nothing is repeated', () => {
    const same = lines.map(
      (line, at) =>
      at === 16 ? { ...line, text: 'Y la cintura, benímetro abdominal, 64 centímetros.' } : line, // prettier-ignore
    );
    const got = read([said64], same);

    expect(got.values.abdominalCircumferenceCm?.value).toBe(64);
    expect(got.repeated).toEqual([]);
  });

  it('AS-365 a pressure said again the same («110 sobre 70», twice) is not repeated, nor its two numbers swapped', () => {
    const got = read([
      { field: 'systolicBp', line: 'L10', quote: '110 sobre 70', said: 110, unit: 'none' }, // prettier-ignore
      { field: 'diastolicBp', line: 'L10', quote: '110 sobre 70', said: 70, unit: 'none' }, // prettier-ignore
      said64,
    ]);

    expect(got.values.systolicBp?.value).toBe(110);
    expect(got.values.diastolicBp?.value).toBe(70);
    expect(got.repeated?.map((each) => each.field)).toEqual(['abdominalCircumferenceCm']); // prettier-ignore
  });

  it('AS-365 (revisión G1) the other way round: the model proposes 74 and the later «64 centímetros» still makes it repeated', () => {
    const got = read([
      { field: 'abdominalCircumferenceCm', line: 'L17', quote: '74 centímetros', said: 74, unit: 'cm' }, // prettier-ignore
    ]);

    expect(got.values.abdominalCircumferenceCm).toBeUndefined();
    expect(got.repeated?.map((each) => each.said.map((one) => one.value))).toEqual([[74, 64]]); // prettier-ignore
  });

  it('AS-365 what the patient says is not a second reading', () => {
    const patient = lines.map(
      (line, at) =>
      at === 7 ? { ...line, text: 'En la casa me midieron el perímetro abdominal, 80 centímetros.' } // prettier-ignore
        : at === 16 ? { ...line, text: 'Y la cintura.' } : line, // prettier-ignore
    );
    const got = read([said64], patient);

    expect(got.values.abdominalCircumferenceCm?.value).toBe(64);

    expect(got.repeated).toEqual([]);
  });
});

describe('AS-365 (revisión) with the rules alone, too', () => {
  it('AS-365 two values in two lines are repeated, not «no entendido»', () => {
    const lines = [
      'El perímetro abdominal 74 centímetros.',
      'Listo.',
      'El perímetro abdominal 64 centímetros.',
    ].map((text, at) => ({
      startMs: at * 5_000,
      endMs: at * 5_000 + 4_000,
      text,
    }));

    const got = readPreparationByRules(lines);

    expect(got.unclear).not.toContain('abdominalCircumferenceCm');
    expect(got.repeated?.map((each) => each.said.map((one) => one.value))).toEqual([[74, 64]]); // prettier-ignore
  });

  it('AS-365 control: one value said once is a value', () => {
    const got = readPreparationByRules([{ startMs: 0, endMs: 4_000, text: 'El perímetro abdominal 74 centímetros.' }]); // prettier-ignore
    expect(got.values.abdominalCircumferenceCm?.value).toBe(74);
    expect(got.repeated).toEqual([]);
  });
});

describe('SC-110 saidIn: the grams after the kilos (D-286 §9)', () => {
  it.each([
    ['Su bebé pesa siete kilos con doscientos.', 7.2],
    ['Pesa 70 kilos con 500 gramos.', 70.5],
  ])('AS-247 «%s» says %s for the weight', (phrase, weight) => {
    expect(saidIn(phrase, 'weightKg')).toContain(weight);
  });

  it('AS-247 control positivo: «70 kilos y medio» and «70 kilos con la ropa» are not read as grams, nor for another sign', () => {
    expect(saidIn('Pesa 70 kilos y medio.', 'weightKg')).toEqual([70.5]);
    expect(saidIn('Pesa 70 kilos con la ropa.', 'weightKg')).toEqual([70]);
    // Revisión M3: «y» joins two readings, not the grams.
    expect(saidIn('Pesa 70 kilos y 165 de talla.', 'weightKg')).toEqual([70, 165]); // prettier-ignore
    expect(saidIn('Pesa 70 kilos con 500 gramos.', 'heightCm')).not.toContain(70.5); // prettier-ignore
  });
});

describe('SC-109 the kilos without their grams (D-286 §9)', () => {
  const lines: TranscriptLine[] = [{ startMs: 0, endMs: 9_000, text: 'Su bebé pesa siete kilos con doscientos.' }]; // prettier-ignore
  const read = (said: number) =>
    readPreparationAnswer({
      answer: { lines: [{ line: 'L1', speaker: 'nursing' }], values: [{ field: 'weightKg', line: 'L1', quote: 'pesa siete kilos con doscientos', said, unit: 'kg' }], heightPosition: null }, // prettier-ignore
      lines,
      markers: conversationOf(lines).markers,
      restore: (text) => text,
    });

  it('AS-247 the kilos alone, when grams were said after them, are not the weight', () => {
    expect(read(7).values.weightKg).toBeUndefined();
    expect(read(7).unclear).toContain('weightKg');
  });

  it('AS-247 control positivo: the kilos with their grams are', () => {
    expect(read(7.2).values.weightKg?.value).toBe(7.2);
  });
});

describe('AS-509 a height said in metres with a word between: «1 con 40»', () => {
  // The sentence the recogniser wrote in a real preparation (25-10-2026).
  const SAID: TranscriptLine[] = [
    { startMs: 0, endMs: 5_000, text: 'Perfecto talla 1 con 40 ahora le voy a medir la cintura.' }, // prettier-ignore
  ];

  it('AS-509 saidIn joins metres and centimetres across «con», «y» or «metro», only for the height', () => {
    expect(saidIn('talla 1 con 40', 'heightCm')).toContain(1.4);
    expect(saidIn('talla 1 y 40', 'heightCm')).toContain(1.4);
    expect(saidIn('talla un metro cuarenta', 'heightCm')).toContain(1.4);
    expect(saidIn('talla un metro con cuarenta', 'heightCm')).toContain(1.4);
    // «1 con 5» is 1,05 or 1,5: neither is said for sure (revisión clínica I1).
    expect(saidIn('mide 1 con 5', 'heightCm')).not.toContain(1.05);
    expect(saidIn('mide 1 con 5', 'heightCm')).not.toContain(1.5);
    expect(saidIn('talla 1,40', 'heightCm')).toContain(1.4);
    expect(saidIn('talla 1.40', 'heightCm')).toContain(1.4);
    // Never for another reading, and never across other words.
    expect(saidIn('desde hace 1 con fiebre de 38', 'temperatureC')).not.toContain(1.38); // prettier-ignore
    expect(saidIn('hace 2 días con 40 de fiebre', 'heightCm')).not.toContain(2.4); // prettier-ignore
    expect(saidIn('peso 1 con 40', 'weightKg')).not.toContain(1.4);
  });

  it('AS-509 proposes 140 by the rules from the real sentence', () => {
    const proposal = readPreparationByRules(sentencesOf(SAID));
    expect(proposal.values.heightCm?.value).toBe(140);
    expect(proposal.unclear).not.toContain('heightCm');
  });

  it.each([
    'Talla uno cuarenta.',
    'Talla un metro cuarenta.',
    'Talla 1 y 40.',
    'Talla 1,40.',
    'Talla 1.40.',
  ])('AS-509 «%s» is 140 by the rules', (text) => {
    const lines = [{ startMs: 0, endMs: 3_000, text }];
    expect(readPreparationByRules(sentencesOf(lines)).values.heightCm?.value).toBe(140); // prettier-ignore
  });

  it('AS-509 positive control: a height with another sign after it in its own words is still the height', () => {
    const lines = [{ startMs: 0, endMs: 3_000, text: 'Talla 1 con 58, y pesa 60 kilos.' }]; // prettier-ignore
    expect(readPreparationByRules(sentencesOf(lines)).values.heightCm?.value).toBe(158); // prettier-ignore
    expect(saidIn('Talla 1 con 58, perímetro de cintura 80', 'heightCm')).toContain(1.58); // prettier-ignore
  });

  it('AS-509 «1 con 5» is no height: 1,05 and 1,5 sound alike', () => {
    const lines = [{ startMs: 0, endMs: 3_000, text: 'Talla 1 con 5.' }];
    expect(readPreparationByRules(sentencesOf(lines)).values.heightCm).toBeUndefined(); // prettier-ignore
  });

  it.each([
    'El hermano mide 1 con 70.',
    'Su papá mide un metro setenta.',
    'La mamá mide 1 y 50, y ella pesa 56.',
    'La talla de la mamá 1 con 50.',
    'Su mamá mide uno cincuenta.',
    'Talla 1 y 86 de cintura.',
  ])(
    'AS-509 D-286 §5 «%s» proposes no height: another person’s, or another sign’s number',
    (text) => {
      // prettier-ignore
      const lines = [{ startMs: 0, endMs: 3_000, text }];
      expect(readPreparationByRules(sentencesOf(lines)).values.heightCm).toBeUndefined(); // prettier-ignore
    },
  );

  it('AS-509 the assistant quoting «talla 1 con 40» as 1.4 metres is backed', () => {
    const proposal = readPreparationAnswer({
      answer: answer({
        lines: [{ line: 'L1', speaker: 'nursing' }],
        values: [{ field: 'heightCm', line: 'L1', quote: 'talla 1 con 40', said: 1.4, unit: 'm' }], // prettier-ignore
      }),
      lines: SAID,
      markers: conversationOf(SAID).markers,
      restore: (text) => text,
    });
    expect(proposal.values.heightCm).toEqual({ value: 140, startMs: 0, quote: 'talla 1 con 40' }); // prettier-ignore
  });
});

describe('AS-514 readPreparationByRules: lo dicho de otro momento o lugar', () => {
  it('AS-514 no se propone ni cuenta como otro valor; lo medido sí', () => {
    const lines = [
      { startMs: 0, endMs: 1_000, text: 'Temperatura en la casa treinta y nueve.' },
      { startMs: 1_000, endMs: 2_000, text: 'Pulso ochenta y dos.' },
    ]; // prettier-ignore
    const proposal = readPreparationByRules(lines);
    expect(proposal.values).toEqual({ heartRate: { value: 82, startMs: 1_000, quote: 'Pulso ochenta y dos.' } }); // prettier-ignore
    expect(proposal.unclear).toEqual(['temperatureC']);
    const measuredToo = readPreparationByRules([
      ...lines,
      { startMs: 2_000, endMs: 3_000, text: 'Temperatura ahora treinta y seis y medio.' },
    ]); // prettier-ignore
    expect(measuredToo.values.temperatureC?.value).toBe(36.5);
    expect(measuredToo.repeated).toEqual([]);
  });
});

describe('AS-247 the weight said with its kilos, after the scale', () => {
  const SCALE: TranscriptLine[] = [
    { startMs: 0, endMs: 2_000, text: 'Súbase a la balanza, por favor.' },
    { startMs: 2_000, endMs: 3_000, text: '56 kilos.' },
    { startMs: 3_000, endMs: 6_000, text: 'Ahora contra la pared, talla 146.' },
  ];
  const readScale = (values: AnsweredPreparation['values']) =>
    readPreparationAnswer({
      answer: {
        lines: SCALE.map((_, at) => ({ line: `L${at + 1}`, speaker: 'nursing' as const })), // prettier-ignore
        values,
        heightPosition: null,
      },
      lines: SCALE,
      markers: conversationOf(SCALE).markers,
      restore: (text) => text,
    });

  it('AS-247 «56 kilos.» with no «peso» is the weight the model placed', () => {
    const proposal = readScale([{ field: 'weightKg', line: 'L2', quote: '56 kilos', said: 56, unit: 'kg' }]); // prettier-ignore
    expect(proposal.values.weightKg).toEqual({ value: 56, startMs: 2_000, quote: '56 kilos' }); // prettier-ignore
    expect(proposal.unclear).toEqual([]);
  });

  it('AS-247 kilos never make another sign: the model placing them as the pulse is not believed', () => {
    const proposal = readScale([{ field: 'heartRate', line: 'L2', quote: '56 kilos', said: 56, unit: 'none' }]); // prettier-ignore
    expect(proposal.values.heartRate).toBeUndefined();
  });
});

describe('AS-596 the preparation read from definitive turns', () => {
  const turn = (
    startMs: number,
    text: string,
    speaker: 'PROFESSIONAL' | 'PATIENT' | null,
    extra: Partial<TranscriptLine> = {},
  ): TranscriptLine => ({
    startMs,
    endMs: startMs + 2_000,
    text,
    speaker,
    speakerSource: speaker === null ? null : 'MODEL',
    definitive: true,
    turnStartMs: startMs,
    ...extra,
  });

  it('AS-596 AS-611 a turn of whoever opened the listening is the taking, and so is the same said by another voice', () => {
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Pesa ochenta kilos.', 'PROFESSIONAL')])).values.weightKg, // prettier-ignore
    ).toMatchObject({ value: 80 });
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'Pesa ochenta kilos.', 'PATIENT')])).values.weightKg, // prettier-ignore
    ).toMatchObject({ value: 80 });
  });

  it('AS-611 with nobody heard as the professional, another voice says a voice, not who: read as without voices', () => {
    // No voiceprint, or one not known that day: every voice is «other-N».
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Pesa ochenta kilos.', 'PATIENT')])).values.weightKg, // prettier-ignore
    ).toMatchObject({ value: 80 });
    // Control: one whoever prepares set by hand as the patient's stays out.
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Pesa ochenta kilos.', 'PATIENT', { speakerSource: 'PROFESSIONAL' })])).values.weightKg, // prettier-ignore
    ).toBeUndefined();
  });

  it('AS-611 words whose voice was not clear are read as a line without a speaker: proposed, to confirm', () => {
    // The case of 03-11-2026: the voiceprint not known, every line «no-se».
    const said = [turn(0, 'Peso 56 kilos, talla 140, pulso 72.', null, { unsure: true }), turn(3_000, 'Temperatura 36.5.', null, { unsure: true })]; // prettier-ignore
    const { values } = readPreparationByRules(sentencesOf(said));
    expect(values.weightKg).toMatchObject({ value: 56 });
    expect(values.heightCm).toMatchObject({ value: 140 });
    expect(values.heartRate).toMatchObject({ value: 72 });
    expect(values.temperatureC).toMatchObject({ value: 36.5 });
    // D-353 §1: the same said by another voice, the professional heard, is
    // read too.
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'Peso 56 kilos, talla 140, pulso 72.', 'PATIENT')])).values.weightKg, // prettier-ignore
    ).toMatchObject({ value: 56 });
    // And as with no voices at all (layer C off).
    expect(
      readPreparationByRules(sentencesOf([turn(0, 'Temperatura 39.', null)])).values.temperatureC, // prettier-ignore
    ).toMatchObject({ value: 39 });
  });

  it("AS-611 with the professional heard, a line not clear is read: the patient's answer at the edge of a turn is proposed, to confirm", () => {
    // Revisión clínica G1 (D-351) left it out; D-353 §1 reads it: a proposal
    // whoever prepares confirms or changes (AS-257).
    const asked = [turn(0, '¿Cuánto pesa?', 'PROFESSIONAL'), turn(2_000, 'Setenta kilos.', null, { unsure: true }), turn(4_000, 'Talla 160.', 'PROFESSIONAL')]; // prettier-ignore
    const { values } = readPreparationByRules(sentencesOf(asked));
    expect(values.weightKg).toMatchObject({ value: 70 });
    expect(values.heightCm).toMatchObject({ value: 160 });
    // Said again in another sentence, the same value has two phrases: typed
    // by hand (REQ-187), as with no voices.
    const echoed = readPreparationByRules(sentencesOf([turn(0, 'Peso 70.', 'PROFESSIONAL'), turn(2_000, 'Peso como setenta.', null, { unsure: true })])); // prettier-ignore
    expect(echoed.values.weightKg).toBeUndefined();
    expect(echoed.unclear).toContain('weightKg');
  });

  it('AS-611 with the model and the professional heard, a line not clear is what the model says it is', () => {
    const lines = [turn(0, '¿Cuánto pesa?', 'PROFESSIONAL'), turn(2_000, 'Setenta kilos.', null, { unsure: true })]; // prettier-ignore
    const read = readPreparationAnswer({
      answer: answer({
        lines: [{ line: 'L1', speaker: 'nursing' }, { line: 'L2', speaker: 'nursing' }], // prettier-ignore
        values: [{ field: 'weightKg', line: 'L2', quote: 'Setenta kilos', said: 70, unit: 'none' }], // prettier-ignore
      }),
      lines: sentencesOf(lines),
      markers: conversationOf(sentencesOf(lines)).markers,
      restore: (text) => text,
    });
    expect(read.values.weightKg).toMatchObject({ value: 70 });
  });

  it('AS-611 with the model, what the model says says who, over the voice of the turn', () => {
    const asked = (speaker: 'PROFESSIONAL' | 'PATIENT') => {
      const lines = [turn(0, 'Buenos días.', 'PROFESSIONAL'), turn(2_000, 'Pesa ochenta kilos.', speaker)]; // prettier-ignore
      return readPreparationAnswer({
        answer: answer({
          lines: [{ line: 'L1', speaker: 'nursing' }, { line: 'L2', speaker: 'nursing' }], // prettier-ignore
          values: [{ field: 'weightKg', line: 'L2', quote: 'Pesa ochenta kilos', said: 80, unit: 'none' }], // prettier-ignore
        }),
        lines,
        markers: conversationOf(lines).markers,
        restore: (text) => text,
      });
    };
    expect(asked('PATIENT').values.weightKg).toMatchObject({ value: 80 });
    // And the professional's turn, the model agreeing.
    expect(asked('PROFESSIONAL').values.weightKg).toMatchObject({ value: 80 });
  });

  it('AS-596 the sentences of one turn keep it, so a question and its answer in one turn read together', () => {
    const sentences = sentencesOf([turn(0, '¿Cuánto pesa? Setenta kilos.', 'PROFESSIONAL')]); // prettier-ignore
    expect(
      sentences.map((s) => [s.text, s.definitive, s.turnStartMs, s.speaker]),
    ).toEqual([
      // prettier-ignore
      ['¿Cuánto pesa?', true, 0, 'PROFESSIONAL'],
      ['Setenta kilos.', true, 0, 'PROFESSIONAL'],
    ]);
  });
});
