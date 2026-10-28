import { describe, expect, it } from 'vitest';

import {
  amountOf,
  initialText,
  measureFor,
  medicationOf,
  sheetSentences,
  type IssuedLine,
} from './patient-instructions';

function line(overrides: Partial<IssuedLine> = {}): IssuedLine {
  return {
    genericName: 'Amoxicilina',
    concentration: '500 mg',
    presentation: 'Cápsula',
    doseText: '1 cápsula',
    frequencyText: 'Cada 8 horas',
    routeCode: 'ORAL',
    durationDays: 7,
    quantity: 21,
    instructions: '',
    ...overrides,
  };
}

describe('AS-406 each medicine as the issued receta says it, never reworded', () => {
  it('AS-406 a capsule every eight hours for seven days, copied from the line', () => {
    expect(
      medicationOf(line({ instructions: 'TOMAR DESPUES DEL DESAYUNO' })),
    ).toEqual({
      drug: 'Amoxicilina 500 mg (cápsula)',
      dose: '1 cápsula',
      frequency: 'Cada 8 horas',
      route: 'Vía oral',
      days: 'Durante 7 días',
      total: '21 cápsulas',
      instructions: 'Tomar despues del desayuno',
    });
  });

  it('AS-406 the dose and frequency are the receta text verbatim, whatever they say', () => {
    const medication = medicationOf(
      line({ doseText: '½ tableta', frequencyText: 'Antes de dormir' }),
    );

    expect(medication.dose).toBe('½ tableta');
    expect(medication.frequency).toBe('Antes de dormir');
  });

  it('AS-406 leaves out what the line does not carry instead of writing zero', () => {
    const medication = medicationOf(
      line({
        durationDays: 0,
        quantity: null,
        routeCode: null,
        instructions: '   ',
        concentration: null,
        presentation: null,
      }),
    );

    expect(medication).toMatchObject({
      drug: 'Amoxicilina',
      days: null,
      total: null,
      route: null,
      instructions: null,
    });
    expect(JSON.stringify(medication)).not.toMatch(/\b0\b/);
  });

  it('AS-507 a medicine of continuous use says «De uso continuo», never days, and its total as written', () => {
    const medication = medicationOf(
      line({
        genericName: 'Levotiroxina sódica',
        concentration: '50 mcg',
        presentation: 'Tableta',
        doseText: '1 tableta',
        frequencyText: 'Una vez al día',
        durationDays: null,
        continuousUse: true,
        quantity: 90,
      }),
    );

    expect(medication.days).toBe('De uso continuo');
    expect(medication.total).toBe('90 tabletas');
  });

  it('AS-406 one day is a day, and a route this system cannot name is not printed raw', () => {
    const medication = medicationOf(
      line({ durationDays: 1, routeCode: 'XYZ' }),
    );

    expect(medication.days).toBe('Durante 1 día');
    expect(medication.route).toBeNull();
  });

  it('AS-406 a total is counted in the unit only when the presentation is countable', () => {
    expect(medicationOf(line({ presentation: 'Tableta', quantity: 1 })).total).toBe('1 tableta'); // prettier-ignore
    expect(medicationOf(line({ presentation: 'Suspensión oral', quantity: 2 })).total).toBe('2'); // prettier-ignore
  });
});

describe('AS-406 the unit agrees with the amount (ported from SIGMAI)', () => {
  it('AS-406 singular, plural and the accent', () => {
    expect(measureFor(1, 'Tableta')).toBe('tableta');
    expect(measureFor(0.5, 'Tableta')).toBe('tableta');
    expect(measureFor(2, 'Cápsula')).toBe('cápsulas');
    expect(measureFor(3, 'Óvulo vaginal')).toBe('óvulos vaginales');
    expect(measureFor(10, 'Sobre')).toBe('sobres');
    expect(measureFor(2, 'Suspensión oral')).toBeNull();
  });

  it('AS-406 a half is a half and other decimals keep the comma', () => {
    expect(amountOf(0.5)).toBe('½');
    expect(amountOf(1.5)).toBe('1,5');
    expect(amountOf(20)).toBe('20');
  });
});

