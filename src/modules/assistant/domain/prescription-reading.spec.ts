import { describe, expect, it } from 'vitest';

import {
  backedAdvice,
  allergyVerdictOf,
  backedLines,
  blockOf,
  backedFields,
  canonicalLine,
  choosePresentation,
  chosenIsWritten,
  cnmbSearchName,
  cuadroStrength,
  instructionsBeside,
  knownCodes,
  nearNames,
  oneLetterApart,
  presentationFor,
  proposedFields,
  strengthIn,
  totalOf,
  writtenByWeight,
  writtenStrength,
  type BackedLine,
  type PrescriptionProposal,
  type ReadLine,
} from './prescription-reading';

const NOTE = [
  {
    key: 'plan',
    text: 'Amoxicilina 500 mg, una tableta cada 8 horas por 7 días. No dar ibuprofeno por la gastritis.',
  },
];

function read(overrides: Partial<ReadLine> = {}): ReadLine {
  return {
    drug: 'Amoxicilina',
    strength: '500 mg',
    form: 'TABLET',
    doseAmount: 1,
    doseUnit: 'TABLET',
    route: null,
    frequency: 'EVERY_8_HOURS',
    frequencyText: null,
    durationDays: 7,
    instructions: null,
    quote: 'Amoxicilina 500 mg, una tableta cada 8 horas por 7 días',
    ...overrides,
  };
}

function backed(overrides: Partial<BackedLine> = {}): BackedLine {
  return { ...read(), section: 'plan', ...overrides };
}

const TABLET_500 = {
  form: 'TABLET',
  forms: ['TABLET', 'COATED_TABLET', 'CAPSULE'],
  concentration: '500 mg',
  route: 'O - Oral',
};

describe('the phrase of each line (AS-063)', () => {
  const sameText = (text: string) => text;

  it('AS-063 keeps a line whose phrase the note writes, with the note’s own sentence and section', () => {
    const { kept, dropped } = backedLines({
      read: [read()],
      cleared: NOTE[0]!.text,
      sections: NOTE,
      restore: sameText,
    });

    expect(dropped).toBe(0);
    expect(kept).toEqual([
      backed({
        quote: 'Amoxicilina 500 mg, una tableta cada 8 horas por 7 días.',
      }),
    ]);
  });

  it('AS-291 does not propose what the note only says to keep taking, unless it says how', () => {
    const plan = [
      {
        key: 'plan',
        text: 'Continuar con losartán habitual. Continuar con pastillas anticonceptivas de manera habitual. Continuar amoxicilina 500 mg cada 8 horas por 3 días más.',
      },
    ];
    const keep = (drug: string, quote: string, overrides: Partial<ReadLine> = {}) =>
      read({ drug, quote, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, ...overrides }); // prettier-ignore
    const { kept } = backedLines({
      read: [
        keep('losartán', 'Continuar con losartán habitual.'),
        keep('pastillas anticonceptivas', 'Continuar con pastillas anticonceptivas de manera habitual.', { form: 'TABLET' }), // prettier-ignore
        // Positive control: a continuation that says how is a prescription.
        keep('Amoxicilina', 'Continuar amoxicilina 500 mg cada 8 horas por 3 días más.', { strength: '500 mg', frequency: 'EVERY_8_HOURS', durationDays: 3 }), // prettier-ignore
      ],
      cleared: plan[0]!.text,
      sections: plan,
      restore: sameText,
    });

    expect(kept.map((line) => line.drug)).toEqual(['Amoxicilina']);
  });

  it('AS-063 drops a line whose phrase is not in the note, or that the note denies', () => {
    const { kept, dropped, withdrawn } = backedLines({
      read: [
        read({ quote: 'Azitromicina 500 mg una vez al día' }),
        read({ drug: 'Ibuprofeno', quote: 'dar ibuprofeno por la gastritis' }),
        read(),
      ],
      cleared: NOTE[0]!.text,
      sections: NOTE,
      restore: sameText,
    });

    // AS-487. The denied one is seen as not for prescribing; only the one
    // the note does not say is dropped.
    expect(dropped).toBe(1);
    expect(withdrawn.map((line) => line.heard)).toEqual(['ibuprofeno']);
    expect(kept.map((line) => line.drug)).toEqual(['Amoxicilina']);
  });

  it('AS-063 puts the pseudonymizer’s markers back before looking for the phrase in the note', () => {
    const note = [{ key: 'plan', text: 'Indicaciones de la doctora Pérez: paracetamol 500 mg cada 8 horas.' }]; // prettier-ignore
    const { kept } = backedLines({
      read: [read({ drug: 'Paracetamol', quote: 'doctora [PERSONA_1]: paracetamol 500 mg cada 8 horas' })], // prettier-ignore
      cleared:
        'Indicaciones de la doctora [PERSONA_1]: paracetamol 500 mg cada 8 horas.',
      sections: note,
      restore: (text) => text.replace('[PERSONA_1]', 'Pérez'),
    });

    expect(kept).toHaveLength(1);
  });
});

describe('the presentation (AS-066)', () => {
  it('AS-066 takes the presentation the note’s form and strength agree with, in the cuadro’s words', () => {
    expect(presentationFor(TABLET_500, { form: 'CAPSULE', strength: '500 MG' })).toEqual({ form: 'CAPSULE', concentration: '500 mg', route: 'O - Oral' }); // prettier-ignore
  });

  it('AS-066 a presentation that contradicts the written strength or form is no presentation', () => {
    expect(presentationFor(TABLET_500, { form: null, strength: '250 mg' })).toBeNull(); // prettier-ignore
    expect(presentationFor(TABLET_500, { form: 'SYRUP', strength: null })).toBeNull(); // prettier-ignore
    expect(presentationFor(undefined, { form: null, strength: null })).toBeNull(); // prettier-ignore
    // Control: with nothing written, the chosen presentation stands.
    expect(presentationFor(TABLET_500, { form: null, strength: null })?.form).toBe('TABLET'); // prettier-ignore
  });

  it('AS-066 a range of the cuadro takes the figure written inside it, and no figure when none was written', () => {
    const range = { form: 'TABLET', concentration: '1 mg - 5 mg' };
    expect(presentationFor(range, { form: null, strength: '2 mg' })?.concentration).toBe('2 mg'); // prettier-ignore
    expect(presentationFor(range, { form: null, strength: '7 mg' })).toBeNull();
    expect(presentationFor(range, { form: null, strength: null })?.concentration).toBeNull(); // prettier-ignore
  });
});