describe('AS-407 the sheet before anyone saved it', () => {
  it('AS-407 the warning signs of the issued recetas, as written, and the rest empty', () => {
    expect(
      initialText(['SI CONTINUA CON FIEBRE', null, ' Dolor que no cede ']),
    ).toEqual({
      condition: '',
      avoid: '',
      warningSigns: 'Si continua con fiebre\nDolor que no cede',
      returnWhen: '',
    });
  });

  it('AS-407 AS-448 a sign written twice, in two recetas or in one, stays once, in its order and as written', () => {
    expect(
      initialText([
        'Acuda a emergencias si tiene dificultad para respirar.\nFiebre alta',
        'fiebre ALTA.',
        'Regrese si la fiebre dura más de 3 días',
        'Fiebre alta\nRegrese si la fiebre dura más de 3 días',
      ]).warningSigns,
    ).toBe(
      'Acuda a emergencias si tiene dificultad para respirar.\nFiebre alta\nRegrese si la fiebre dura más de 3 días',
    );
  });

  it('AS-448 «>» is not «<» and «½ vaso» is not «vaso»: signs that change the meaning keep lines apart (control)', () => {
    expect(initialText(['Acuda si glucosa > 250\nAcuda si glucosa < 250']).warningSigns).toBe('Acuda si glucosa > 250\nAcuda si glucosa < 250'); // prettier-ignore
    expect(initialText(['Tome ½ vaso de suero\nTome vaso de suero']).warningSigns).toBe('Tome ½ vaso de suero\nTome vaso de suero'); // prettier-ignore
  });

  it('AS-448 «2-3 veces» is not «23 veces»: figures keep the lines apart (control)', () => {
    expect(
      initialText(['Vómitos 2-3 veces al día', 'Vómitos 23 veces al día'])
        .warningSigns,
    ).toBe('Vómitos 2-3 veces al día\nVómitos 23 veces al día');
  });

  it('AS-407 D-310 §7 the non-pharmacological advice of the recetas goes to «Qué hacer en casa», as written and once', () => {
    expect(
      initialText(
        ['Fiebre alta'],
        ['REPOSO RELATIVO', null, 'Abundantes líquidos\nreposo relativo.'],
      ),
    ).toEqual({
      condition: '',
      avoid: 'Reposo relativo\nAbundantes líquidos',
      warningSigns: 'Fiebre alta',
      returnWhen: '',
    });
  });

  it('AS-407 advice and warning signs keep apart: a line of one is not taken out of the other (control)', () => {
    const text = initialText(['Fiebre alta'], ['Fiebre alta']);
    expect(text.warningSigns).toBe('Fiebre alta');
    expect(text.avoid).toBe('Fiebre alta');
  });

  it('AS-407 without a receta every section starts empty', () => {
    expect(initialText([])).toEqual({
      condition: '',
      avoid: '',
      warningSigns: '',
      returnWhen: '',
    });
  });
});

describe('AS-409 what the readability measures is the whole sheet', () => {
  it('AS-409 the five sections in their order, each medicine as one sentence per part', () => {
    expect(
      sheetSentences(
        {
          condition: 'Tiene una infección.',
          avoid: 'No tome alcohol.',
          warningSigns: 'Fiebre alta.',
          returnWhen: 'En una semana.',
        },
        [medicationOf(line())],
      ),
    ).toEqual([
      'Tiene una infección.',
      'Amoxicilina 500 mg (cápsula)\n1 cápsula\nCada 8 horas\nVía oral\nDurante 7 días\n21 cápsulas',
      'No tome alcohol.',
      'Fiebre alta.',
      'En una semana.',
    ]);
  });
});