describe('«Uso continuo» when the note says it (AS-503, AS-504)', () => {
  const LEVO = {
    form: 'TABLET',
    forms: ['TABLET'],
    concentration: '50 mcg',
    route: 'O - Oral',
  };
  const levothyroxine = (quote: string, overrides: Partial<BackedLine> = {}) =>
    backed({
      drug: 'Levotiroxina',
      strength: '50 mcg',
      durationDays: null,
      frequency: 'ONCE_DAILY',
      quote,
      ...overrides,
    });
  const L13 =
    'Levotiroxina 50 microgramos tabletas, una tableta al día por vía oral en ayunas, sola con agua antes del desayuno, de uso continuo.';

  it('AS-503 the L13 sentence «… de uso continuo» proposes «Uso continuo», no days and no quantity: never counted', () => {
    const chosen = presentationFor(LEVO, { form: 'TABLET', strength: '50 mcg' }); // prettier-ignore
    const { fields, unsaid } = proposedFields(levothyroxine(L13), chosen, L13);

    expect(fields).toMatchObject({
      doseAmount: 1,
      frequency: 'ONCE_DAILY',
      durationDays: null,
      continuousUse: true,
      quantity: null,
    });
    expect(unsaid).not.toContain('quantity');
  });

  it('AS-503 days the sentence backs win: never dropped for a «uso continuo» said with them (revisión clínica C2)', () => {
    for (const [quote, days] of [
      [
        'Prednisona 20 mg al día por 5 días y luego 5 mg de forma permanente.',
        5,
      ],
      [
        'Ibuprofeno 400 mg cada 8 horas por 3 días, evite el uso permanente.',
        3,
      ],
      [
        'Levotiroxina 50 mcg, una tableta al día, de uso continuo, receta para 90 días.',
        90,
      ],
    ] as const) {
      const { fields } = proposedFields(levothyroxine(quote, { durationDays: days }), null, quote); // prettier-ignore
      expect(fields, quote).toMatchObject({ continuousUse: false, durationDays: days }); // prettier-ignore
    }
  });

  it('AS-503 a sentence of two medicines marks neither (revisión clínica C1)', () => {
    const quote = 'Amoxicilina 500 mg cada 8 horas y levotiroxina 50 mcg al día de uso continuo.'; // prettier-ignore
    expect(proposedFields(levothyroxine(quote), null, quote).fields.continuousUse).toBe(false); // prettier-ignore
    expect(proposedFields(backed({ quote, durationDays: null }), null, quote).fields.continuousUse).toBe(false); // prettier-ignore
  });

  it('AS-503 the closed list: each expression said of the treatment counts', () => {
    for (const said of [
      'de uso continuo',
      'Uso continuo, no suspender',
      'de uso continuo sin suspender',
      'en ayunas antes del desayuno de forma continua',
      'tratamiento continuo',
      'de forma continua',
      'de manera continua',
      'de por vida',
      'uso permanente',
      'tratamiento permanente',
      'de forma permanente',
      'permanentemente',
      'uso indefinido',
      'por tiempo indefinido',
      'indefinidamente',
      'tratamiento crónico',
      'de uso crónico',
    ]) {
      const quote = `Levotiroxina 50 mcg al día, ${said}.`;
      const line = backed({ drug: 'Levotiroxina', quote, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
      expect(proposedFields(line, null, quote, { atcCode: 'H03AA01' }).fields.continuousUse, said).toBe(true); // prettier-ignore
    }
  });

  it('AS-503 «continuar», «siga con», «mantener», a «dolor permanente» or a denied continuous use do not count', () => {
    for (const said of [
      'Continuar amoxicilina 500 mg cada 8 horas por 3 días más.',
      'Siga con la levotiroxina de 50 microgramos, una tableta al día.',
      'Mantener enalapril 10 mg al día.',
      'Paracetamol 500 mg cada 8 horas si dolor permanente.',
      'Ibuprofeno 400 mg cada 8 horas, no es de uso continuo.',
      'Omeprazol 20 mg al día, sin uso continuo.',
      'Ibuprofeno 400 mg, nunca de por vida.',
      'Ibuprofeno 400 mg cada 8 horas, evitar uso crónico.',
      'Diclofenaco 50 mg, uso continuo no indicado.',
      'Omeprazol 20 mg, jamás de uso continuo.',
      'Si la TSH sale normal, pasar a uso continuo.',
      'Metformina 500 mg, valorar uso continuo en el próximo control.',
      'Ibuprofeno 400 mg por dolor lumbar de forma continua desde hace un mes.',
      'Antes tomaba enalapril de por vida.',
      'Salbutamol 100 mcg, dos inhalaciones, uso continuo del inhalador de rescate.',
      'Jarabe 5 ml cada 8 horas, tos de continuo.',
    ]) {
      const line = backed({ drug: said.split(' ')[0]!, quote: said, durationDays: null, frequency: 'EVERY_8_HOURS' }); // prettier-ignore
      expect(proposedFields(line, null, said, { atcCode: 'M01AE01' }).fields.continuousUse, said).toBe(false); // prettier-ignore
      expect(proposedFields({ ...line, frequency: 'ONCE_DAILY' }, null, said, { atcCode: 'M01AE01' }).fields.continuousUse, said).toBe(false); // prettier-ignore
    }
  });

  it('AS-503 second clinical round: another medicine, a term said in any unit, or anything after the expression never marks', () => {
    for (const quote of [
      'Amoxicilina 500 mg cada 8 horas y losartán de uso continuo.',
      'Amoxicilina 500 mg cada 8 horas y metformina 500 mg de uso continuo.',
      'Amoxicilina de 500 cada 8 horas y losartán de 50 de uso continuo.',
      'Omeprazol 20 mg al día de forma continua durante 3 meses.',
      'Omeprazol 20 mg al día por un mes, de forma continua.',
      'Paracetamol 500 mg cada 8 horas de forma continua por 48 horas.',
      'Ibuprofeno 400 mg cada 8 horas por una quincena de forma continua.',
      'Paracetamol 500 mg cada 6 horas de manera continua hasta el control.',
      'Paracetamol 500 mg de forma continua mientras haya fiebre.',
      'Diclofenaco 50 mg cada 12 horas, uso crónico desaconsejado.',
      'Diclofenaco 50 mg cada 12 horas, uso crónico peligroso por gastritis.',
      'Prednisona 5 mg al día, uso crónico hasta nueva valoración.',
    ]) {
      const line = backed({ drug: quote.split(' ')[0]!, quote, durationDays: null, frequency: 'EVERY_8_HOURS' }); // prettier-ignore
      expect(proposedFields(line, null, quote).fields.continuousUse, quote).toBe(false); // prettier-ignore
    }
  });

  it('AS-503 third clinical round: another medicine by comma, any term, a condition anywhere, or «de forma continua» off once a day never marks', () => {
    for (const [quote, frequency] of [
      ['Clopidogrel 75 mg diario, AAS de por vida.', 'ONCE_DAILY'],
      [
        'Clopidogrel 75 mg al día 12 meses, aspirina de por vida.',
        'ONCE_DAILY',
      ],
      [
        'Amoxicilina 500 mg cada 8 horas, losartán de uso continuo.',
        'EVERY_8_HOURS',
      ],
      [
        'Amoxicilina 500 mg cada 8 horas + losartán de uso continuo.',
        'EVERY_8_HOURS',
      ],
      [
        'Amoxicilina de quinientos cada 8 horas, losartán de cincuenta de uso continuo.',
        'EVERY_8_HOURS',
      ],
      ['Omeprazol 20 mg al día 3 meses, de forma continua.', 'ONCE_DAILY'],
      ['Omeprazol 20 mg al día x3 meses de uso continuo.', 'ONCE_DAILY'],
      ['Omeprazol 20 mg al día por 3 sem, de uso continuo.', 'ONCE_DAILY'],
      [
        'Omeprazol 20 mg al día por los próximos 3 meses de uso continuo.',
        'ONCE_DAILY',
      ],
      [
        'Omeprazol 20 mg al día por 3 a 6 meses, de uso continuo.',
        'ONCE_DAILY',
      ],
      [
        'Ibuprofeno 400 mg cada 8 horas por 5-7 días, de uso continuo.',
        'EVERY_8_HOURS',
      ],
      ['Omeprazol 20 mg al día por doce meses, de uso continuo.', 'ONCE_DAILY'],
      [
        'Si persiste el dolor, ibuprofeno 400 mg cada 8 horas de uso continuo.',
        'EVERY_8_HOURS',
      ],
      [
        'Mientras dure la fiebre, paracetamol 500 mg cada 6 horas de uso continuo.',
        'EVERY_6_HOURS',
      ],
      [
        'Ibuprofeno 400 mg cada 8 horas en caso de dolor, de uso continuo.',
        'EVERY_8_HOURS',
      ],
      ['Paracetamol 500 mg a demanda, de uso continuo.', 'EVERY_8_HOURS'],
      [
        'Prednisona 20 mg al día, luego descenso progresivo, uso crónico.',
        'ONCE_DAILY',
      ],
      [
        'Ácido fólico 1 mg al día durante el embarazo, de uso continuo.',
        'ONCE_DAILY',
      ],
      ['Por ahora, omeprazol 20 mg al día de uso continuo.', 'ONCE_DAILY'],
      ['Ibuprofeno 400 mg cada 8 horas de forma continua.', 'EVERY_8_HOURS'],
    ] as const) {
      const line = backed({ drug: quote.replace(/^(Si persiste el dolor|Mientras dure la fiebre|Por ahora), /, '').split(' ')[0]!, quote, durationDays: null, frequency }); // prettier-ignore
      expect(proposedFields(line, null, quote).fields.continuousUse, quote).toBe(false); // prettier-ignore
    }
  });

  it('AS-503 fourth clinical round: every word of the sentence must be how it is taken or the medicine itself', () => {
    for (const [quote, frequency] of [
      [
        'Amoxicilina 500 mg cada 8 horas, tratamiento continuo sin suspender.',
        'EVERY_8_HOURS',
      ],
      [
        'Ciprofloxacina 500 mg cada 12 horas, de uso continuo, no suspender aunque mejore.',
        'EVERY_12_HOURS',
      ],
      [
        'Enoxaparina 40 mg subcutánea al día, de uso continuo, completar esquema posquirúrgico.',
        'ONCE_DAILY',
      ],
      [
        'Omeprazol 20 mg en ayunas, de uso continuo, solo en la terapia de erradicación.',
        'ONCE_DAILY',
      ],
      [
        'Ibuprofeno 400 mg cada 8 horas, de uso continuo, máximo 7d.',
        'EVERY_8_HOURS',
      ],
      [
        'Paracetamol 500 mg cada 8 horas por 72h, de uso continuo.',
        'EVERY_8_HOURS',
      ],
      ['Omeprazol 20 mg al día por 8sem, de uso continuo.', 'ONCE_DAILY'],
      [
        'Omeprazol 20 mg en ayunas por un trimestre, de uso continuo.',
        'ONCE_DAILY',
      ],
      ['Ceftriaxona 1 g IM al día por 3 dosis, de uso continuo.', 'ONCE_DAILY'],
      [
        'Loratadina 10 mg al día según síntomas, de uso continuo.',
        'ONCE_DAILY',
      ],
      [
        'Paracetamol 500 mg cada 8 horas por razón necesaria, de uso continuo.',
        'EVERY_8_HOURS',
      ],
      [
        'Prednisona 20 mg al día en pauta descendente, de uso continuo.',
        'ONCE_DAILY',
      ],
      [
        'Prednisona 20 mg al día, después media tableta, de uso crónico.',
        'ONCE_DAILY',
      ],
      [
        'Amoxicilina 500 mg cada 8 horas, losartán al día, de uso continuo.',
        'EVERY_8_HOURS',
      ],
      ['Clopidogrel 75 mg al día, AAS al día, de por vida.', 'ONCE_DAILY'],
    ] as const) {
      const line = backed({ drug: quote.split(' ')[0]!, quote, durationDays: null, frequency }); // prettier-ignore
      expect(proposedFields(line, null, quote).fields.continuousUse, quote).toBe(false); // prettier-ignore
    }
  });

  it('AS-503 an anti-infective (ATC J, P) is never of continuous use, even said so once a day', () => {
    const quote = 'Azitromicina 500 mg una vez al día, de forma continua.';
    const line = backed({ drug: 'Azitromicina', quote, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
    expect(proposedFields(line, null, quote, { atcCode: 'J01FA10' }).fields.continuousUse).toBe(false); // prettier-ignore
    // Positive control: the same sentence of a medicine of another group.
    expect(proposedFields({ ...line, drug: 'Levotiroxina', quote: quote.replace('Azitromicina', 'Levotiroxina') }, null, quote.replace('Azitromicina', 'Levotiroxina'), { atcCode: 'H03AA01' }).fields.continuousUse).toBe(true); // prettier-ignore
  });

  it('AS-503 fifth clinical round: «sin uso crónico» denies it, and a term in the next sentence of the note wins', () => {
    for (const quote of [
      'Ketorolaco 10 mg cada 8 horas, sin uso crónico.',
      'Diclofenaco 50 mg cada 12 horas, sin uso continuo.',
      'Prednisona 20 mg en la mañana, sin uso indefinido.',
      'Omeprazol 20 mg al día, sin uso continuo.',
    ]) {
      const line = backed({ drug: quote.split(' ')[0]!, quote, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
      expect(proposedFields(line, null, quote, { atcCode: 'M01AB15' }).fields.continuousUse, quote).toBe(false); // prettier-ignore
    }
    for (const [own, next] of [
      [
        'Ketorolaco 10 mg una vez al día, de uso continuo.',
        'No más de 5 días.',
      ],
      ['Ibuprofeno 400 mg una vez al día, de uso continuo.', 'Máximo 5 días.'],
      [
        'Paracetamol 500 mg una vez al día, de uso continuo.',
        'Hasta que ceda la fiebre.',
      ],
      [
        'Omeprazol 20 mg una vez al día en ayunas, de forma continua.',
        'Tomar durante 4 semanas.',
      ],
      [
        'Prednisona 20 mg en la mañana, de uso continuo.',
        'Por 5 días y luego suspender.',
      ],
    ] as const) {
      const line = backed({ drug: own.split(' ')[0]!, quote: own, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
      expect(proposedFields(line, null, `${own} ${next}`, { atcCode: 'M01AE01' }).fields.continuousUse, next).toBe(false); // prettier-ignore
    }
    // Positive control: the visit after it is no term of the medicine (L13).
    const levo = 'Levotiroxina 50 mcg una vez al día, de uso continuo.';
    const line = backed({ drug: 'Levotiroxina', quote: levo, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
    expect(proposedFields(line, null, `${levo} Control en tres meses.`, { atcCode: 'H03AA01' }).fields.continuousUse).toBe(true); // prettier-ignore
    // And «tratamiento continuo» of a medicine every 8 hours is «pautado» (D-296 §5).
    const ketorolac = 'Ketorolaco 10 mg cada 8 horas, tratamiento continuo.';
    expect(proposedFields(backed({ drug: 'Ketorolaco', quote: ketorolac, durationDays: null, frequency: 'EVERY_8_HOURS' }), null, ketorolac, { atcCode: 'M01AB15' }).fields.continuousUse).toBe(false); // prettier-ignore
  });

  it('AS-503 sixth clinical round: what follows in the note until the next medicine — a term beside the visit, a compact term, a withdrawal, a condition — wins', () => {
    const own = 'Prednisona 20 mg en la mañana, de uso continuo.';
    for (const after of [
      'Por 5 días y control.',
      'Por 5 días y luego acudir a control.',
      'Por 7 días, luego regresar.',
      'Hasta el control en 5 días.',
      'Control en 5 días y suspender.',
      'Por 72h.',
      'Por 5d.',
      'Por 7dias.',
      'Por 8sem.',
      'Tomar con alimentos. Por 5 días.',
      'Luego retirar.',
      'Al mejorar, dejar.',
      'Descontinuar al mejorar.',
      'Esquema descendente.',
      'Luego bajar a 10 mg.',
      'En caso de dolor.',
      'PRN.',
      'Por razones necesarias.',
      'Mientras dure el dolor.',
      'Solo por hoy.',
      'Cinco dosis.',
      'Tres tomas en total.',
    ]) {
      const line = backed({ drug: 'Prednisona', quote: own, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
      expect(proposedFields(line, null, `${own} ${after}`, { atcCode: 'H02AB07' }).fields.continuousUse, after).toBe(false); // prettier-ignore
    }
    // «por un tiempo» is a term, not «tiempo indefinido».
    const vague =
      'Ibuprofeno 400 mg una tableta al día por un tiempo, de uso continuo.';
    expect(proposedFields(backed({ drug: 'Ibuprofeno', quote: vague, durationDays: null, frequency: 'ONCE_DAILY' }), null, vague, { atcCode: 'M01AE01' }).fields.continuousUse).toBe(false); // prettier-ignore
    // Positive control: L13 as Gemini wrote it, with what follows it in the plan.
    const levo = 'Levotiroxina 50 microgramos tabletas, una tableta al día por vía oral en ayunas con agua antes del desayuno, de forma continua.'; // prettier-ignore
    const plan = `${levo} Se solicita examen de TSH de control. Control en tres meses. Acudir antes de la cita si presenta palpitaciones, nerviosismo, temblor, pérdida inexplicable de peso o reaparición de cansancio fuerte.`; // prettier-ignore
    expect(proposedFields(backed({ drug: 'Levotiroxina', quote: levo, durationDays: null, frequency: 'ONCE_DAILY' }), null, plan, { atcCode: 'H03AA01' }).fields.continuousUse).toBe(true); // prettier-ignore
    // A term said after it, even of another medicine, leaves it unmarked:
    // the safe side (séptima ronda clínica).
    const two = `${levo} Paracetamol 500 mg cada 8 horas por 3 días si hay dolor.`;
    expect(proposedFields(backed({ drug: 'Levotiroxina', quote: levo, durationDays: null, frequency: 'ONCE_DAILY' }), null, two, { atcCode: 'H03AA01' }).fields.continuousUse).toBe(false); // prettier-ignore
  });

  it('AS-503 seventh clinical round: everything after the line in the note is read, across lines and other medicines', () => {
    const own = 'Prednisona 20 mg una tableta en la mañana, de uso continuo.';
    for (const after of [
      '\nPor 5 días y luego suspender.',
      '\n   Por 5 días.\n2. Control en una semana.',
      '\r\nPor 5 días y suspender.',
      ' Por 5 días, luego 10 mg por 5 días y suspender.',
      ' Por 5 días (5 tabletas).',
      ' Total: 10 tabletas por 10 días.',
      ' Uso a demanda.',
      ' SOS.',
      ' P.R.N.',
      ' Solo cuando tenga dolor.',
      ' Solo en crisis.',
      ' Ante dolor intenso.',
      ' Suspender y acudir a emergencia si presenta sangrado.',
      ' Consultar si no mejora y suspender.',
      ' Un ciclo.',
      ' Omeprazol 20 mg al día. Ambos por 5 días.',
    ]) {
      const line = backed({ drug: 'Prednisona', quote: own, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
      expect(proposedFields(line, null, `${own}${after}`, { atcCode: 'H02AB07' }).fields.continuousUse, after).toBe(false); // prettier-ignore
    }
    // The same sentence again in another section, with a term after it there.
    const twice = `## Plan\n${own}\n## Indicaciones\n${own} Por 5 días y luego suspender.`;
    expect(proposedFields(backed({ drug: 'Prednisona', quote: own, durationDays: null, frequency: 'ONCE_DAILY' }), null, twice, { atcCode: 'H02AB07' }).fields.continuousUse).toBe(false); // prettier-ignore
    // Positive control: L13 with a line break before the visit.
    const levo = 'Levotiroxina 50 microgramos tabletas, una tableta al día por vía oral en ayunas con agua antes del desayuno, de forma continua.'; // prettier-ignore
    expect(proposedFields(backed({ drug: 'Levotiroxina', quote: levo, durationDays: null, frequency: 'ONCE_DAILY' }), null, `${levo}\nControl en tres meses.\nAcudir antes de la cita si presenta palpitaciones, nerviosismo o temblor.`, { atcCode: 'H03AA01' }).fields.continuousUse).toBe(true); // prettier-ignore
  });

  it('AS-503 eighth clinical round: a warning stretch never hides a withdrawal; what precedes it in its section and any dose after it count', () => {
    const own = 'Prednisona 20 mg una tableta en la mañana, de uso continuo.';
    const line = backed({ drug: 'Prednisona', quote: own, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
    const marked = (note: string) => proposedFields(line, null, note, { atcCode: 'H02AB07' }).fields.continuousUse; // prettier-ignore
    for (const after of [
      'Regresar en 5 días para retirar el corticoide.',
      'Regresar al completar el tratamiento de 5 días para valorar retiro.',
      'Acudir a control al terminar los 7 días de tratamiento.',
      'Posteriormente media tableta en la mañana.',
      'Completar el tratamiento.',
      'Fin del tratamiento con la endoscopia.',
      'Por un trimestre.',
      'Por 7 noches.',
    ]) {
      expect(marked(`## Plan\n${own} ${after}`), after).toBe(false);
    }
    for (const before of [
      'Tratamiento por 10 días:',
      'Corticoide oral por cinco días.',
      'Por 5 días;',
    ]) {
      // prettier-ignore
      expect(marked(`## Plan\n${before}\n${own}`), before).toBe(false);
    }
    // Positive control: what precedes it in another section does not count,
    // and L13 keeps its mark with its own plan.
    expect(marked(`## Enfermedad actual\nDolor desde hace 3 días.\n\n## Plan\n${own}`)).toBe(true); // prettier-ignore
    const levo = 'Levotiroxina 50 microgramos tabletas, una tableta al día por vía oral en ayunas con agua antes del desayuno, de forma continua.'; // prettier-ignore
    expect(proposedFields(backed({ drug: 'Levotiroxina', quote: levo, durationDays: null, frequency: 'ONCE_DAILY' }), null, `## Plan\n${levo} Se solicita examen de TSH de control. Control en tres meses. Acudir antes de la cita si presenta palpitaciones, nerviosismo, temblor, pérdida inexplicable de peso o reaparición de cansancio fuerte.`, { atcCode: 'H03AA01' }).fields.continuousUse).toBe(true); // prettier-ignore
  });

  it('AS-503 another medicine’s line after it is no scheme of this one: both keep their mark (consulta del 26-10-2026)', () => {
    const losartan =
      'Losartán 50 mg, una tableta al día en la mañana de forma continua.';
    const amlodipine =
      'Amlodipino 5 mg, una tableta una vez al día de forma continua.';
    const note = `## Plan\nImpresión diagnóstica: hipertensión arterial. ${losartan} ${amlodipine} Se solicitan exámenes de sangre. Control en un mes.`; // prettier-ignore
    const mark = (drug: string, quote: string, atc: string) => proposedFields(backed({ drug, quote, durationDays: null, frequency: 'ONCE_DAILY' }), null, note, { atcCode: atc }).fields.continuousUse; // prettier-ignore
    expect(mark('Losartán', losartan, 'C09CA01')).toBe(true);
    expect(mark('Amlodipino', amlodipine, 'C08CA01')).toBe(true);
    // A later dose of the same medicine, or one with no medicine named, still takes it away.
    const own = 'Prednisona 20 mg una tableta en la mañana, de uso continuo.';
    const line = backed({ drug: 'Prednisona', quote: own, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
    for (const after of [
      'Luego 10 mg en la mañana.',
      'Prednisona 10 mg desde el lunes.',
      'Después media tableta.',
    ]) {
      expect(proposedFields(line, null, `## Plan\n${own} ${after}`, { atcCode: 'H02AB07' }).fields.continuousUse, after).toBe(false); // prettier-ignore
    }
  });

  it('AS-503 «de uso continuo, sin suspender» once a day still marks', () => {
    const quote = 'Losartán 50 mg al día, de uso continuo, sin suspender.';
    const line = backed({ drug: 'Losartán', quote, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
    expect(proposedFields(line, null, quote, { atcCode: 'C09CA01' }).fields.continuousUse).toBe(true); // prettier-ignore
  });

  it('AS-503 the affirmative forms still mark: L13 and L03 as the notes wrote them', () => {
    for (const [drug, quote] of [
      [
        'Levotiroxina',
        'Levotiroxina 50 microgramos tabletas, una tableta al día por vía oral en ayunas con agua antes del desayuno, de forma continua.',
      ],
      [
        'Amlodipina',
        'Amlodipina 5 mg vía oral, una tableta una vez al día de uso continuo.',
      ],
      ['Losartán', 'Losartán 50 mg al día, de uso continuo sin suspender.'],
    ] as const) {
      const line = backed({ drug, quote, durationDays: null, frequency: 'ONCE_DAILY' }); // prettier-ignore
      expect(proposedFields(line, null, quote).fields.continuousUse, quote).toBe(true); // prettier-ignore
    }
  });

  it('AS-503 only the line’s own sentence counts: the next one of the note never marks it (revisión clínica G1)', () => {
    const own = 'Amoxicilina 500 mg una tableta cada 8 horas.';
    for (const next of [
      'Es de uso continuo.',
      'Losartán de por vida.',
      'El hipotiroidismo es de tratamiento crónico.',
    ]) {
      // prettier-ignore
      const note = `${own} ${next}`;
      expect(proposedFields(backed({ quote: own, durationDays: null }), null, note).fields.continuousUse, next).toBe(false); // prettier-ignore
    }
  });

  it('AS-503 «Dosis única» is never of continuous use (PR-124)', () => {
    const quote = 'Albendazol 400 mg dosis única, de uso continuo.';
    const { fields } = proposedFields(
      backed({ drug: 'Albendazol', strength: '400 mg', frequency: 'SINGLE_DOSE', durationDays: null, quote }), // prettier-ignore
      null,
      quote,
    );

    expect(fields.continuousUse).toBe(false);
  });

  // Prueba del autor (02-11-2026): the plan with its warning signs and its
  // non-pharmacological advice, as the note writes them.
  const LOSARTAN = 'Losartán 50 mg tabletas, una tableta al día por la mañana de uso continuo.'; // prettier-ignore
  const losartan = (note: string) =>
    proposedFields(
      backed({ drug: 'Losartán', strength: '50 mg', durationDays: null, frequency: 'ONCE_DAILY', quote: LOSARTAN, instructions: 'por la mañana de uso continuo' }), // prettier-ignore
      presentationFor({ ...LEVO, concentration: '50 mg' }, { form: 'TABLET', strength: '50 mg' }), // prettier-ignore
      note,
    ).fields;

  it('AS-503 «Reducir el consumo de sal» after the line is diet, no tapering: «… de uso continuo» still proposes «Uso continuo»', () => {
    const note = `${LOSARTAN} Se explican signos de alarma para acudir a emergencias de inmediato: dolor de pecho, falta de aire. Reducir el consumo de sal, no agregar sal a la comida servida y evitar alimentos enlatados y embutidos. Continuar con el automonitoreo de la presión arterial en el hogar y registrar los valores. Dieta baja en sodio. Reducir el consumo de sal y abundantes líquidos. Bajar de peso y dejar de fumar.`; // prettier-ignore

    expect(losartan(note)).toMatchObject({ continuousUse: true, durationDays: null, quantity: null }); // prettier-ignore
  });

  it('AS-503 a tapering of the medicine after the line still wins over the mark (control)', () => {
    for (const after of [
      'Reducir la dosis a media tableta en un mes.',
      'Reducir el losartán si la presión baja de 100.',
      'Reducir el consumo de losartán a la mitad.',
      'Dejar de tomar si hay mareo.',
      // Revisión de código: the medicine named any other way.
      'Reducir su consumo a la mitad.',
      'Reducir el consumo de la medicación a la mitad.',
      'Disminuir la ingesta de pastillas.',
      'Reducir el consumo de tabletas.',
      'Dejar el consumo del fármaco.',
      'Reducir el consumo de Cozaar.',
      'Dieta baja en dosis de la pastilla.',
      // Revisión clínica: the medicine coordinated with the diet.
      'Reducir el consumo de sal y del losartán progresivamente.',
      'Reducir el consumo de sal y de losartán.',
      'Reducir el consumo de sal y la pastilla poco a poco.',
      'Reducir el consumo de sal, el losartán gradualmente.',
      'Reducir el consumo de alcohol y del medicamento.',
      'Reducir el consumo de sal y de la medicación de la presión.',
      'Reducir el consumo de sal, embutidos y la tableta.',
      'Bajar de peso y la pastilla.',
    ]) {
      expect(losartan(`${LOSARTAN} ${after}`).continuousUse, after).toBe(false);
    }
  });

  it('AS-503 the instructions do not repeat the continuous use the line already marks', () => {
    expect(instructionsBeside('por la mañana de uso continuo', true)).toBe('por la mañana'); // prettier-ignore
    expect(instructionsBeside('De uso continuo.', true)).toBeNull();
    expect(instructionsBeside('en ayunas, uso continuo, sin suspender', true)).toBe('en ayunas, sin suspender'); // prettier-ignore
    // Not marked: what the note wrote stays as written.
    expect(instructionsBeside('por la mañana de uso continuo', false)).toBe('por la mañana de uso continuo'); // prettier-ignore
    expect(instructionsBeside(null, true)).toBeNull();
    expect(instructionsBeside('en ayunas de por vida', true)).toBe('en ayunas');
    expect(instructionsBeside('Tomar de forma permanente.', true)).toBe(
      'Tomar',
    );
    expect(instructionsBeside('con el desayuno, indefinidamente', true)).toBe('con el desayuno'); // prettier-ignore
    expect(instructionsBeside('en ayunas sin suspender el tratamiento crónico', true)).toBe('en ayunas sin suspender'); // prettier-ignore
  });

  it('AS-504 the canonical line carries the mark only when set: a line of days reads as before', () => {
    const days = { form: 'TABLET', concentration: '500 mg', route: 'ORAL', doseAmount: 1, doseUnit: 'TABLET', frequency: 'EVERY_8_HOURS', frequencyText: null, durationDays: 7, continuousUse: false, quantity: 21 } as const; // prettier-ignore

    expect(canonicalLine('c-1', days)).toBe('c-1 | TABLET | 500 mg | ORAL | 1 TABLET | EVERY_8_HOURS | 7 | 21'); // prettier-ignore
    expect(canonicalLine('c-1', { ...days, durationDays: null, continuousUse: true, quantity: 90 })).toBe('c-1 | TABLET | 500 mg | ORAL | 1 TABLET | EVERY_8_HOURS |  | 90 | CONTINUOUS_USE'); // prettier-ignore
  });
});

describe('what the system fills in, and marks (AS-067, AS-068)', () => {
  it('AS-067 amoxicillin 500 mg every 8 hours for 7 days: 21 tablets, the quantity and the route marked «Nadie lo dijo»', () => {
    const chosen = presentationFor(TABLET_500, { form: 'TABLET', strength: '500 mg' }); // prettier-ignore
    const { fields, unsaid } = proposedFields(backed(), chosen);

    expect(fields).toEqual({
      form: 'TABLET',
      concentration: '500 mg',
      route: 'ORAL',
      doseAmount: 1,
      doseUnit: 'TABLET',
      frequency: 'EVERY_8_HOURS',
      frequencyText: null,
      durationDays: 7,
      continuousUse: false,
      quantity: 21,
    });
    expect(unsaid).toEqual(['route', 'quantity']);
  });

  it('AS-067 «500 mg» of a 500 mg tablet is one tablet, marked; of a 1 000 mg tablet nothing is guessed', () => {
    const line = backed({ doseAmount: null, doseUnit: null });
    const once = proposedFields(line, presentationFor(TABLET_500, { form: null, strength: '500 mg' })); // prettier-ignore
    expect(once.fields.doseAmount).toBe(1);
    expect(once.unsaid).toContain('dose');

    const bigger = { ...TABLET_500, concentration: '1000 mg' };
    const none = proposedFields(
      backed({ doseAmount: null, doseUnit: null, strength: '500 mg' }),
      presentationFor(bigger, { form: null, strength: null }),
    );
    expect(none.fields.doseAmount).toBeNull();
    expect(none.fields.quantity).toBeNull();
  });

  it('AS-067 a presentation chosen with no strength written is marked', () => {
    const { unsaid } = proposedFields(
      backed({ strength: null }),
      presentationFor(TABLET_500, { form: null, strength: null }),
    );
    expect(unsaid).toContain('presentation');
  });

  it('AS-067 the quantity only for a counted unit with a fixed frequency and a duration', () => {
    expect(totalOf(1, 'TABLET', 'EVERY_12_HOURS', 10)).toBe(20);
    expect(totalOf(0.5, 'TABLET', 'ONCE_DAILY', 5)).toBe(3);
    expect(totalOf(1, 'TABLET', 'ONCE_WEEKLY', 28)).toBe(4);
    expect(totalOf(2, 'TABLET', 'SINGLE_DOSE', null)).toBe(2);
    // A syrup goes by the bottle; a written frequency or no duration is not counted.
    expect(totalOf(5, 'MILLILITRE', 'EVERY_8_HOURS', 5)).toBeNull();
    expect(totalOf(1, 'TABLET', null, 5)).toBeNull();
    expect(totalOf(1, 'TABLET', 'EVERY_8_HOURS', null)).toBeNull();
  });

  it('AS-068 a dose written by weight leaves the dose and the quantity empty, and nothing reads the weight', () => {
    const line = backed({
      quote:
        'Amoxicilina suspensión 50 mg/kg/día dividido cada 8 horas por 7 días',
      doseAmount: 50,
      doseUnit: 'MILLIGRAM',
    });
    const { fields, unsaid, doseByWeight } = proposedFields(line, null);

    expect(doseByWeight).toBe(true);
    expect(fields.doseAmount).toBeNull();
    expect(fields.doseUnit).toBeNull();
    expect(fields.quantity).toBeNull();
    expect(unsaid).not.toContain('quantity');
    expect(writtenByWeight('15 mg por kilo cada 6 horas')).toBe(true);
    // Control: a plain dose is not «by weight».
    expect(writtenByWeight('Amoxicilina 500 mg cada 8 horas')).toBe(false);
  });

  it('AS-067 «Dosis única» carries no duration (PR-105)', () => {
    const { fields } = proposedFields(
      backed({ frequency: 'SINGLE_DOSE', durationDays: 1 }),
      null,
    );
    expect(fields.durationDays).toBeNull();
  });
});

describe('the line as one text (AS-072, AS-074)', () => {
  it('AS-074 two lines that say the same compare equal, and a changed dose does not', () => {
    const fields = proposedFields(backed(), presentationFor(TABLET_500, { form: 'TABLET', strength: '500 mg' })).fields; // prettier-ignore
    const same = canonicalLine('c-1', { ...fields, doseAmount: 1.0 });
    expect(canonicalLine('c-1', fields)).toBe(same);
    expect(canonicalLine('c-1', { ...fields, doseAmount: 2 })).not.toBe(same);
    expect(canonicalLine('c-1', fields)).toBe(
      'c-1 | TABLET | 500 mg | ORAL | 1 TABLET | EVERY_8_HOURS | 7 | 21',
    );
  });
});

describe('the allergy rule and what blocks a line (AS-065, AS-069, AS-071)', () => {
  const amoxicillin = 'concept-amoxicillin';
  const keys = new Map([
    [amoxicillin, ['J01CA04', 'dci:amoxicilina']],
    ['concept-penicillin', ['J01CE01', 'dci:bencilpenicilina']],
    ['concept-old-amoxicillin', ['AMOXICILINA', 'dci:amoxicilina']],
  ]);
  const allergy = (substanceConceptId: string | null) => ({
    id: 'a-1',
    substanceConceptId,
    substanceText: 'Alergia',
  });

  it('AS-069 exact by substance key across editions, the same ATC class, or nothing', () => {
    expect(allergyVerdictOf(amoxicillin, [allergy('concept-old-amoxicillin')], keys)).toBe('exact'); // prettier-ignore
    expect(allergyVerdictOf(amoxicillin, [allergy('concept-penicillin')], keys)).toBe('class'); // prettier-ignore
    // PR-064. Free text never matches: comparing texts makes false alerts.
    expect(allergyVerdictOf(amoxicillin, [allergy(null)], keys)).toBe('none');
    expect(allergyVerdictOf(amoxicillin, [], keys)).toBe('none');
  });

  const proposal = (overrides: Partial<PrescriptionProposal> = {}) =>
    ({
      medicine: { conceptId: amoxicillin, code: 'J01CA04', display: 'Amoxicilina' }, // prettier-ignore
      controlled: false,
      ...overrides,
    }) as PrescriptionProposal;
  const none = new Set<string>();

  it('AS-065 AS-070 AS-071 a line without medicine, controlled, unchecked, allergic or already prescribed does not go', () => {
    expect(blockOf(proposal({ medicine: null }), { prescribed: none, allergy: 'none' })).toBe('not-in-cnmb'); // prettier-ignore
    expect(blockOf(proposal({ controlled: true }), { prescribed: none, allergy: 'none' })).toBe('controlled'); // prettier-ignore
    expect(blockOf(proposal(), { prescribed: none, allergy: 'failed' })).toBe('allergy-check-failed'); // prettier-ignore
    expect(blockOf(proposal(), { prescribed: none, allergy: 'exact' })).toBe('allergy-exact'); // prettier-ignore
    expect(blockOf(proposal(), { prescribed: new Set(['J01CA04']), allergy: 'none' })).toBe('already-prescribed'); // prettier-ignore
    // Control: the class informs and the line goes (AS-071).
    expect(blockOf(proposal(), { prescribed: none, allergy: 'class' })).toBeNull(); // prettier-ignore
    expect(blockOf(proposal(), { prescribed: none, allergy: 'none' })).toBeNull(); // prettier-ignore
  });
});

describe('the codes the model wrote (AS-063)', () => {
  it('AS-063 keeps a code of the receta’s lists and empties anything else, never guessing', () => {
    const line = knownCodes({ ...read(), form: 'COMPRIMIDO', doseUnit: 'TABLET', route: 'oral', frequency: 'EVERY_8_HOURS' }); // prettier-ignore

    expect([line.form, line.doseUnit, line.route, line.frequency]).toEqual([null, 'TABLET', null, 'EVERY_8_HOURS']); // prettier-ignore
    expect(knownCodes({ ...read(), form: 'toString' }).form).toBeNull();
  });
});

describe('the name the cuadro is searched by (AS-064)', () => {
  it('AS-064 a combination written «con», «y» or «/» is searched as the cuadro writes it, with «+»', () => {
    expect(cnmbSearchName('amoxicilina con ácido clavulánico')).toBe('amoxicilina + ácido clavulánico'); // prettier-ignore
    expect(cnmbSearchName('Telmisartán y amlodipino')).toBe('Telmisartán + amlodipino'); // prettier-ignore
    expect(cnmbSearchName('sulfametoxazol/trimetoprima')).toBe('sulfametoxazol + trimetoprima'); // prettier-ignore
    // Control: a plain name is searched as written.
    expect(cnmbSearchName('Amoxicilina')).toBe('Amoxicilina');
  });
});

describe('a combination’s strength as the cuadro writes it (AS-066)', () => {
  it('AS-066 «500/125 mg» is «500 mg + 125 mg»; a strength per volume is left alone', () => {
    expect(cuadroStrength('500/125 mg')).toBe('500 mg + 125 mg');
    expect(cuadroStrength('875/125 MG')).toBe('875 mg + 125 mg');
    expect(cuadroStrength('250 mg/5 mL')).toBe('250 mg/5 mL');
    expect(cuadroStrength('500 mg')).toBe('500 mg');
    const combination = { form: 'TABLET', concentration: '500 mg + 125 mg' };
    expect(presentationFor(combination, { form: null, strength: '500/125 mg' })?.concentration).toBe('500 mg + 125 mg'); // prettier-ignore
    // Control: another combination is still not this one.
    expect(presentationFor(combination, { form: null, strength: '875/125 mg' })).toBeNull(); // prettier-ignore
  });
});

describe('a dose by weight never escapes (AS-068, D-084 §5 — clinical review G1)', () => {
  it.each([
    '15 mg/kg/día',
    '15 mg/kilo cada 6 horas',
    '15 mg/kilo/dosis',
    '10 mg x kg',
    '15 mg/kgr',
    '0.1 mg/k cada 8 horas',
    '100 mg/m2sc',
    '1,5 mg/m² SC',
    '1,5 mg/m²',
    '20 mg por kilo de peso',
    'según superficie corporal',
    '2 gotas por kilo',
  ])('AS-068 «%s» is a dose by weight', (text) => {
    expect(writtenByWeight(text)).toBe(true);
  });

  it.each([
    'Amoxicilina 500 mg cada 8 horas',
    '250 mg/5 mL cada 8 horas',
    'Losartán 50 mg diario',
    'Peso 70 kg',
  ])(
    // prettier-ignore
    'AS-068 control: «%s» is not',
    (text) => {
      expect(writtenByWeight(text)).toBe(false);
    },
  );

  it('AS-068 a dose by weight written in ANOTHER sentence of the note empties a dose in mg, not one in tablets', () => {
    const note =
      'Paracetamol jarabe 160 mg/5 mL cada 6 horas por 3 días. Dosis 15 mg/kg.';
    const inMilligrams = backed({ strength: '160 mg/5 mL', doseAmount: 15, doseUnit: 'MILLIGRAM', quote: 'Paracetamol jarabe 160 mg/5 mL cada 6 horas por 3 días' }); // prettier-ignore
    expect(
      proposedFields(inMilligrams, null, note).fields.doseAmount,
    ).toBeNull();
    // Control: a tablet is counted, not weighed.
    expect(proposedFields(backed(), null, note).fields.doseAmount).toBe(1);
  });
});

describe('every field backed by its sentence (AS-063 — clinical review G2)', () => {
  const NOTE_TEXT =
    'Amoxicilina 500 mg cada 8 horas por 7 días. Ibuprofeno 400 mg cada 8 horas por 3 días.';
  const sentence = 'Amoxicilina 500 mg cada 8 horas por 7 días.';

  it('AS-063 a medicine the sentence does not name is no line', () => {
    expect(backedFields(read({ drug: 'ibuprofeno' }), sentence, NOTE_TEXT)).toBeNull(); // prettier-ignore
    expect(backedFields(read(), sentence, NOTE_TEXT)).not.toBeNull();
  });

  it('AS-063 each figure the sentence does not write is emptied; what it writes stays', () => {
    const line = backedFields(read({ doseAmount: 2, durationDays: 10, strength: '875 mg' }), sentence, NOTE_TEXT)!; // prettier-ignore
    expect([line.doseAmount, line.durationDays, line.strength]).toEqual([null, null, null]); // prettier-ignore
    const said = backedFields(read({ doseAmount: 1 }), 'Amoxicilina 500 mg, una tableta cada 8 horas por una semana.', NOTE_TEXT)!; // prettier-ignore
    expect([said.doseAmount, said.durationDays, said.strength]).toEqual([1, 7, '500 mg']); // prettier-ignore
  });

  it('AS-558 AS-063 the figures of a date back no field: «hasta el 05/11/2026» is no 5- nor 11-day course', () => {
    const until = 'Amoxicilina 500 mg cada 8 horas hasta el 05/11/2026.'; // fecha-fija: dato del texto, no se compara con el reloj
    for (const durationDays of [5, 11, 2026]) {
      expect(backedFields(read({ durationDays }), until, until)!.durationDays).toBeNull(); // prettier-ignore
    }
    // As the physician writes them, not only as the pseudonymizer does (second clinical review).
    for (const written of [
      'hasta el 5 de noviembre',
      'hasta el 5/11/2026',
      'hasta el 05/11',
      'hasta el 05/11/26',
      'hasta el 5 de nov',
      'hasta el 5 nov 2026',
      'hasta el 5.11.2026',
      // Third clinical review: the forms the pseudonymizer writes, and bare days.
      'hasta el 05-nov-2026',
      'hasta el 05/NOV/2026',
      'hasta el 2026-11-05',
      'hasta el 5',
      'hasta el día 5',
      'hasta el lunes 5',
      'hasta noviembre 5',
      'del 1/11 al 5/11',
    ]) {
      // fecha-fija: dato del texto
      const sentence = `Amoxicilina 500 mg cada 8 horas ${written}.`;
      for (const durationDays of [5, 11, 26]) {
        expect(backedFields(read({ durationDays }), sentence, sentence)!.durationDays, `${written} · ${durationDays}`).toBeNull(); // prettier-ignore
      }
    }
    // Control: the figures that are not a date still back their fields.
    expect(backedFields(read({ durationDays: 7 }), 'Amoxicilina 500 mg cada 8 horas por 7 días, hasta el 05/11/2026.', NOTE_TEXT)!.durationDays).toBe(7); // prettier-ignore
  });

  it('AS-063 «una vez por semana» never backs a daily frequency (methotrexate)', () => {
    const weekly =
      'Metotrexato 2,5 mg, 3 tabletas una vez por semana por 4 semanas.';
    expect(backedFields(read({ drug: 'metotrexato', strength: '2,5 mg', doseAmount: 3, frequency: 'ONCE_DAILY', durationDays: 28 }), weekly, weekly)!.frequency).toBeNull(); // prettier-ignore
    expect(backedFields(read({ drug: 'metotrexato', strength: '2,5 mg', doseAmount: 3, frequency: 'ONCE_WEEKLY' }), weekly, weekly)!.frequency).toBe('ONCE_WEEKLY'); // prettier-ignore
    // Control: «cada 8 horas» is backed, «cada 12» is not.
    expect(backedFields(read(), sentence, NOTE_TEXT)!.frequency).toBe('EVERY_8_HOURS'); // prettier-ignore
    expect(backedFields(read({ frequency: 'EVERY_12_HOURS' }), sentence, NOTE_TEXT)!.frequency).toBeNull(); // prettier-ignore
  });

  it('AS-063 free text the note does not write is not carried to the receta', () => {
    const line = backedFields(read({ instructions: 'tomar 2 tabletas cada 4 horas', frequencyText: 'después de comer' }), sentence, NOTE_TEXT)!; // prettier-ignore
    expect([line.instructions, line.frequencyText]).toEqual([null, null]);
    const noted = backedFields(read({ instructions: 'por 7 días' }), sentence, NOTE_TEXT)!; // prettier-ignore
    expect(noted.instructions).toBe('por 7 días');
  });

  it('AS-063 what the note suspends, already gives or is allergic to is no line', () => {
    const note = [{ key: 'plan', text: 'Se suspende el ibuprofeno 400 mg cada 8 horas. Ya toma metformina 850 mg cada 12 horas. Alérgico a amoxicilina 500 mg.' }]; // prettier-ignore
    const { kept, dropped, withdrawn, doubtful } = backedLines({
      read: [
        read({ drug: 'ibuprofeno', strength: '400 mg', quote: 'ibuprofeno 400 mg cada 8 horas' }), // prettier-ignore
        read({ drug: 'metformina', strength: '850 mg', quote: 'metformina 850 mg cada 12 horas' }), // prettier-ignore
        read({ drug: 'amoxicilina', quote: 'amoxicilina 500 mg' }),
      ],
      cleared: note[0]!.text,
      sections: note,
      restore: (text) => text,
    });
    // AS-487. None is a line to add; each is seen as not for prescribing.
    expect([kept.length, doubtful.length, withdrawn.length, dropped]).toEqual([0, 0, 3, 0]); // prettier-ignore
  });

  it('AS-063 a decimal written with a point does not cut the sentence', () => {
    const note = [{ key: 'plan', text: 'Warfarina 2.5 mg, una tableta diaria por 30 días.' }]; // prettier-ignore
    const { kept } = backedLines({
      read: [read({ drug: 'warfarina', strength: '2.5 mg', frequency: 'ONCE_DAILY', durationDays: 30, quote: 'Warfarina 2.5 mg, una tableta diaria por 30 días' })], // prettier-ignore
      cleared: note[0]!.text,
      sections: note,
      restore: (text) => text,
    });
    expect(kept[0]).toMatchObject({ strength: '2.5 mg', frequency: 'ONCE_DAILY', durationDays: 30 }); // prettier-ignore
  });
});

describe('the medicine chosen is the one written (AS-064 — clinical review m3)', () => {
  it('AS-064 a plain amoxicillin is not the combination; a salt in the name does not stop the right one', () => {
    expect(chosenIsWritten('Amoxicilina + ácido clavulánico', 'Amoxicilina 500 mg cada 8 horas')).toBe(false); // prettier-ignore
    expect(chosenIsWritten('Amoxicilina + ácido clavulánico', 'Amoxicilina con ácido clavulánico 500/125 mg')).toBe(true); // prettier-ignore
    expect(chosenIsWritten('Levotiroxina sódica', 'Levotiroxina 50 mcg en ayunas')).toBe(true); // prettier-ignore
  });
});

/** The CNMB's own presentations (cnmb-2026.xlsx), as the reader gives them. */
const AMOXICILLIN = [
  { form: 'TABLET', forms: ['TABLET', 'COATED_TABLET', 'CHEWABLE_TABLET', 'CAPSULE'], concentration: '500 mg', route: 'O - Oral' }, // prettier-ignore
  { form: 'POWDER_FOR_ORAL_SUSPENSION', forms: ['POWDER_FOR_ORAL_SUSPENSION'], concentration: '250 mg/5 mL', route: 'O - Oral' }, // prettier-ignore
  { form: 'POWDER_FOR_ORAL_SUSPENSION', forms: ['POWDER_FOR_ORAL_SUSPENSION'], concentration: '100 mg/mL', route: 'O - Oral' }, // prettier-ignore
];
const PARACETAMOL = [
  { form: 'SUPPOSITORY', forms: ['SUPPOSITORY'], concentration: '100 mg', route: 'R - Rectal' }, // prettier-ignore
  { form: 'ORAL_SUSPENSION', forms: ['ORAL_SUSPENSION', 'SYRUP'], concentration: '150 mg/5 mL', route: 'O - Oral' }, // prettier-ignore
  { form: 'INJECTABLE_SOLUTION', forms: ['INJECTABLE_SOLUTION'], concentration: '10 mg/mL', route: 'P - Parenteral' }, // prettier-ignore
  { form: 'TABLET', forms: ['TABLET', 'COATED_TABLET', 'CHEWABLE_TABLET', 'CAPSULE'], concentration: '500 mg', route: 'O - Oral' }, // prettier-ignore
  { form: 'SUPPOSITORY', forms: ['SUPPOSITORY'], concentration: '300 mg', route: 'R - Rectal' }, // prettier-ignore
  { form: 'ORAL_DROPS', forms: ['ORAL_DROPS'], concentration: '100 mg/mL', route: 'O - Oral' }, // prettier-ignore
];

describe('the strength as the cuadro writes it (AS-269)', () => {
  it('AS-269 «500 miligramos», «500mg» and «500 MG» are «500 mg»; grams and micrograms too', () => {
    expect(writtenStrength('500 miligramos')).toBe('500 mg');
    expect(writtenStrength('500mg')).toBe('500 mg');
    expect(writtenStrength('500 MG')).toBe('500 mg');
    expect(writtenStrength('1 gramo')).toBe('1 g');
    expect(writtenStrength('100 microgramos')).toBe('100 mcg');
    expect(writtenStrength('500/125 mg')).toBe('500 mg + 125 mg');
    expect(writtenStrength('250 mg/5 mL')).toBe('250 mg/5 mL');
    expect(writtenStrength('500')).toBe('500');
    expect(writtenStrength(null)).toBeNull();
  });

  it('AS-269 a bare figure right after the medicine («paracetamol de 500») is its strength; elsewhere it is not', () => {
    expect(strengthIn('siga con el paracetamol de 500 cada 8 horas', 'paracetamol')).toBe('500'); // prettier-ignore
    expect(strengthIn('Amoxicilina 500 miligramos cada 8 horas', 'Amoxicilina')).toBe('500 mg'); // prettier-ignore
    expect(strengthIn('paracetamol cada 8 horas', 'paracetamol')).toBeNull();
    expect(strengthIn('y siga con el paracetamol de quinientos cada ocho horas', 'paracetamol')).toBe('500'); // prettier-ignore
    expect(strengthIn('amoxicilina de quinientos miligramos, una cápsula', 'amoxicilina')).toBe('500 mg'); // prettier-ignore
  });
});

describe('the presentation when the model chose none (AS-269, AS-270, AS-272)', () => {
  it('AS-270 amoxicillin 500 mg capsule: the only solid of 500 mg, as a capsule, with the cuadro’s oral route', () => {
    const chosen = choosePresentation(AMOXICILLIN, undefined, { form: 'CAPSULE', strength: '500 mg' }); // prettier-ignore

    expect(chosen).toEqual({
      chosen: { form: 'CAPSULE', concentration: '500 mg', route: 'O - Oral' },
      strength: '500 mg',
      strengthDeduced: false,
      gap: null,
    });
  });

  it('AS-269 «paracetamol de 500»: the 500 mg tablet, the figure read as its strength and marked', () => {
    const chosen = choosePresentation(PARACETAMOL, undefined, { form: null, strength: '500' }); // prettier-ignore

    expect(chosen.chosen).toEqual({ form: 'TABLET', concentration: '500 mg', route: 'O - Oral' }); // prettier-ignore
    expect(chosen.strength).toBe('500 mg');
    expect(chosen.strengthDeduced).toBe(true);
  });

  it('AS-270 a choice of the model that contradicts what was written gives way to the only one that agrees', () => {
    const chosen = choosePresentation(AMOXICILLIN, AMOXICILLIN[1], { form: 'CAPSULE', strength: '500 miligramos' }); // prettier-ignore

    expect(chosen.chosen?.concentration).toBe('500 mg');
    expect(chosen.gap).toBeNull();
  });

  it('AS-270 with several that agree, or none, the presentation stays empty and says why', () => {
    expect(choosePresentation(PARACETAMOL, undefined, { form: null, strength: null })).toMatchObject({ chosen: null, gap: 'several' }); // prettier-ignore
    expect(choosePresentation(AMOXICILLIN, undefined, { form: 'CAPSULE', strength: '875 mg' })).toMatchObject({ chosen: null, gap: 'none' }); // prettier-ignore
    expect(choosePresentation(PARACETAMOL, undefined, { form: 'SUPPOSITORY', strength: null })).toMatchObject({ chosen: null, gap: 'several' }); // prettier-ignore
  });

  it('AS-270 the model’s own choice stands when it agrees with what was written', () => {
    const chosen = choosePresentation(AMOXICILLIN, AMOXICILLIN[0], { form: null, strength: '500 mg' }); // prettier-ignore

    expect(chosen).toMatchObject({ chosen: { form: 'TABLET', concentration: '500 mg' }, gap: null }); // prettier-ignore
  });
});

describe('the libreto’s receta, every field (AS-269 to AS-272)', () => {
  it('AS-272 «amoxicilina de 500 miligramos, una cápsula cada 8 horas por 7 días»: capsule said, oral and 21 deduced', () => {
    const line = backed({ strength: '500 mg', form: 'CAPSULE', doseAmount: 1, doseUnit: null, route: null }); // prettier-ignore
    const { fields, unsaid } = proposedFields(line, { form: 'CAPSULE', concentration: '500 mg', route: 'O - Oral' }); // prettier-ignore

    expect(fields).toMatchObject({
      form: 'CAPSULE',
      concentration: '500 mg',
      route: 'ORAL',
      doseAmount: 1,
      doseUnit: 'CAPSULE',
      frequency: 'EVERY_8_HOURS',
      durationDays: 7,
      quantity: 21,
    });
    expect(unsaid).toEqual(['route', 'quantity']);
  });

  it('AS-272 «paracetamol de 500 cada 8 horas si tiene fiebre»: the tablet, oral and one tablet, all marked; no quantity without a duration', () => {
    const line = backed({ drug: 'paracetamol', strength: '500 mg', form: null, doseAmount: null, doseUnit: null, durationDays: null }); // prettier-ignore
    const { fields, unsaid } = proposedFields(line, { form: 'TABLET', concentration: '500 mg', route: 'O - Oral' }, '', { strengthDeduced: true }); // prettier-ignore

    expect(fields).toMatchObject({
      form: 'TABLET',
      concentration: '500 mg',
      route: 'ORAL',
      doseAmount: 1,
      doseUnit: 'TABLET',
      quantity: null,
    });
    expect(unsaid).toEqual(['presentation', 'route', 'dose']);
  });

  it('AS-272 a dose said in units with no unit written takes the unit of the form, marked when the form was deduced', () => {
    const line = backed({ form: null, doseAmount: 2, doseUnit: null, strength: '500 mg', quote: 'Amoxicilina 500 mg, dos tabletas cada 8 horas por 7 días' }); // prettier-ignore
    const { fields, unsaid } = proposedFields(line, { form: 'TABLET', concentration: '500 mg', route: 'O - Oral' }); // prettier-ignore

    expect(fields).toMatchObject({ doseAmount: 2, doseUnit: 'TABLET' });
    expect(unsaid).toContain('dose');
  });
});

describe('a dose read in milligrams of a tablet of that strength (AS-272)', () => {
  it('AS-272 «500 miligramos cada 8 horas» of the 500 mg tablet is 1 tablet, marked; 250 mg of it is not guessed', () => {
    const chosen = { form: 'TABLET' as const, concentration: '500 mg', route: 'O - Oral' }; // prettier-ignore
    const read = (doseAmount: number) =>
      proposedFields(backed({ form: null, strength: '500 mg', doseAmount, doseUnit: 'MILLIGRAM' }), chosen); // prettier-ignore

    expect(read(500).fields).toMatchObject({ doseAmount: 1, doseUnit: 'TABLET', quantity: 21 }); // prettier-ignore
    expect(read(500).unsaid).toContain('dose');
    expect(read(250).fields).toMatchObject({ doseAmount: 250, doseUnit: 'MILLIGRAM' }); // prettier-ignore
  });
});

describe('a count is said with its unit (AS-272, code review)', () => {
  const tablet = { form: 'TABLET' as const, concentration: '500 mg', route: 'O - Oral' }; // prettier-ignore

  it('AS-272 «paracetamol de 500» read as a dose of 500 with no unit is no dose of 500 tablets: one tablet, deduced', () => {
    const line = backed({ drug: 'paracetamol', strength: '500 mg', form: null, doseAmount: 500, doseUnit: null, durationDays: 3, quote: 'paracetamol de 500 cada 8 horas por 3 días' }); // prettier-ignore

    const { fields, unsaid } = proposedFields(line, tablet);

    expect(fields).toMatchObject({ doseAmount: 1, doseUnit: 'TABLET', quantity: 9 }); // prettier-ignore
    expect(unsaid).toContain('dose');
  });

  it('AS-272 «dos tabletas» is a count; «1 tableta» after the medicine is no strength', () => {
    const line = backed({ form: 'TABLET', doseAmount: 2, doseUnit: null, quote: 'Amoxicilina 500 mg, dos tabletas cada 8 horas por 7 días' }); // prettier-ignore
    expect(proposedFields(line, tablet).fields).toMatchObject({ doseAmount: 2, doseUnit: 'TABLET' }); // prettier-ignore
    expect(strengthIn('Paracetamol 1 tableta cada 8 horas', 'paracetamol')).toBeNull(); // prettier-ignore
    expect(strengthIn('amoxicilina de doscientos cincuenta', 'amoxicilina')).toBeNull(); // prettier-ignore
  });

  it('AS-270 a bare figure no presentation has leaves the model’s choice standing', () => {
    expect(choosePresentation(PARACETAMOL, PARACETAMOL[3], { form: null, strength: '1' }).chosen).toMatchObject({ concentration: '500 mg' }); // prettier-ignore
  });
});

/** The CNMB's own presentations of the libretos (cnmb-2026.xlsx). */
const IRON_FOLIC = [{ form: 'TABLET', forms: ['TABLET', 'COATED_TABLET', 'CHEWABLE_TABLET', 'CAPSULE'], concentration: '60 mg + 400 mcg', route: 'O - Oral' }]; // prettier-ignore
const SALBUTAMOL = [
  { form: 'NEBULISER_SOLUTION', forms: ['NEBULISER_SOLUTION', 'INHALER'], concentration: '5 mg/mL', route: 'I/N - Inhalatoria/Nebulización' }, // prettier-ignore
  { form: 'INHALER', forms: ['INHALER', 'NEBULISER_SOLUTION'], concentration: '0,1 mg/dosis', route: 'I -  Inhalatoria' }, // prettier-ignore
];

describe('what was said, matched to the cuadro (AS-393 to AS-395)', () => {
  it('AS-393 L07: «60 miligramos con 400 microgramos» is the «60 mg + 400 mcg» tablet, with its route', () => {
    const choice = choosePresentation(IRON_FOLIC, undefined, { form: 'TABLET', strength: '60 miligramos con 400 microgramos' }); // prettier-ignore
    expect(choice.chosen).toMatchObject({ form: 'TABLET', concentration: '60 mg + 400 mcg', route: 'O - Oral' }); // prettier-ignore
    expect(writtenStrength('500 mg y 125 mg')).toBe('500 mg + 125 mg');
    // A combination of other figures is none of the cuadro's.
    expect(choosePresentation(IRON_FOLIC, undefined, { form: 'TABLET', strength: '60 miligramos con 200 microgramos' }).chosen).toBeNull(); // prettier-ignore
  });

  it('AS-394 L14: «100 microgramos» of salbutamol is the inhaler of «0,1 mg/dosis»; 200 mcg is not', () => {
    const choice = choosePresentation(SALBUTAMOL, undefined, { form: 'INHALER', strength: '100 microgramos' }); // prettier-ignore
    expect(choice.chosen).toMatchObject({ form: 'INHALER', concentration: '0,1 mg/dosis' }); // prettier-ignore
    expect(choice.strengthDeduced).toBe(false);
    expect(choosePresentation(SALBUTAMOL, undefined, { form: 'INHALER', strength: '200 microgramos' }).chosen).toBeNull(); // prettier-ignore
    // Control: the cuadro's own spelling still matches.
    expect(choosePresentation(SALBUTAMOL, undefined, { form: 'INHALER', strength: '0,1 mg/dosis' }).chosen).toMatchObject({ concentration: '0,1 mg/dosis' }); // prettier-ignore
  });

  it('AS-395 L08: a «suspensión» of amoxicillin is its powder for oral suspension; a syrup is never a tablet', () => {
    const choice = choosePresentation(AMOXICILLIN, undefined, { form: 'ORAL_SUSPENSION', strength: '250 mg/5 ml' }); // prettier-ignore
    expect(choice.chosen).toMatchObject({ form: 'POWDER_FOR_ORAL_SUSPENSION', concentration: '250 mg/5 mL', route: 'O - Oral' }); // prettier-ignore
    expect(choosePresentation(AMOXICILLIN, undefined, { form: 'SYRUP', strength: '500 mg' }).chosen).toBeNull(); // prettier-ignore
    // Where the cuadro has the suspension itself, it stays the suspension.
    expect(choosePresentation(PARACETAMOL, undefined, { form: 'ORAL_SUSPENSION', strength: '150 mg/5 mL' }).chosen).toMatchObject({ form: 'ORAL_SUSPENSION' }); // prettier-ignore
  });

  it('AS-396 L08: «250 miligramos en 5 mililitros» is «250 mg/5 mL»; «160 en 5» is the one syrup of 160 mg/5 mL, deduced', () => {
    expect(writtenStrength('250 miligramos en 5 mililitros')).toBe(
      '250 mg/5 mL',
    );
    expect(choosePresentation(AMOXICILLIN, undefined, { form: 'ORAL_SUSPENSION', strength: '250 miligramos en 5 mililitros' }).chosen).toMatchObject({ form: 'POWDER_FOR_ORAL_SUSPENSION', concentration: '250 mg/5 mL' }); // prettier-ignore
    const syrups = [...PARACETAMOL, { form: 'ORAL_SUSPENSION', forms: ['ORAL_SUSPENSION', 'SYRUP'], concentration: '160 mg/5 mL', route: 'O - Oral' }]; // prettier-ignore
    const deduced = choosePresentation(syrups, undefined, { form: 'SYRUP', strength: '160 en 5' }); // prettier-ignore
    expect(deduced).toMatchObject({ strength: '160 mg/5 mL', strengthDeduced: true }); // prettier-ignore
    expect(deduced.chosen).toMatchObject({ form: 'SYRUP', concentration: '160 mg/5 mL', route: 'O - Oral' }); // prettier-ignore
    // None of the cuadro's: nothing is guessed.
    expect(choosePresentation(syrups, undefined, { form: 'SYRUP', strength: '200 en 5' }).chosen).toBeNull(); // prettier-ignore
    // Revisión clínica G-E: two figures said that no presentation has leave none chosen — never another concentration.
    const one = [{ form: 'ORAL_SUSPENSION', forms: ['ORAL_SUSPENSION', 'SYRUP'], concentration: '120 mg/5 mL', route: 'O - Oral' }]; // prettier-ignore
    expect(choosePresentation(one, undefined, { form: 'SYRUP', strength: '160 en 5' })).toMatchObject({ chosen: null, strength: null, gap: 'none' }); // prettier-ignore
    // A fraction is no strength per volume; nor a «mcg» the unit was not said of.
    expect(choosePresentation(syrups, undefined, { form: 'SYRUP', strength: '160/5' }).strengthDeduced).toBe(false); // prettier-ignore
    expect(choosePresentation([{ form: 'ORAL_SUSPENSION', forms: ['ORAL_SUSPENSION', 'SYRUP'], concentration: '160 mcg/5 mL', route: 'O - Oral' }], undefined, { form: 'SYRUP', strength: '160 en 5' }).strength).toBeNull(); // prettier-ignore
  });
});

describe('the warning signs and the advice the note writes (AS-466)', () => {
  // A synthetic control visit: the plan as the draft writes it.
  const drug =
    'Levotiroxina 50 microgramos tabletas, una tableta al día por vía oral en ayunas, sola con agua antes del desayuno, de uso continuo.';
  const warning =
    'Acudir antes de la cita si presenta corazón acelerado, nerviosismo, temblor, pérdida de peso inexplicable o reaparición de cansancio fuerte.';
  const diet = 'Mantener una dieta balanceada.';
  const plan = `${drug} Control en 3 meses. ${warning} ${diet}`;
  const sections = [{ key: 'planTratamiento', text: plan }];
  const advice = (read: { warningSigns: string[]; recommendations: string[] }) =>
    backedAdvice({ read, cleared: plan, sections, restore: (t) => t, lineSentences: [drug] }); // prettier-ignore

  it('AS-466 proposes the warning signs and the advice as the whole sentences of the note they come from', () => {
    const proposed = advice({
      warningSigns: [warning],
      recommendations: [diet],
    });
    expect(proposed).toEqual([
      { field: 'warningSigns', text: warning, quotes: [{ quote: warning, section: 'planTratamiento' }] }, // prettier-ignore
      { field: 'recommendations', text: diet, quotes: [{ quote: diet, section: 'planTratamiento' }] }, // prettier-ignore
    ]);
  });

  it('AS-466 a warning sign the model cut short is proposed whole: never «…corazón acelerado» alone (revisión clínica)', () => {
    const [proposed] = advice({ warningSigns: ['Acudir antes de la cita si presenta corazón acelerado'], recommendations: [] }); // prettier-ignore
    expect(proposed!.text).toBe(warning);
    expect(proposed!.quotes).toEqual([{ quote: warning, section: 'planTratamiento' }]); // prettier-ignore
  });

  it('AS-466 how to take the medicine, already in its line, is not advice (revisión clínica, duda 1)', () => {
    expect(advice({ warningSigns: [], recommendations: ['sola con agua antes del desayuno'] })).toEqual([]); // prettier-ignore
    // Control: the same phrase with no line that says it is advice.
    const alone = backedAdvice({ read: { warningSigns: [], recommendations: ['Mantener una dieta balanceada'] }, cleared: plan, sections, restore: (t) => t, lineSentences: [] }); // prettier-ignore
    expect(alone.map((each) => each.text)).toEqual([diet]);
  });

  it('AS-466 a phrase the note does not write, or nothing at all, proposes nothing: the field stays empty', () => {
    expect(advice({ warningSigns: ['Acudir a emergencias si tiene dolor de pecho.'], recommendations: ['Caminar 30 minutos al día.'] })).toEqual([]); // prettier-ignore
    expect(advice({ warningSigns: [], recommendations: [] })).toEqual([]);
    const mixed = advice({ warningSigns: [], recommendations: ['Caminar 30 minutos al día.', diet] }); // prettier-ignore
    expect(mixed.map((each) => each.text)).toEqual([diet]);
  });

  it('AS-466 the same sentence is not proposed twice, nor as advice when it is already a warning sign', () => {
    const cut = 'Acudir antes de la cita si presenta corazón acelerado';
    const proposed = advice({ warningSigns: [cut, warning], recommendations: [cut] }); // prettier-ignore
    expect(proposed).toHaveLength(1);
    expect(proposed[0]!.field).toBe('warningSigns');
    expect(proposed[0]!.quotes).toHaveLength(1);
  });
});

describe('the warning signs and the advice, second review (AS-466)', () => {
  const read = (sections: { key: string; text: string }[], warningSigns: string[], recommendations: string[], lineSentences: string[] = []) => // prettier-ignore
    backedAdvice({ read: { warningSigns, recommendations }, cleared: sections.map((each) => each.text).join('\n'), sections, restore: (t) => t, lineSentences }); // prettier-ignore

  it('AS-466 the sentence is the plan’s, never the history’s that says the same words first', () => {
    const plan =
      'Acudir a emergencias si presenta fiebre de 39 grados que no cede con paracetamol.';
    const [proposed] = read(
      [
        {
          key: 'enfermedadActual',
          text: 'Presenta fiebre de 39 grados desde ayer, con tos seca.',
        },
        { key: 'planTratamiento', text: plan },
      ],
      ['fiebre de 39 grados'],
      [],
    );
    expect(proposed).toEqual({ field: 'warningSigns', text: plan, quotes: [{ quote: plan, section: 'planTratamiento' }] }); // prettier-ignore
  });

  it('AS-466 advice said in the sentence of a medicine is not lost: its own stretch is proposed; how to take it is not', () => {
    const drug =
      'Paracetamol 500 mg, una tableta cada 8 horas por 3 días, en ayunas, reposo relativo y abundantes líquidos.';
    const sections = [{ key: 'planTratamiento', text: drug }];
    const [proposed] = read(
      sections,
      [],
      ['reposo relativo y abundantes líquidos'],
      [drug],
    );
    expect(proposed).toMatchObject({ field: 'recommendations', text: 'Reposo relativo y abundantes líquidos.' }); // prettier-ignore
    expect(read(sections, [], ['en ayunas'], [drug])).toEqual([]);
  });

  it('AS-466 warning signs copied as a block of sentences propose each sentence of the plan', () => {
    const first = 'Acudir si la fiebre dura más de tres días.';
    const second = 'Acudir si aparece dificultad para respirar.';
    const [proposed] = read([{ key: 'planTratamiento', text: `Reposo. ${first} ${second}` }], [`${first} ${second}`], []); // prettier-ignore
    expect(proposed!.quotes.map((each) => each.quote)).toEqual([first, second]);
    expect(proposed!.text).toBe(`${first} ${second}`);
  });
});

describe('the advice said with a medicine, third review (AS-466)', () => {
  const advice = (sentence: string, phrase: string) =>
    backedAdvice({ read: { warningSigns: [], recommendations: [phrase] }, cleared: sentence, sections: [{ key: 'planTratamiento', text: sentence }], restore: (t) => t, lineSentences: [sentence] }); // prettier-ignore

  it('AS-466 the stretch is the advice’s own clause, never the medicine’s nor a dose', () => {
    expect(advice('Naproxeno 550 mg cada 12 horas por 5 días, no cargar peso.', 'no cargar peso')[0]?.text).toBe('No cargar peso.'); // prettier-ignore
    expect(advice('Loratadina 10 mg cada día para evitar la picazón, evitar el polvo y los ácaros', 'evitar el polvo y los ácaros')[0]?.text).toBe('Evitar el polvo y los ácaros.'); // prettier-ignore
    // Control: the advice that only lives in the medicine's clause is not proposed.
    expect(advice('Loratadina 10 mg cada día para evitar la picazón.', 'evitar la picazón')).toEqual([]); // prettier-ignore
  });
});

describe('the template’s own sections of indications (AS-466)', () => {
  it('AS-466 an extra section titled «Signos de alarma» or «Recomendaciones» is read; another extra section is not', () => {
    const warning = 'Acudir si la fiebre dura más de tres días.';
    const read = (label: string) =>
      backedAdvice({ read: { warningSigns: [warning], recommendations: [] }, cleared: warning, sections: [{ key: 'extra1', label, text: warning }], restore: (t) => t, lineSentences: [] }); // prettier-ignore
    expect(read('Signos de alarma')).toHaveLength(1);
    expect(read('Recomendaciones al alta')).toHaveLength(1);
    expect(read('Indicaciones')).toHaveLength(1);
    // Control: an extra section of history is not where the receta reads.
    expect(read('Antecedentes gineco-obstétricos')).toEqual([]);
  });
});

describe('a dose is not advice, in any section (AS-466, cuarta revisión)', () => {
  it('AS-466 «Tomar 20 gotas de paracetamol» is not proposed as advice; «reposo por 3 días» is', () => {
    const read = (text: string, label = 'Plan') =>
      backedAdvice({ read: { warningSigns: [], recommendations: [text] }, cleared: text, sections: [{ key: 'extra1', label, text }], restore: (t) => t, lineSentences: [] }); // prettier-ignore
    expect(read('Tomar 20 gotas de paracetamol.')).toEqual([]);
    expect(read('Dar una cucharada de jarabe en la noche.', 'Indicaciones')).toEqual([]); // prettier-ignore
    // Control: a duration of rest is advice.
    expect(read('Reposo por 3 días.')).toHaveLength(1);
  });
});

describe('a line quoted with more than its sentence (AS-476)', () => {
  // The plan of the test consultation of 22-10-2026, invented patient.
  const PLAN = [
    {
      key: 'planTratamiento',
      text: 'Impresión diagnóstica: hipotiroidismo estable. Levotiroxina 50 mcg tabletas, una tableta al día por vía oral en ayunas, tomada sola con agua antes del desayuno. Tratamiento continuo sin suspender. Se solicita examen de sangre TSH de control previo a la cita.',
    },
  ];
  const levothyroxine = (quote: string, overrides: Partial<ReadLine> = {}) =>
    read({ drug: 'Levotiroxina', strength: '50 mcg', form: 'TABLET', doseAmount: 1, doseUnit: 'TABLET', route: 'ORAL', frequency: 'ONCE_DAILY', durationDays: null, instructions: null, quote, ...overrides }); // prettier-ignore

  it('AS-476 a quote of two sentences is believed by the sentence that names the medicine, every field backed by it', () => {
    const { kept, dropped } = backedLines({
      read: [levothyroxine('Levotiroxina 50 mcg tabletas, una tableta al día por vía oral en ayunas, tomada sola con agua antes del desayuno. Tratamiento continuo sin suspender.')], // prettier-ignore
      cleared: PLAN[0]!.text,
      sections: PLAN,
      restore: (text) => text,
    });

    expect(dropped).toBe(0);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({
      drug: 'Levotiroxina',
      strength: '50 mcg',
      doseAmount: 1,
      frequency: 'ONCE_DAILY',
      quote: 'Levotiroxina 50 mcg tabletas, una tableta al día por vía oral en ayunas, tomada sola con agua antes del desayuno.', // prettier-ignore
      section: 'planTratamiento',
    });
  });

  it('AS-476 «sin suspender» and «no la suspenda» say to keep taking it, not that it is stopped; «suspender» alone still denies', () => {
    const plan = (text: string) => [{ key: 'planTratamiento', text }];
    const kept = (text: string, quote: string) =>
      backedLines({ read: [levothyroxine(quote)], cleared: text, sections: plan(text), restore: (t) => t }).kept; // prettier-ignore

    expect(kept('Continuar sin suspender levotiroxina 50 mcg, una tableta al día.', 'levotiroxina 50 mcg, una tableta al día')).toHaveLength(1); // prettier-ignore
    expect(kept('No la suspenda: levotiroxina 50 mcg, una tableta al día.', 'levotiroxina 50 mcg, una tableta al día')).toHaveLength(1); // prettier-ignore
    // Controls: stopped, or not given, is still no line.
    expect(kept('Suspender levotiroxina 50 mcg, una tableta al día.', 'levotiroxina 50 mcg, una tableta al día')).toEqual([]); // prettier-ignore
    expect(kept('No dar levotiroxina 50 mcg, una tableta al día.', 'levotiroxina 50 mcg, una tableta al día')).toEqual([]); // prettier-ignore
  });

  it('AS-476 a quote whose sentences none names the medicine, or that are not in the note, backs nothing', () => {
    const { kept } = backedLines({
      read: [
        levothyroxine('Tratamiento continuo sin suspender. Se solicita examen de sangre TSH de control previo a la cita.'), // prettier-ignore
        levothyroxine('Levotiroxina 25 mcg al día. Tratamiento continuo sin suspender.'), // prettier-ignore
      ],
      cleared: `${PLAN[0]!.text} Levotiroxina 25 mcg al día. Tratamiento continuo sin suspender.`,
      sections: PLAN,
      restore: (text) => text,
    });

    expect(kept).toEqual([]);
  });
});

describe('what is not advice: orders, certificates and the next visit (AS-484)', () => {
  // From the validation with the guiones of the kit (23-10-2026).
  const sentences = {
    exams: 'Solicita examen de sangre de TCH de control.',
    beforeVisit: 'Realizar el examen de TCH unos días antes de la cita.',
    control: 'Control en 3 meses con el resultado de TCH.',
    controlIf: 'Control médico si persiste la fiebre en 48 horas.',
    controlIn: 'Control en dos semanas si no presenta mejoría.',
    certificate: 'Certificado de reposo médico por 2 días.',
    diet: 'Dieta sin azúcar ni harinas.',
    selfCheck: 'Continuar el control de la presión arterial en casa y registrar los valores.', // prettier-ignore
    warning: 'Acudir antes si presenta corazón acelerado o temblor.',
  };
  const plan = Object.values(sentences).join(' ');
  const sections = [{ key: 'planTratamiento', text: plan }];
  const advice = (read: { warningSigns: string[]; recommendations: string[] }) =>
    backedAdvice({ read, cleared: plan, sections, restore: (t) => t, lineSentences: [] }); // prettier-ignore

  it('AS-484 an exam asked for, a certificate or the next visit is never a recommendation; a measure the patient takes is', () => {
    const [recommended] = advice({ warningSigns: [], recommendations: Object.values(sentences) }); // prettier-ignore
    expect(recommended!.quotes.map((each) => each.quote)).toEqual([sentences.diet, sentences.selfCheck, sentences.warning]); // prettier-ignore
  });

  it('AS-484 warning signs are never filtered, whatever they name (rondas 3 y 4)', () => {
    const [warnings] = advice({ warningSigns: [sentences.exams, sentences.control, sentences.certificate, sentences.controlIf, sentences.controlIn, sentences.warning], recommendations: [] }); // prettier-ignore
    // Rondas 3 y 4: warning signs are not filtered —every rule lost a real one.
    expect(warnings!.quotes).toHaveLength(6);
  });
});

describe('what is not advice, without losing a warning sign (AS-484, revisión clínica G1)', () => {
  const sentences = {
    attention:
      'Solicitar atención médica inmediata si presenta dificultad para respirar.',
    mixed:
      'Se solicita TSH y acudir a emergencia si presenta palpitaciones o dolor de pecho.',
    dontWait:
      'Ante sangrado abundante o desmayo acudir a emergencia, no esperar a la próxima cita.',
    inCase:
      'Acudir a control en caso de fiebre mayor a 39 grados o rigidez de nuca.',
    atHome: 'Llevar un control en casa de la presión arterial cada mañana.',
    nextVisit: 'Control en un mes con los resultados.',
  };
  const plan = Object.values(sentences).join(' ');
  const sections = [{ key: 'planTratamiento', text: plan }];
  const advice = (read: { warningSigns: string[]; recommendations: string[] }) =>
    backedAdvice({ read, cleared: plan, sections, restore: (t) => t, lineSentences: [] }); // prettier-ignore

  it('AS-484 a warning sign with its condition is kept, whatever else the sentence says', () => {
    const [warnings] = advice({ warningSigns: [sentences.attention, sentences.mixed, sentences.dontWait, sentences.inCase, sentences.nextVisit], recommendations: [] }); // prettier-ignore
    expect(warnings!.quotes).toHaveLength(5);
  });

  it('AS-484 the patient’s own control at home stays a recommendation; the next visit does not', () => {
    const [recommended] = advice({ warningSigns: [], recommendations: [sentences.atHome, sentences.nextVisit] }); // prettier-ignore
    expect(recommended!.quotes.map((each) => each.quote)).toEqual([sentences.atHome]); // prettier-ignore
  });
});

describe('a medicine the same copy takes back (AS-476, revisión clínica G2)', () => {
  const ibuprofen = (quote: string) =>
    read({ drug: 'Ibuprofeno', strength: '400 mg', form: 'TABLET', doseAmount: 1, doseUnit: 'TABLET', frequency: null, durationDays: null, quote }); // prettier-ignore
  const kept = (text: string, quote: string) =>
    backedLines({ read: [ibuprofen(quote)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept; // prettier-ignore

  it('AS-476 a sentence of the copy that withdraws the medicine drops it, and so does a denial inside its own sentence', () => {
    for (const text of [
      'Ibuprofeno 400 mg, una tableta. Mejor no, suspender el ibuprofeno por la gastritis.',
      'Ibuprofeno 400 mg, una tableta. No, el ibuprofeno no se lo doy por la gastritis.',
      'Se suspende ibuprofeno 400 mg, una tableta, por la gastritis.',
      'No dar ibuprofeno 400 mg, una tableta.',
    ]) {
      expect(kept(text, text), text).toEqual([]);
    }
    // Control: the same line, prescribed.
    expect(kept('Ibuprofeno 400 mg, una tableta. Tomar con comida.', 'Ibuprofeno 400 mg, una tableta. Tomar con comida.')).toHaveLength(1); // prettier-ignore
    // Ronda 3: any negative word in another sentence of the copy drops it, as
    // main did with every copy of two sentences —also a dose limit.
    expect(kept('Ibuprofeno 400 mg, una tableta cada 8 horas si hay dolor. No administrar ibuprofeno más seguido que cada 8 horas.', 'Ibuprofeno 400 mg, una tableta cada 8 horas si hay dolor. No administrar ibuprofeno más seguido que cada 8 horas.')).toEqual([]); // prettier-ignore
    // M2: «no suspenda ni tome» still denies what follows.
    expect(kept('No suspenda ni tome ibuprofeno 400 mg, una tableta.', 'ibuprofeno 400 mg, una tableta')).toEqual([]); // prettier-ignore
  });
});

describe('ronda 2 de la revisión clínica (AS-476, AS-484)', () => {
  const line = (drug: string, quote: string, overrides: Partial<ReadLine> = {}) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote, ...overrides }); // prettier-ignore
  const kept = (text: string, drug: string, quote = text) =>
    backedLines({ read: [line(drug, quote)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept; // prettier-ignore

  it('AS-476 a withdrawal in the copy drops the line, with a figure, «sí», «ante» or only a pronoun; a dose limit and a real condition do not', () => {
    for (const text of [
      'Ibuprofeno 400 mg cada 8 horas. Suspender el ibuprofeno de 400 mg.',
      'Ibuprofeno 400 mg cada 8 horas. Suspender el ibuprofeno desde hoy, tiene gastritis hace 2 semanas.',
      'Ibuprofeno 400 mg cada 8 horas. Mejor no, suspender el ibuprofeno, sí, por la gastritis.',
      'Ibuprofeno 400 mg cada 8 horas. No dar ibuprofeno ante la gastritis.',
      'Ibuprofeno 400 mg cada 8 horas. Mejor no, lo suspendemos por la gastritis.',
    ]) {
      expect(kept(text, 'Ibuprofeno'), text).toEqual([]);
    }
    expect(kept('Ibuprofeno 400 mg cada 8 horas. Tomar con comida.', 'Ibuprofeno')).toHaveLength(1); // prettier-ignore
  });

  it('AS-476 «no olvide», «no deje», «sin falta», «nunca suspender» keep the medicine; a denial of another clause drops it (ronda final)', () => {
    for (const [text, drug] of [
      [
        'No olvide tomar amoxicilina 500 mg cada 8 horas por 7 días.',
        'Amoxicilina',
      ],
      ['No deje la metformina 850 mg cada 12 horas.', 'Metformina'],
      ['Sin falta metformina 850 mg cada 12 horas.', 'Metformina'],
    ] as const) {
      expect(kept(text, drug), text).toHaveLength(1);
    }
    // Ronda final (G2): any word of denial in the sentence drops it, though it
    // is of another clause —conservative: the physician writes these.
    for (const [text, drug] of [
      ['Si no mejora, paracetamol 500 mg cada 8 horas.', 'Paracetamol'],
      ['Suspender ibuprofeno, paracetamol 500 mg cada 8 horas.', 'Paracetamol'],
      [
        'Por alergia a penicilina, azitromicina 500 mg al día por 3 días.',
        'Azitromicina',
      ],
    ] as const) {
      expect(kept(text, drug), text).toEqual([]);
    }
    for (const second of [
      'Nunca suspender la levotiroxina.',
      'No se debe suspender la levotiroxina.',
      'No olvidar la levotiroxina.',
    ]) {
      const text = `Levotiroxina 50 mcg, una tableta al día. ${second}`;
      expect(kept(text, 'Levotiroxina'), text).toHaveLength(1);
    }
  });

  it('AS-484 a warning that says to come or go to the emergency is kept, whatever visit or exam it names', () => {
    const sentences = [
      'Acudir de inmediato por dificultad para respirar, no espere hasta la próxima cita.',
      'Acudir a emergencia por sangrado abundante, sin esperar el control en 3 días.',
      'Acudir a emergencia con fiebre mayor a 39 grados o rigidez de nuca, no esperar al control en 3 días.',
      'Acudir al laboratorio de emergencia del hospital con dolor de pecho.',
    ];
    const plan = sentences.join(' ');
    const [warnings] = backedAdvice({ read: { warningSigns: sentences, recommendations: [] }, cleared: plan, sections: [{ key: 'planTratamiento', text: plan }], restore: (t) => t, lineSentences: [] }); // prettier-ignore
    expect(warnings!.quotes.map((each) => each.quote)).toEqual(sentences);
  });
});

describe('ronda 3 de la revisión clínica (AS-476, AS-484)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const kept = (text: string, drug = 'Ibuprofeno') =>
    backedLines({ read: [line(drug, text)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept; // prettier-ignore

  it('AS-476 withdrawn in its own sentence, before or right after its name, is not proposed', () => {
    for (const text of [
      'Suspender: ibuprofeno 400 mg cada 8 horas.',
      'Vamos a suspender, eh, el ibuprofeno 400 mg cada 8 horas.',
      'No, ibuprofeno no.',
      'Por la gastritis no, ibuprofeno 400 mg no.',
    ]) {
      expect(kept(text), text).toEqual([]);
    }
  });

  it('AS-476 any withdrawal word in another sentence of the copy drops it', () => {
    for (const second of [
      'Mejor dejamos el ibuprofeno.',
      'Suspendemos el ibuprofeno porque si sigue así le daña el riñón.',
      'Suspender el ibuprofeno, no más de 3 días con dolor.',
      'Ese no, por la gastritis.',
    ]) {
      const text = `Ibuprofeno 400 mg cada 8 horas. ${second}`;
      expect(kept(text), text).toEqual([]);
    }
  });

  it('AS-484 a warning that names the next visit is kept, and so is the visit itself (rondas 3 y 4)', () => {
    const warning = 'Con fiebre o rigidez de nuca, no espere al control en 3 días, venga al hospital.'; // prettier-ignore
    const visit = 'Control en 3 meses con el resultado.';
    const plan = `${warning} ${visit}`;
    const [warnings] = backedAdvice({ read: { warningSigns: [warning, visit], recommendations: [] }, cleared: plan, sections: [{ key: 'planTratamiento', text: plan }], restore: (t) => t, lineSentences: [] }); // prettier-ignore
    expect(warnings!.quotes.map((each) => each.quote)).toEqual([
      warning,
      visit,
    ]);
  });
});

describe('ronda final de la revisión clínica (AS-476)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const kept = (text: string, drug: string) =>
    backedLines({ read: [line(drug, text)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept; // prettier-ignore

  it('AS-476 G1 another sentence of the copy is believed only when it is WHOLE one of the closed list, with no other medicine, figure or condition', () => {
    for (const [text, drug] of [
      ['Ibuprofeno 400 mg cada 8 horas. Tomar solo paracetamol.', 'Ibuprofeno'],
      [
        'Ibuprofeno 400 mg cada 8 horas. Tomar con paracetamol en vez.',
        'Ibuprofeno',
      ],
      ['Metformina 500 mg cada 8 horas. Tomar cada 12 horas.', 'Metformina'],
      [
        'Paracetamol 500 mg cada 8 horas. Tomar en caso de fiebre.',
        'Paracetamol',
      ],
    ] as const) {
      expect(kept(text, drug), text).toEqual([]);
    }
    for (const [text, drug] of [
      [
        'Levotiroxina 50 mcg tabletas, una tableta al día. Tratamiento continuo sin suspender.',
        'Levotiroxina',
      ],
      ['Ibuprofeno 400 mg cada 8 horas. Tomar con comida.', 'Ibuprofeno'],
      [
        'Levotiroxina 50 mcg, una tableta al día. No olvidar la levotiroxina.',
        'Levotiroxina',
      ],
    ] as const) {
      expect(kept(text, drug), text).toHaveLength(1);
    }
  });

  it('AS-476 G2 a line whose own sentence says anything of withdrawal or denial is not proposed', () => {
    for (const text of [
      'Ibuprofeno: se suspende.',
      'Ibuprofeno 400 mg cada 8 horas, pero lo suspendemos.',
      'Ibuprofeno 400 mg cada 8 horas, contraindicado.',
      'Ibuprofeno 400 mg cada 8 horas, por la gastritis no.',
    ]) {
      expect(kept(text, 'Ibuprofeno'), text).toEqual([]);
    }
    // Control: «sin falta», «no la suspenda» keep it.
    expect(kept('Metformina 850 mg cada 12 horas sin falta.', 'Metformina')).toHaveLength(1); // prettier-ignore
  });
});

describe('lo que no es seguro se propone en ámbar, lo retirado se ve (AS-486 a AS-489, D-293)', () => {
  const line = (drug: string, quote: string, overrides: Partial<ReadLine> = {}) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote, ...overrides }); // prettier-ignore
  const reading = (text: string, lines: ReadLine[]) =>
    backedLines({ read: lines, cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore

  it('AS-486 a word one letter from a medicine of the cuadro is near it; a medicine said right, or two letters away, is not', () => {
    expect(oneLetterApart('legotiroxina', 'levotiroxina')).toBe(true);
    expect(oneLetterApart('Amoxicilna', 'amoxicilina')).toBe(true);
    expect(oneLetterApart('paracetamol', 'paracetamol')).toBe(false);
    expect(oneLetterApart('legotiroxna', 'levotiroxina')).toBe(false);
    const cuadro = [{ display: 'Levotiroxina sódica' }, { display: 'Liotironina' }, { display: 'Metimazol' }]; // prettier-ignore
    expect(nearNames('legotiroxina', cuadro)).toEqual([{ display: 'Levotiroxina sódica' }]); // prettier-ignore
    // «metamizol» is two letters from «metimazol» (revisión clínica del 12-10-2026).
    expect(nearNames('metamizol', cuadro)).toEqual([]);
    // A look-alike is never offered by nearness (revisión clínica C4).
    expect(nearNames('Metimasol', cuadro)).toEqual([]);
    expect(nearNames('ibuprofeno', cuadro)).toEqual([]);
  });

  it('AS-486 the model that «corrects» the word of the note is read by the word the note says, in ámbar, every field backed by the sentence and the units left as said', () => {
    const text = 'Impresión diagnóstica: hipotiroidismo estable. Legotiroxina de 50 gramos, una tableta al día, en ayunas, todos los días de forma continua, tomada sola con agua antes del desayuno.'; // prettier-ignore
    const quote = 'Legotiroxina de 50 gramos, una tableta al día, en ayunas, todos los días de forma continua, tomada sola con agua antes del desayuno.'; // prettier-ignore
    const fields = { strength: '50 gramos', doseAmount: 1, doseUnit: 'TABLET', frequency: 'ONCE_DAILY' } as const; // prettier-ignore
    // As the note says it: the line is the rule's; the cuadro decides (service).
    const asSaid = reading(text, [line('Legotiroxina', quote, fields)]);
    expect(asSaid.kept[0]).toMatchObject({ ...fields, drug: 'Legotiroxina', quote }); // prettier-ignore
    // The model's own name is not the note's: never believed as said.
    const renamed = reading(text, [line('Levotiroxina', quote, fields)]);
    expect(renamed.kept).toEqual([]);
    expect(renamed.withdrawn).toEqual([]);
    expect(renamed.dropped).toBe(0);
    expect(renamed.doubtful[0]).toMatchObject({ ...fields, drug: 'Legotiroxina', quote, reason: 'misheard', heard: 'Legotiroxina' }); // prettier-ignore
  });

  it('AS-487 a line the conservative rule refused is proposed in ámbar with its reason, by the sentence that names it', () => {
    const cases: [string, string, string, string | null][] = [
      ['Paracetamol 500 mg cada 8 horas si no cede la fiebre.', 'Paracetamol', 'negative-in-sentence', null],
      ['Si no mejora, paracetamol 500 mg cada 8 horas.', 'Paracetamol', 'negative-in-sentence', null],
      ['Paracetamol 500 mg cada 8 horas, no más de 4 tabletas al día.', 'Paracetamol', 'negative-in-sentence', null],
      ['Loratadina 10 mg en la noche, evitar conducir.', 'Loratadina', 'negative-in-sentence', null],
      ['Continuar con losartán 50 mg.', 'Losartán', 'keep-taking', null],
      ['Levotiroxina 50 mcg en ayunas. Control de TSH en 6 semanas.', 'Levotiroxina', 'copied-with-more', 'Control de TSH en 6 semanas.'],
    ]; // prettier-ignore
    for (const [text, drug, reason, after] of cases) {
      const result = reading(text, [line(drug, text)]);
      expect(result.kept, text).toEqual([]);
      expect(result.withdrawn, text).toEqual([]);
      expect(result.doubtful, text).toHaveLength(1);
      expect(result.doubtful[0], text).toMatchObject({ reason, after, section: 'planTratamiento' }); // prettier-ignore
    }
  });

  it('AS-487 what the note withdraws, denies or only mentions is not for prescribing: never a line to add, always seen with its sentence', () => {
    for (const text of [
      'Se suspende ibuprofeno 400 mg, una tableta, por la gastritis.',
      'No dar ibuprofeno 400 mg, una tableta.',
      'Suspender: ibuprofeno 400 mg cada 8 horas.',
      'No, ibuprofeno no.',
      'Ibuprofeno: se suspende.',
      'Ibuprofeno 400 mg cada 8 horas, pero lo suspendemos.',
      'Ibuprofeno 400 mg cada 8 horas, contraindicado.',
      'Ibuprofeno 400 mg cada 8 horas, por la gastritis no.',
      'Ibuprofeno 400 mg cada 8 horas, no por ahora.',
      'Evitar el ibuprofeno 400 mg por la gastritis.',
      'Paciente toma ibuprofeno 400 mg cada 8 horas.',
      'Ibuprofeno 400 mg cada 8 horas. Mejor no, lo suspendemos por la gastritis.',
      'Ibuprofeno 400 mg, una tableta. No, el ibuprofeno no se lo doy por la gastritis.',
      'Suspender ibuprofeno, paracetamol 500 mg cada 8 horas.',
    ]) {
      const result = reading(text, [line('Ibuprofeno', text)]);
      expect(result.kept, text).toEqual([]);
      expect(result.doubtful, text).toEqual([]);
      expect(result.withdrawn, text).toHaveLength(1);
      expect(result.withdrawn[0]!.heard.toLowerCase(), text).toBe('ibuprofeno');
    }
    // A medicine the model says the note only mentions, though no rule sees why.
    const mentioned = reading('Antecedentes de hipertensión con losartán 50 mg al día.', [line('Losartán', 'losartán 50 mg al día', { mentionedOnly: true })]); // prettier-ignore
    expect(mentioned.withdrawn).toHaveLength(1);
    expect(mentioned.kept).toEqual([]);
    // Control: the same medicine prescribed, kept.
    expect(reading('Ibuprofeno 400 mg cada 8 horas por 3 días.', [line('Ibuprofeno', 'Ibuprofeno 400 mg cada 8 horas por 3 días.')]).kept).toHaveLength(1); // prettier-ignore
  });

  it('AS-488 the next sentence that names the medicine with something negative makes it ámbar «Se dijo después»; one that withdraws it makes it not for prescribing', () => {
    const plan = (second: string) =>
      `Ibuprofeno 400 mg cada 8 horas por 3 días. ${second}`;
    const only = 'Ibuprofeno 400 mg cada 8 horas por 3 días.';
    for (const second of [
      'Mejor no, suspender el ibuprofeno por la gastritis.',
      'Ibuprofeno contraindicado por la gastritis.',
      'Mejor no, lo suspendemos.',
    ]) {
      const result = reading(plan(second), [line('Ibuprofeno', only)]);
      expect(result.kept, second).toEqual([]);
      expect(result.doubtful, second).toEqual([]);
      expect(result.withdrawn[0], second).toMatchObject({ quote: only, after: second }); // prettier-ignore
    }
    for (const second of [
      'Si hay dolor de estómago, cambiamos a paracetamol.',
      'Tome el ibuprofeno sin exceder los 3 días.',
      // Tercera ronda (G1): a withdrawal on a condition is ámbar.
      'No dar el ibuprofeno si hay dolor de estómago.',
    ]) {
      const result = reading(plan(second), [line('Ibuprofeno', only)]);
      expect(result.kept, second).toEqual([]);
      expect(result.doubtful[0], second).toMatchObject({ reason: 'said-after', quote: only, after: second }); // prettier-ignore
    }
    // Control: a next sentence of something else leaves it as it was.
    expect(reading(plan('Tomar abundantes líquidos.'), [line('Ibuprofeno', only)]).kept).toHaveLength(1); // prettier-ignore
  });
});

describe('lo que enseñó la validación con los guiones (AS-487, AS-488, 24-10-2026)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const reading = (text: string, lines: ReadLine[]) =>
    backedLines({ read: lines, cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore

  it('AS-487 a dose limit said of the medicine («no administrar … más seguido que cada 6 horas») is ámbar, never not for prescribing (L08 con ruido)', () => {
    const text = 'Paracetamol 160 mg en 5 ml jarabe, 8 ml vía oral cada 6 horas si tiene fiebre o dolor. No administrar paracetamol más seguido que cada 6 horas.'; // prettier-ignore
    const result = reading(text, [line('Paracetamol', text)]);
    expect(result.withdrawn).toEqual([]);
    expect(['said-after', 'copied-with-more']).toContain(result.doubtful[0]!.reason); // prettier-ignore
    // Control: «No administrar paracetamol.» is still not for prescribing.
    const stopped =
      'Paracetamol 500 mg cada 8 horas. No administrar paracetamol.';
    expect(reading(stopped, [line('Paracetamol', stopped)]).withdrawn).toHaveLength(1); // prettier-ignore
  });

  it('AS-488 the next sentence that speaks of another medicine of the reading is not said of this one (L12)', () => {
    const text = 'Paracetamol 500 mg cada 8 horas por 3 días. Loratadina 10 mg, una tableta al día por 5 días. Tomar el paracetamol con alimentos y evitar productos antigripales de venta libre.'; // prettier-ignore
    const result = reading(text, [line('Paracetamol', 'Paracetamol 500 mg cada 8 horas por 3 días.'), line('Loratadina', 'Loratadina 10 mg, una tableta al día por 5 días.')]); // prettier-ignore
    expect(result.kept.map((each) => each.drug)).toEqual(['Paracetamol', 'Loratadina']); // prettier-ignore
    // Advice to avoid something is no change of treatment (L08, L10).
    const advice = 'Paracetamol 160 mg en 5 ml jarabe, 8 ml cada 6 horas si tiene fiebre. Se indica ingesta abundante de líquidos y evitar el abrigo excesivo durante la fiebre.'; // prettier-ignore
    expect(reading(advice, [line('Paracetamol', 'Paracetamol 160 mg en 5 ml jarabe, 8 ml cada 6 horas si tiene fiebre.')]).kept).toHaveLength(1); // prettier-ignore
    // Control: a change said without naming another medicine still makes it ámbar.
    const alone = 'Loratadina 10 mg, una tableta al día por 5 días. Si no mejora, cambiamos de tratamiento.'; // prettier-ignore
    expect(reading(alone, [line('Loratadina', 'Loratadina 10 mg, una tableta al día por 5 días.')]).doubtful[0]).toMatchObject({ reason: 'said-after' }); // prettier-ignore
  });
});

describe('revisión clínica del 24-10-2026 (AS-487, AS-488)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const reading = (text: string, lines: ReadLine[]) =>
    backedLines({ read: lines, cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
  const where = (result: ReturnType<typeof reading>, heard: string) =>
    result.kept.some((each) => foldIt(each.drug) === heard) ? 'kept' : result.withdrawn.some((each) => foldIt(each.heard) === heard) ? 'withdrawn' : result.doubtful.some((each) => foldIt(each.heard) === heard) ? 'doubtful' : 'dropped'; // prettier-ignore
  const foldIt = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // prettier-ignore

  it('AS-488 C1 a withdrawal said with the replacement leaves the first in ámbar and never hides the replacement', () => {
    for (const [first, second, firstDrug, secondDrug] of [
      [
        'Ibuprofeno 400 mg cada 8 horas.',
        'Mejor no, paracetamol 500 mg cada 8 horas.',
        'ibuprofeno',
        'paracetamol',
      ],
      [
        'Ibuprofeno 400 mg cada 8 horas.',
        'No, cambiamos a paracetamol 500 mg cada 8 horas.',
        'ibuprofeno',
        'paracetamol',
      ],
      [
        'Amoxicilina 500 mg cada 8 horas.',
        'Es alérgica, azitromicina 500 mg al día.',
        'amoxicilina',
        'azitromicina',
      ],
    ] as const) {
      const text = `${first} ${second}`;
      const result = reading(text, [
        line(firstDrug, first),
        line(secondDrug, second),
      ]);
      expect(where(result, firstDrug), text).not.toBe('kept');
      expect(where(result, secondDrug), text).toBe('doubtful');
    }
  });

  it('AS-487 C2 what the physician says to avoid, or «sin», is not for prescribing', () => {
    for (const text of [
      'Evitar ibuprofeno 400 mg por la gastritis.',
      'Evite ibuprofeno 400 mg cada 8 horas.',
      'Ibuprofeno 400 mg cada 8 horas, evitar su uso por la gastritis.',
      'Ibuprofeno 400 mg cada 8 horas, evitar ese medicamento.',
      'Ibuprofeno 400 mg cada 8 horas, evitar AINES.',
      'Sin ibuprofeno 400 mg.',
      'No dar ibuprofeno, ni más seguido que cada 8 horas.',
      'Le quito el ibuprofeno 400 mg.',
      'Descontinuar ibuprofeno 400 mg cada 8 horas.',
      'No dar, por la gastritis, ibuprofeno 400 mg.',
    ]) {
      expect(where(reading(text, [line('ibuprofeno', text)]), 'ibuprofeno'), text).toBe('withdrawn'); // prettier-ignore
    }
    const plan = 'Sin ibuprofeno por ahora, paracetamol 500 mg cada 8 horas.';
    expect(where(reading(plan, [line('paracetamol', plan)]), 'paracetamol')).toBe('doubtful'); // prettier-ignore
  });

  it('AS-488 C3 the next sentence that may change the treatment, in any words, never leaves the line sure', () => {
    const first = 'Ibuprofeno 400 mg cada 8 horas por 3 días.';
    for (const second of [
      'Quita el ibuprofeno.',
      'Quítalo, es alérgico.',
      'Bórralo.',
      'Anula eso.',
      'Olvídalo.',
      'Corrijo: paracetamol 500 mg.',
      'Perdón, me equivoqué.',
      'En lugar del ibuprofeno, paracetamol.',
      'No, no, no.',
      'Ah no, espera, tiene gastritis.',
      'Está embarazada, así que no.',
      'Ah, pero es alérgica a los AINES.',
    ]) {
      const text = `${first} ${second}`;
      expect(where(reading(text, [line('ibuprofeno', first)]), 'ibuprofeno'), text).not.toBe('kept'); // prettier-ignore
    }
    const later = 'Warfarina 5 mg al día. Paracetamol 500 mg cada 8 horas. Mejor no la warfarina.'; // prettier-ignore
    expect(where(reading(later, [line('warfarina', 'Warfarina 5 mg al día.')]), 'warfarina')).toBe('withdrawn'); // prettier-ignore
  });

  it('AS-487 G3 what was used before, given elsewhere or changed is never sure in its own sentence', () => {
    for (const text of [
      'Ibuprofeno 400 mg, lo cambiamos por paracetamol.',
      'Usaba ibuprofeno 400 mg cada 8 horas.',
      'Se automedicó con ibuprofeno 400 mg.',
      'Le recetaron ibuprofeno 400 mg en otra clínica.',
      'Le dio ronchas el ibuprofeno 400 mg.',
    ]) {
      expect(where(reading(text, [line('ibuprofeno', text)]), 'ibuprofeno'), text).not.toBe('kept'); // prettier-ignore
    }
    // Control: said as prescribed, it stays sure.
    expect(where(reading('Ibuprofeno 400 mg cada 8 horas por 3 días.', [line('ibuprofeno', 'Ibuprofeno 400 mg cada 8 horas por 3 días.')]), 'ibuprofeno')).toBe('kept'); // prettier-ignore
  });

  it('AS-488 G2 a pronoun after a line that names another medicine never withdraws this one', () => {
    const text = 'Ibuprofeno 400 mg cada 8 horas por 3 días. El paracetamol que tomaba, lo suspendemos.'; // prettier-ignore
    expect(where(reading(text, [line('ibuprofeno', 'Ibuprofeno 400 mg cada 8 horas por 3 días.')]), 'ibuprofeno')).toBe('doubtful'); // prettier-ignore
  });
});

describe('nombres que se parecen a otro medicamento (AS-486, revisión clínica C4)', () => {
  it('AS-486 C4 a look-alike is never offered by nearness, nor heard one letter from it', () => {
    expect(nearNames('metamazol', [{ display: 'Tiamazol (metimazol)' }])).toEqual([]); // prettier-ignore
    expect(nearNames('metimasol', [{ display: 'Tiamazol (metimazol)' }])).toEqual([]); // prettier-ignore
    // Control: a medicine of no such pair is still offered.
    expect(nearNames('legotiroxina', [{ display: 'Levotiroxina sódica' }])).toHaveLength(1); // prettier-ignore
  });
});

describe('validación tras la revisión clínica (AS-488, 24-10-2026)', () => {
  it('AS-488 a sentence two after that avoids something else containing the medicine leaves it, at most, in ámbar (L12)', () => {
    const text = 'Paracetamol 500 mg, una tableta cada 8 horas por 3 días. Loratadina 10 mg en la noche por 5 días. Evitar tomar antigripales combinados que contengan paracetamol.'; // prettier-ignore
    const line = read({ drug: 'Paracetamol', strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote: 'Paracetamol 500 mg, una tableta cada 8 horas por 3 días.' }); // prettier-ignore
    const result = backedLines({ read: [line], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
    expect(result.withdrawn).toEqual([]);
    expect(result.kept.length + result.doubtful.length).toBe(1);
  });
});

describe('segunda ronda de la revisión clínica (AS-487, AS-488, 24-10-2026)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const reading = (text: string, lines: ReadLine[]) =>
    backedLines({ read: lines, cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
  const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // prettier-ignore
  const where = (result: ReturnType<typeof reading>, heard: string) =>
    result.kept.some((each) => fold(each.drug) === heard) ? 'kept' : result.withdrawn.some((each) => fold(each.heard) === heard) ? 'withdrawn' : result.doubtful.some((each) => fold(each.heard) === heard) ? 'doubtful' : 'dropped'; // prettier-ignore

  it('AS-488 K1 a replacement said with any verb leaves neither in green', () => {
    for (const second of [
      'Reemplazar por losartán 50 mg al día.',
      'Sustituir por losartán 50 mg al día.',
      'Pasamos a losartán 50 mg al día.',
      'Rotamos a losartán 50 mg al día.',
      'Losartán 50 mg al día en su reemplazo.',
    ]) {
      // prettier-ignore
      const first = 'Enalapril 10 mg al día.';
      const text = `${first} ${second}`;
      const result = reading(text, [
        line('enalapril', first),
        line('losartan', second),
      ]);
      expect(where(result, 'enalapril'), text).not.toBe('kept');
      expect(where(result, 'losartan'), text).not.toBe('kept');
    }
  });

  it('AS-487 AS-488 K2 «omitir», «detener», «eliminar», «sácalo», «queda fuera», «ignora», and a withdrawal at the end of the plan', () => {
    for (const text of [
      'Omitir ibuprofeno 400 mg cada 8 horas.',
      'Se omite ibuprofeno 400 mg cada 8 horas.',
    ]) {
      expect(where(reading(text, [line('ibuprofeno', text)]), 'ibuprofeno'), text).toBe('withdrawn'); // prettier-ignore
    }
    const first = 'Ibuprofeno 400 mg cada 8 horas por 3 días.';
    for (const second of [
      'Pare el ibuprofeno.',
      'Detener ibuprofeno.',
      'Elimínalo de la receta.',
      'Sácalo.',
      'El ibuprofeno queda fuera.',
      'Ignora lo anterior.',
      'Omitir lo anterior.',
    ]) {
      // prettier-ignore
      const text = `${first} ${second}`;
      expect(where(reading(text, [line('ibuprofeno', first)]), 'ibuprofeno'), text).not.toBe('kept'); // prettier-ignore
    }
    const plan = 'Ibuprofeno 400 mg cada 8 horas por 3 días. Paracetamol 500 mg cada 8 horas. Loratadina 10 mg al día. Quita el ibuprofeno.'; // prettier-ignore
    const result = reading(plan, [line('ibuprofeno', first), line('paracetamol', 'Paracetamol 500 mg cada 8 horas.'), line('loratadina', 'Loratadina 10 mg al día.')]); // prettier-ignore
    expect(where(result, 'ibuprofeno')).not.toBe('kept');
    expect(where(result, 'loratadina')).toBe('kept');
  });

  it('AS-487 G-a «Nada de ibuprofeno», «Ibuprofeno tampoco» withdraw it', () => {
    const first = 'Ibuprofeno 400 mg cada 8 horas por 3 días.';
    for (const second of ['Nada de ibuprofeno.', 'Ibuprofeno tampoco.']) {
      expect(where(reading(`${first} ${second}`, [line('ibuprofeno', first)]), 'ibuprofeno'), second).toBe('withdrawn'); // prettier-ignore
    }
  });

  it('AS-487 G-b what the physician starts is never «No se receta»: «Mejor paracetamol», «rinitis alérgica», a withdrawal on a condition', () => {
    for (const [text, drug] of [
      ['Mejor paracetamol 500 mg cada 8 horas.', 'paracetamol'],
      ['Mejor losartán 50 mg al día por la tos.', 'losartan'],
      ['Cetirizina 10 mg en la noche por rinitis alérgica.', 'cetirizina'],
      [
        'Amoxicilina 500 mg cada 8 horas por 7 días, si aparecen ronchas suspender y acudir.',
        'amoxicilina',
      ],
    ] as const) {
      expect(where(reading(text, [line(drug, text)]), drug), text).not.toBe('withdrawn'); // prettier-ignore
    }
  });

  it('AS-488 G-e advice with its own object after a line leaves it green', () => {
    const first = 'Omeprazol 20 mg en ayunas por 30 días.';
    for (const second of [
      'No consumir café, alcohol ni picantes.',
      'No saltarse comidas.',
      'Niega alergias.',
      'No hay alergias conocidas.',
      'No cargar peso.',
      'Signos de alarma: fiebre que no cede.',
    ]) {
      // prettier-ignore
      expect(where(reading(`${first} ${second}`, [line('omeprazol', first)]), 'omeprazol'), second).toBe('kept'); // prettier-ignore
    }
  });
});

describe('revalidación tras la segunda ronda (AS-488)', () => {
  it('AS-488 a warning sign that names the medicine never withdraws it (L02, L08)', () => {
    const line = (drug: string, quote: string) =>
      read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
    for (const [first, rest, drug] of [
      [
        'Paracetamol 500 mg tabletas, una tableta cada 8 horas si tiene fiebre.',
        'Dieta blanda. Acudir a emergencia si presenta fiebre persistente que no cede con paracetamol.',
        'Paracetamol',
      ],
      [
        'Amoxicilina 250 mg/5 ml suspensión, 7 ml cada 8 horas por 7 días.',
        'Suspender amoxicilina y acudir enseguida si presenta signos de alergia como ronchas.',
        'Amoxicilina',
      ],
    ] as const) {
      const text = `${first} ${rest}`;
      const result = backedLines({ read: [line(drug, first)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
      expect(result.withdrawn, text).toEqual([]);
    }
  });
});

describe('tercera ronda de la revisión clínica (AS-487, AS-488)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const reading = (text: string, lines: ReadLine[]) =>
    backedLines({ read: lines, cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
  const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // prettier-ignore
  const where = (result: ReturnType<typeof reading>, heard: string) =>
    result.kept.some((each) => fold(each.drug) === heard) ? 'kept' : result.withdrawn.some((each) => fold(each.heard) === heard) ? 'withdrawn' : result.doubtful.some((each) => fold(each.heard) === heard) ? 'doubtful' : 'dropped'; // prettier-ignore
  const first = 'Ibuprofeno 400 mg cada 8 horas por 3 días.';

  it('AS-488 C1 a withdrawal said with a warning sign is still a withdrawal, also later in the plan', () => {
    for (const rest of [
      'Paracetamol 500 mg cada 8 horas. Quitar el ibuprofeno y acudir a control en 7 días.',
      'Dieta blanda. Ya no tome el ibuprofeno, vuelva si hay dolor.',
      'Suspender el ibuprofeno y regresar a control en una semana.',
    ]) {
      // prettier-ignore
      expect(where(reading(`${first} ${rest}`, [line('ibuprofeno', first)]), 'ibuprofeno'), rest).toBe('withdrawn'); // prettier-ignore
    }
    const forgot = `${first} Dieta blanda. Del ibuprofeno olvídate, acude si hay sangrado.`;
    expect(where(reading(forgot, [line('ibuprofeno', first)]), 'ibuprofeno')).not.toBe('kept'); // prettier-ignore
  });

  it('AS-487 G1 a withdrawal on a condition, with commas or after, is ámbar, never not for prescribing', () => {
    for (const text of [
      'Ibuprofeno 400 mg cada 8 horas, si presenta dolor de estómago, suspender.',
      'Amoxicilina 500 mg cada 8 horas por 7 días, si aparecen ronchas, suspender y acudir.',
      'Ibuprofeno 400 mg cada 8 horas, suspender si presenta dolor de estómago.',
    ]) {
      // prettier-ignore
      const drug = text.startsWith('Ibu') ? 'ibuprofeno' : 'amoxicilina';
      expect(where(reading(text, [line(drug, text)]), drug), text).toBe('doubtful'); // prettier-ignore
    }
  });

  it('AS-487 G2 G3 «pausar», «ningún», «sácale» withdraw; a withdrawal of another medicine leaves this one in ámbar', () => {
    for (const second of [
      'Pausar el ibuprofeno.',
      'Ningún ibuprofeno.',
      'Sácale el ibuprofeno.',
    ]) {
      expect(where(reading(`${first} ${second}`, [line('ibuprofeno', first)]), 'ibuprofeno'), second).toBe('withdrawn'); // prettier-ignore
    }
    const losartan = 'Losartán 50 mg al día, suspender enalapril.';
    expect(where(reading(losartan, [line('losartan', losartan)]), 'losartan')).toBe('doubtful'); // prettier-ignore
  });
});

describe('revalidación tras la tercera ronda (AS-488)', () => {
  it('AS-488 a warning sign that enumerates its condition and names the medicine never withdraws it (L02)', () => {
    const first =
      'Paracetamol 500 mg tabletas, una tableta cada 8 horas si tiene fiebre.';
    const text = `${first} Acudir a emergencia si presenta dificultad para respirar, trismus, sialorrea o fiebre persistente que no cede con paracetamol.`; // prettier-ignore
    const result = backedLines({ read: [read({ drug: 'Paracetamol', strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote: first })], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
    expect(result.withdrawn).toEqual([]);
  });
});

describe('cuarta ronda de la revisión clínica (AS-488)', () => {
  it('AS-488 K1 K2 a firm withdrawal followed by «y … si / en caso de», or «no tomar más» with a warning, is never green', () => {
    const first = 'Ibuprofeno 400 mg cada 8 horas por 3 días.';
    const run = (second: string) => {
      const text = `${first} ${second}`;
      const result = backedLines({ read: [read({ drug: 'ibuprofeno', strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote: first })], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
      return result.kept.length;
    };
    for (const second of [
      'Quitar el ibuprofeno y volver en caso de dolor.',
      'Quitar el ibuprofeno y volver si hay dolor.',
      'Descontinuar el ibuprofeno y acudir a emergencia si hay sangrado digestivo.',
      'No tomar más el ibuprofeno, regresar si el dolor aumenta.',
      'Sí, suspender el ibuprofeno.',
    ]) {
      // prettier-ignore
      expect(run(second), second).toBe(0);
    }
  });
});

describe('lo que la batería del 05-11 mostró (AS-613)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const reasonAfter = (first: string, second: string, drug: string) => {
    const text = `${first} ${second}`;
    const result = backedLines({ read: [line(drug, first)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
    return result.kept.length === 1 ? 'kept' : result.withdrawn.length === 1 ? 'withdrawn' : (result.doubtful[0]?.reason ?? 'dropped'); // prettier-ignore
  };

  it('AS-613 «pausas activas» said after a line is advice, not a change of its treatment (L09); «el uso de …» stays ámbar (L10, revisión)', () => {
    expect(reasonAfter('Paracetamol 500 dos tabletas cada 8 horas por 3 días cuando duela.', 'Se indican pausas activas y dormir ocho horas.', 'Paracetamol')).toBe('kept'); // prettier-ignore
    expect(reasonAfter('Loratadina 10 mg, una tableta al día por 7 días para la picazón.', 'Suspender el uso del detergente nuevo.', 'Loratadina')).toBe('said-after'); // prettier-ignore
    // Control: an advice of its own object still is no change.
    expect(reasonAfter('Loratadina 10 mg, una tableta al día por 7 días.', 'Evitar los jabones perfumados.', 'Loratadina')).toBe('kept'); // prettier-ignore
  });

  it('AS-613 a pause, a suspension or a lactation said after a line still makes it ámbar (control)', () => {
    const first = 'Ibuprofeno 400 mg cada 8 horas por 3 días.';
    for (const second of [
      'Pausar el tratamiento si hay dolor de estómago.',
      'Lo pausamos.',
      'Suspender.',
      'Suspender el uso.',
      'Está embarazada.',
    ])
      // prettier-ignore
      expect(reasonAfter(first, second, 'Ibuprofeno'), second).not.toBe('kept');
    // L23: the lactation stays worth a look (D-355 §1).
    expect(reasonAfter('Sulfato de zinc 20 miligramos en 5 mililitros, 5 mililitros una vez al día por 10 días.', 'Continuar con lactancia materna y su alimentación normal.', 'Sulfato de zinc')).toBe('said-after'); // prettier-ignore
  });
});

describe('revisión de AS-613 (05-11)', () => {
  const line = (drug: string, quote: string) =>
    read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote }); // prettier-ignore
  const keptAfter = (first: string, second: string, drug: string) => {
    const text = `${first} ${second}`;
    return backedLines({ read: [line(drug, first)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept.length === 1; // prettier-ignore
  };

  it('AS-613 a suspension whose object may be the line itself —a pronoun, the medicine, its form or its class— still makes it ámbar', () => {
    const first = 'Ibuprofeno 400 mg una tableta cada 8 horas por 3 días.';
    for (const second of [
      'Suspender el uso de antiinflamatorios.',
      'Se suspende el uso de AINES por la gastritis.',
      'Suspender el uso del mismo.',
      'Suspender el uso de este medicamento.',
      'Suspender el uso del medicamento si hay dolor de estómago.',
      'Suspender el uso de las pastillas.',
      'Suspender el uso de la medicación.',
      'Suspender el uso del fármaco.',
      'Suspender el uso del tratamiento.',
      'Suspender el uso de todo medicamento.',
      'Suspender el uso de esas tabletas, mejor paracetamol.',
      'Suspender el medicamento.',
      'Suspender las pastillas.',
      'Suspender el tratamiento.',
      'Suspender los antiinflamatorios.',
    ])
      expect(keptAfter(first, second, 'Ibuprofeno'), second).toBe(false);
    expect(keptAfter('Salbutamol inhalador 2 puffs cada 6 horas.', 'Suspender el uso del inhalador si hay palpitaciones.', 'Salbutamol')).toBe(false); // prettier-ignore
    expect(keptAfter('Clotrimazol crema cada 12 horas por 14 días.', 'Suspender el uso de la crema si hay irritación.', 'Clotrimazol')).toBe(false); // prettier-ignore
    // Control: the advice of its own object stays green.
    expect(keptAfter(first, 'Evitar el abrigo excesivo durante la fiebre.', 'Ibuprofeno')).toBe(true); // prettier-ignore
    expect(keptAfter(first, 'No consumir café.', 'Ibuprofeno')).toBe(true); // prettier-ignore
  });

  it('AS-613 only «pausas activas» is advice: any other pause of the treatment still makes it ámbar', () => {
    const first = 'Ibuprofeno 400 mg una tableta cada 8 horas por 3 días.';
    for (const second of [
      'Hacemos una pausa.',
      'Hacer una pausa de tres días.',
      'Pausa de dos días y luego retomar.',
      'Tomar una pausa en el tratamiento.',
      'Pausa.',
      'Hacer una pausa con las pastillas.',
      'Pausas en el tratamiento si hay gastritis.',
      'Hacer una pausa con el ibuprofeno si hay dolor de estómago.',
    ])
      expect(keptAfter(first, second, 'Ibuprofeno'), second).toBe(false);
    expect(keptAfter(first, 'Pausas activas cada hora en el trabajo.', 'Ibuprofeno')).toBe(true); // prettier-ignore
  });
});

describe('segunda revisión de AS-613 (05-11)', () => {
  const keptAfter = (first: string, second: string, drug: string) => {
    const text = `${first} ${second}`;
    return backedLines({ read: [read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote: first })], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept.length === 1; // prettier-ignore
  };

  it('AS-613 an avoidance, a denial or a suspension of what may be the line itself, of no object or with a second change, is never green', () => {
    const first = 'Ibuprofeno 400 mg una tableta cada 8 horas por 3 días.';
    for (const second of [
      'Suspender el uso de cualquier antiinflamatorio.',
      'Suspender el uso del detergente y de las pastillas.',
      'Suspender temporalmente.',
      'Suspender hasta nuevo aviso.',
      'Suspender inmediatamente si hay ronchas.',
      'Suspender ambos.',
      'Suspender otros antiinflamatorios.',
      'Suspender la dosis de la noche.',
      'Suspender las tomas si hay acidez.',
      'Suspender el esquema.',
      'Evitar los AINES.',
      'Evitar antiinflamatorios por la gastritis.',
      'Evitar el uso del medicamento.',
      'Evitar tomarlo si tiene gastritis.',
      'No tomar las pastillas.',
      'No dar el medicamento.',
      'No usar el mismo.',
      'No administrar antiinflamatorios.',
      'No tomar nada para el dolor.',
      'Evitar la exposición solar y suspender las pastillas.',
      'Evitar el sol y suspender.',
    ])
      expect(keptAfter(first, second, 'Ibuprofeno'), second).toBe(false);
    for (const [line, drug, second] of [
      [
        'Salbutamol inhalador 2 puffs cada 6 horas.',
        'Salbutamol',
        'Suspender los puffs si hay palpitaciones.',
      ],
      [
        'Salbutamol inhalador 2 puffs cada 6 horas.',
        'Salbutamol',
        'Suspender las nebulizaciones.',
      ],
      [
        'Clotrimazol crema cada 12 horas por 14 días.',
        'Clotrimazol',
        'Suspender la aplicación si hay ardor.',
      ],
      [
        'Metformina 850 mg cada 12 horas.',
        'Metformina',
        'Suspender los antidiabéticos orales.',
      ],
    ] as const)
      expect(keptAfter(line, second, drug), second).toBe(false);
  });
});

describe('tercera revisión de AS-613 (05-11)', () => {
  const keptAfter = (first: string, second: string, drug: string) => {
    const text = `${first} ${second}`;
    return backedLines({ read: [read({ drug, strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote: first })], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept.length === 1; // prettier-ignore
  };

  it('AS-613 any «suspender», and an advice of its own object followed by a change, an allergy or a pregnancy, is never green', () => {
    const first = 'Ibuprofeno 400 mg una tableta cada 8 horas por 3 días.';
    for (const second of [
      'Suspender por ahora.',
      'Suspendemos por ahora.',
      'Suspender por tres días.',
      'Suspender por el momento.',
      'Se suspende por la gastritis.',
      'Suspender hoy.',
      'Suspender una semana.',
      'Suspender con el control.',
      'Suspender mas tarde.',
      'Suspender mañana.',
      'Suspender cuando mejore.',
      'Suspender el Advil.',
      'Evitar el sol, mejor paracetamol.',
      'Evitar el café, más bien paracetamol.',
      'Evitar el sol, es alérgica a la aspirina.',
      'Evitar el alcohol, embarazada de ocho semanas.',
      'No tomar café, mejor no.',
      'Evitar el frío y mejor paracetamol.',
      'No tomar más.',
      'Que no lo tome.',
      'Pausas activas de tres días con las pastillas.',
    ])
      expect(keptAfter(first, second, 'Ibuprofeno'), second).toBe(false);
    expect(keptAfter('Amoxicilina 500 mg una cápsula cada 8 horas por 7 días.', 'Evitar el polvo, es alérgica a la penicilina.', 'Amoxicilina')).toBe(false); // prettier-ignore
    // Control: an advice of its own object, alone, is still no change.
    for (const second of [
      'Evitar el abrigo excesivo durante la fiebre.',
      'No consumir café.',
      'Pausas activas cada hora en el trabajo.',
    ])
      // prettier-ignore
      expect(keptAfter(first, second, 'Ibuprofeno'), second).toBe(true);
  });
});

describe('cuarta revisión de AS-613 (05-11)', () => {
  it('AS-613 «pausas activas» with a resumption, a term or a check-up keeps the ámbar of «pausa»', () => {
    const first = 'Ibuprofeno 400 mg una tableta cada 8 horas por 3 días.';
    for (const second of [
      'Pausas activas y retomar en una semana.',
      'Pausas activas hasta el control.',
      'Pausa activa de dos días.',
    ]) {
      // prettier-ignore
      const text = `${first} ${second}`;
      const result = backedLines({ read: [read({ drug: 'Ibuprofeno', strength: null, form: null, doseAmount: null, doseUnit: null, frequency: null, durationDays: null, instructions: null, quote: first })], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
      expect(result.kept, second).toHaveLength(0);
    }
  });
});
