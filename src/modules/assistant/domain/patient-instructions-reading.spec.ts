import { describe, expect, it } from 'vitest';

import {
  backedSheet,
  failedBarrier,
  recetaSignCoverage,
  figuresIn,
  namesAMedicine,
  proposedWords,
  recetaWords,
  type ProposedSheet,
} from './patient-instructions-reading';

const SOURCE = [
  '## Plan',
  'Faringitis aguda. Tomar abundantes líquidos y reposo por 3 días. Control en una semana.',
  '## Signos de alarma de la receta',
  'Si continua con fiebre de 39 grados o no puede tragar',
].join('\n');

const sheet = (over: Partial<ProposedSheet>): ProposedSheet => ({
  condition: [],
  avoid: [],
  warningSigns: [],
  returnWhen: [],
  ...over,
});

describe('AS-412 every proposed sentence cites the source', () => {
  it('AS-412 a sentence whose quote is in the source, without case or accents, stays; an invented quote goes', () => {
    const backed = backedSheet(
      sheet({
        condition: [
          { text: 'Tiene una infección de la garganta.', quote: 'faringitis AGUDA' }, // prettier-ignore
          { text: 'Tiene asma.', quote: 'Asma bronquial' },
        ],
      }),
      SOURCE,
      new Set(),
      6,
      [],
    );

    expect(backed.text.condition).toBe('Tiene una infección de la garganta.');
    expect(backed.dropped).toBe(1);
  });
});

describe('AS-413 no figure the quote does not say', () => {
  it('AS-413 «3 días» is backed by «por 3 días»; «5 días» or «cinco días» is not', () => {
    const backed = backedSheet(
      sheet({
        avoid: [
          { text: 'Descanse 3 días.', quote: 'reposo por 3 días' },
          { text: 'Descanse 5 días.', quote: 'reposo por 3 días' },
          { text: 'Descanse cinco días.', quote: 'reposo por 3 días' },
        ],
      }),
      SOURCE,
      new Set(),
      6,
      [],
    );

    expect(backed.text.avoid).toBe('Descanse 3 días.');
    expect(backed.dropped).toBe(2);
  });

  it('AS-413 figures in digits and in words, decimals with a comma', () => {
    expect([...figuresIn('Fiebre de 38,5 por tres días y media tableta')]).toEqual([38.5, 3, 0.5]); // prettier-ignore
    expect(figuresIn('Tome una pastilla').size).toBe(0);
  });
});

describe('AS-414 no medicine the source does not name, and how many were dropped', () => {
  it('AS-414 the model saying another dose of another medicine is dropped: the sheet never carries it', () => {
    const proposed = sheet({
      avoid: [
        { text: 'Tome ibuprofeno 2 tabletas cada 6 horas.', quote: 'Tomar abundantes líquidos' }, // prettier-ignore
        { text: 'Tome abundantes líquidos.', quote: 'Tomar abundantes líquidos' }, // prettier-ignore
      ],
    });
    expect(proposedWords(proposed)).toContain('ibuprofeno');
    const backed = backedSheet(
      proposed,
      SOURCE,
      new Set(['ibuprofeno']),
      6,
      [],
    );

    expect(backed.text.avoid).toBe('Tome abundantes líquidos.');
    expect(backed.dropped).toBe(1);
  });

  it('AS-414 a medicine without figures is dropped by the CNMB barrier alone', () => {
    const backed = backedSheet(
      sheet({ avoid: [{ text: 'No tome ibuprofeno.', quote: 'reposo' }] }),
      SOURCE,
      new Set(['ibuprofeno']),
      6,
      [],
    );

    expect(backed).toEqual({
      text: { condition: '', avoid: '', warningSigns: '', returnWhen: '' },
      dropped: 1,
      repeated: 0,
      beyond: 0,
      addedSigns: 0,
      colloquial: [],
    });
  });
});

describe('AS-414 (revisión G1) un medicamento que la fuente sí nombra tampoco pasa', () => {
  it('AS-414 «Tome amoxicilina 500 mg cada 6 horas» citando el Plan que lo dice se quita igual: la dosis es la de la receta', () => {
    const source = '## Plan\nAmoxicilina 500 mg cada 6 horas por siete días.';
    const proposed = sheet({
      avoid: [{ text: 'Tome amoxicilina 500 mg cada 6 horas.', quote: 'Amoxicilina 500 mg cada 6 horas' }], // prettier-ignore
    });
    const medicines = new Set(recetaWords(['Amoxicilina']).filter((w) => proposedWords(proposed).includes(w))); // prettier-ignore

    expect(backedSheet(proposed, source, medicines, 6, [])).toMatchObject({ dropped: 1, text: { avoid: '' } }); // prettier-ignore
  });

  it('AS-413 (revisión M1) los números en letra que faltaban también cuentan', () => {
    expect([...figuresIn('veinticuatro horas, quinientos, uno')]).toEqual([24, 500, 1]); // prettier-ignore
  });
});

describe('AS-414 lo que el cuadro dice y no es un medicamento', () => {
  it('AS-414 «agua» o «suero» no quitan una frase; «ibuprofeno» sí', () => {
    expect(namesAMedicine('agua')).toBe(false);
    expect(namesAMedicine('suero')).toBe(false);
    expect(namesAMedicine('ibuprofeno')).toBe(true);
  });
});

describe('AS-448 a repeated sentence is proposed once', () => {
  const PLAN = [
    '## Plan',
    'Beber abundante agua. Tomar 1,5 litros de agua al día. Tomar 15 litros de suero oral en total. Fiebre alta.',
  ].join('\n');

  it('AS-448 the same sentence twice in a section, without case, accents or signs, stays once and counts apart from dropped', () => {
    const backed = backedSheet(
      sheet({
        avoid: [
          { text: 'Beba abundante agua.', quote: 'Beber abundante agua' },
          { text: 'beba ABUNDANTE agua', quote: 'Beber abundante agua' },
          { text: 'Bebá abundante agua!', quote: 'Beber abundante agua' },
        ],
      }),
      PLAN,
      new Set(),
      6,
      [],
    );

    expect(backed.text.avoid).toBe('Beba abundante agua.');
    expect(backed.repeated).toBe(2);
    expect(backed.dropped).toBe(0);
  });

  it('AS-448 different figures are different sentences: «1,5 litros» is not «15 litros» (control)', () => {
    const backed = backedSheet(
      sheet({
        avoid: [
          { text: 'Tome 1,5 litros al día.', quote: 'Tomar 1,5 litros de agua al día' }, // prettier-ignore
          { text: 'Tome 15 litros al día.', quote: 'Tomar 15 litros de suero oral' }, // prettier-ignore
        ],
      }),
      PLAN,
      new Set(),
      6,
      [],
    );

    expect(backed.text.avoid.split('\n')).toHaveLength(2);
    expect(backed.repeated).toBe(0);
  });

  it('AS-448 the same sentence in another section is not taken out', () => {
    const backed = backedSheet(
      sheet({
        condition: [{ text: 'Fiebre alta.', quote: 'Fiebre alta' }],
        warningSigns: [{ text: 'Fiebre alta.', quote: 'Fiebre alta' }],
      }),
      PLAN,
      new Set(),
      6,
      [],
    );

    expect(backed.text.warningSigns).toBe('Fiebre alta.');
    expect(backed.repeated).toBe(0);
  });

  it('AS-448 a repeated sentence does not take a place of the most per section', () => {
    const backed = backedSheet(
      sheet({
        avoid: [
          { text: 'Beba abundante agua.', quote: 'Beber abundante agua' },
          { text: 'Beba abundante agua.', quote: 'Beber abundante agua' },
          { text: 'Tome 1,5 litros al día.', quote: 'Tomar 1,5 litros de agua al día' }, // prettier-ignore
        ],
      }),
      PLAN,
      new Set(),
      2,
      [],
    );

    expect(backed.text.avoid.split('\n')).toHaveLength(2);
    expect(backed.dropped).toBe(0);
  });

  it('AS-448 a sentence the barriers drop does not hide a later one that says the same and passes', () => {
    const backed = backedSheet(
      sheet({
        avoid: [
          { text: 'Beba abundante agua.', quote: 'algo que nadie escribió' },
          { text: 'Beba abundante agua.', quote: 'Beber abundante agua' },
        ],
      }),
      PLAN,
      new Set(),
      6,
      [],
    );

    expect(backed.text.avoid).toBe('Beba abundante agua.');
    expect(backed.dropped).toBe(1);
    expect(backed.repeated).toBe(0);
  });
});

describe('AS-449 a colloquial word is named, not removed', () => {
  const PLAN = '## Plan\nNo aguantar las ganas de orinar. Dolor de barriga.';

  it('AS-449 the sentence stays as proposed and the word is named once, as the list writes it', () => {
    const backed = backedSheet(
      sheet({
        avoid: [
          { text: 'No se aguante las ganas de hacer pis.', quote: 'No aguantar las ganas de orinar' }, // prettier-ignore
          { text: 'Si le duele la panza, avise. Nada de pis.', quote: 'Dolor de barriga' }, // prettier-ignore
          { text: 'Haga popó todos los días.', quote: 'Dolor de barriga' },
        ],
      }),
      PLAN,
      new Set(),
      6,
      [],
    );

    expect(backed.text.avoid).toContain('hacer pis');
    expect(backed.colloquial).toEqual(['pis', 'panza', 'popó']);
  });

  it('AS-449 only whole words: «piso» or «pisar» is not «pis» (control)', () => {
    const backed = backedSheet(
      sheet({
        avoid: [
          { text: 'No camine descalzo en el piso frío.', quote: 'No aguantar las ganas de orinar' }, // prettier-ignore
        ],
      }),
      PLAN,
      new Set(),
      6,
      [],
    );

    expect(backed.colloquial).toEqual([]);
  });

  it('AS-449 a dropped sentence says nothing to the physician', () => {
    const backed = backedSheet(
      sheet({ avoid: [{ text: 'Haga pis.', quote: 'algo que nadie escribió' }] }), // prettier-ignore
      PLAN,
      new Set(),
      6,
      [],
    );

    expect(backed.colloquial).toEqual([]);
  });
});

describe('AS-412 the quote carries the source figures too (clinical review G2)', () => {
  const SIGNS =
    '## Signos de alarma de la receta\nVolver si fiebre mayor a 39 grados o dura más de 3 días\nTemperatura de 38.5 o más';

  it('AS-412 a quote that changes a threshold is not in the source: «38» where it says «39» goes, with its sentence', () => {
    const backed = backedSheet(
      sheet({ warningSigns: [{ text: 'Fiebre mayor a 38 grados.', quote: 'fiebre mayor a 38 grados' }] }), // prettier-ignore
      SIGNS,
      new Set(),
      6,
      [],
    );

    expect(backed.text.warningSigns).toBe('');
    expect(backed.dropped).toBe(1);
  });

  it('AS-412 the same figure written with a comma or a dot is the same quote (control)', () => {
    const backed = backedSheet(
      sheet({ warningSigns: [{ text: 'Temperatura de 38,5 o más.', quote: 'Temperatura de 38,5 o más' }] }), // prettier-ignore
      SIGNS,
      new Set(),
      6,
      [],
    );

    expect(backed.text.warningSigns).toBe('Temperatura de 38,5 o más.');
  });
});

describe('AS-452 no warning sign of the receta is left out of the proposal (clinical review G1)', () => {
  const RECETA = [
    'Acuda a emergencias si tiene sangrado vaginal, pérdida de líquido o el bebé deja de moverse',
    'Regrese si tiene fiebre o ardor al orinar',
  ];
  const SOURCE_TEXT = `## Signos de alarma de la receta\n${RECETA.join('\n')}`;
  const sign = (text: string, quote: string) => ({ text, quote });

  it('AS-452 the warning signs have no cap of six: split into seven, all seven stay', () => {
    const seven = [
      sign('Sangrado vaginal: vaya a emergencias.', 'emergencias si tiene sangrado vaginal'),
      sign('Pérdida de líquido: vaya a emergencias.', 'pérdida de líquido'),
      sign('El bebé deja de moverse: vaya a emergencias.', 'el bebé deja de moverse'),
      sign('Fiebre.', 'fiebre'),
      sign('Ardor al orinar.', 'ardor al orinar'),
      sign('Fiebre o ardor al orinar.', 'Regrese si tiene fiebre o ardor al orinar'),
      sign('Sangrado vaginal o pérdida de líquido: vaya a emergencias.', 'sangrado vaginal, pérdida de líquido'), // prettier-ignore
    ]; // prettier-ignore

    const backed = backedSheet(sheet({ warningSigns: seven }), SOURCE_TEXT, new Set(), 6, RECETA); // prettier-ignore

    expect(backed.text.warningSigns.split('\n')).toHaveLength(7);
    expect(backed.beyond).toBe(0);
    expect(backed.addedSigns).toBe(0);
  });

  it('AS-452 a line of the receta the proposal does not cover is added as written, and counted', () => {
    const backed = backedSheet(
      sheet({ warningSigns: [sign('Fiebre o ardor al orinar.', 'Regrese si tiene fiebre o ardor al orinar')] }), // prettier-ignore
      SOURCE_TEXT,
      new Set(),
      6,
      RECETA,
    );

    expect(backed.text.warningSigns.split('\n')).toEqual(['Fiebre o ardor al orinar.', RECETA[0]]); // prettier-ignore
    expect(backed.addedSigns).toBe(1);
  });

  it('AS-452 a line split and only partly proposed counts as left out: «el bebé deja de moverse» missing adds the line', () => {
    const backed = backedSheet(
      sheet({
        warningSigns: [
          sign('Sangrado vaginal o pérdida de líquido: vaya a emergencias.', 'emergencias si tiene sangrado vaginal, pérdida de líquido'), // prettier-ignore
          sign('Fiebre o ardor al orinar.', 'Regrese si tiene fiebre o ardor al orinar'), // prettier-ignore
        ],
      }),
      SOURCE_TEXT,
      new Set(),
      6,
      RECETA,
    );

    expect(backed.text.warningSigns).toContain(RECETA[0]);
    expect(backed.addedSigns).toBe(1);
  });

  it('AS-452 a line that sends to emergencies, proposed without saying so, is added as written', () => {
    const backed = backedSheet(
      sheet({
        warningSigns: [
          sign('Sangrado vaginal, pérdida de líquido o el bebé deja de moverse.', 'sangrado vaginal, pérdida de líquido o el bebé deja de moverse'), // prettier-ignore
          sign('Fiebre o ardor al orinar.', 'Regrese si tiene fiebre o ardor al orinar'), // prettier-ignore
        ],
      }),
      SOURCE_TEXT,
      new Set(),
      6,
      RECETA,
    );

    expect(backed.addedSigns).toBe(1);
    // In place of the sign proposed from it, not beside it (second round I-3).
    expect(backed.text.warningSigns.split('\n')).toEqual([RECETA[0], 'Fiebre o ardor al orinar.']); // prettier-ignore
  });

  it('AS-452 the same sign in another form is carried: «se le adormece» as «adormecimiento», «caca» as «heces», a control in «Cuándo volver»', () => {
    const receta = [
      'Acuda a emergencias si se le adormece un lado de la cara',
      'Regresar si hay sangre en la caca',
      'Regrese mañana para control aunque se sienta bien',
    ];
    const backed = backedSheet(
      sheet({
        warningSigns: [
          sign('Adormecimiento de un lado de la cara: vaya a emergencias.', 'emergencias si se le adormece un lado de la cara'), // prettier-ignore
          sign('Sangre en las heces.', 'sangre en la caca'),
        ],
        returnWhen: [sign('Regrese mañana a control aunque ya se sienta bien.', 'Regrese mañana para control aunque se sienta bien')], // prettier-ignore
      }),
      `## Signos de alarma de la receta\n${receta.join('\n')}`,
      new Set(),
      6,
      receta,
    );

    expect(backed.addedSigns).toBe(0);
  });

  it('AS-452 a sign made vaguer is not carried: «sangrado de encías o nariz» as «sangrados» adds the line (control of the one above)', () => {
    const receta = ['Acuda de inmediato a emergencias si tiene vómitos que no paran o sangrado de encías o nariz']; // prettier-ignore
    const backed = backedSheet(
      sheet({ warningSigns: [sign('Vómitos o sangrados: vaya de inmediato a emergencias.', 'emergencias si tiene vómitos que no paran o sangrado de encías o nariz')] }), // prettier-ignore
      `## Signos de alarma de la receta\n${receta[0]}`,
      new Set(),
      6,
      receta,
    );

    expect(backed.addedSigns).toBe(1);
    expect(backed.text.warningSigns.split('\n').at(-1)).toBe(receta[0]);
  });

  describe('second round of the clinical review', () => {
    const coverage = (line: string, warningSigns: { text: string; quote: string }[], returnWhen: { text: string; quote: string }[] = []) =>
      recetaSignCoverage([line], { warningSigns, returnWhen })[0]!; // prettier-ignore

    it.each([
      ['Regrese si la fiebre no baja', 'Fiebre baja.', 'fiebre no baja', 'Fiebre que no baja.'],
      ['Regrese si no orina en 8 horas', 'Orina en 8 horas.', 'no orina en 8 horas', 'No orina en 8 horas.'],
      ['Regrese si orina más de 8 veces al día', 'Orina menos de 8 veces al día.', 'orina más de 8 veces al día', 'Orina más de 8 veces al día.'],
      ['Acuda si la glucosa es > 250', 'Glucosa < 250.', 'glucosa es > 250', 'Glucosa > 250.'],
      ['Regrese si tiene más de 3 deposiciones con sangre al día', 'Deposiciones con sangre al día.', 'más de 3 deposiciones con sangre al día', 'Más de 3 deposiciones con sangre al día.'],
    ])('AS-452 «%s» turned into «%s» is not carried (I-1; control: said as written, it is)', (line, turned, quote, kept) => {
      expect(coverage(line, [sign(turned, quote)]).uncovered).toBe(true);
      expect(coverage(line, [sign(kept, quote)]).uncovered).toBe(false);
    }); // prettier-ignore

    it.each([
      ['Acuda si no responde', 'Dificultad para respirar.', 'no responde'],
      ['Acuda si tiene dolor intenso', 'Dolor en el intestino.', 'dolor intenso'],
      ['Acuda si tiene dolor fuerte', 'Dolor fuera de lo normal.', 'dolor fuerte'],
    ])('AS-452 «%s» is not carried by a word that only starts the same: «%s» (M-1)', (line, text, quote) => {
      expect(coverage(line, [sign(text, quote)]).uncovered).toBe(true);
    }); // prettier-ignore

    it('AS-452 a line sending to emergencies, split, needs every one of its signs to say so (I-2; control: all say it)', () => {
      const line = 'Acuda a emergencias si tiene dolor de pecho, dolor de cabeza muy fuerte o se le adormece un lado del cuerpo'; // prettier-ignore
      const split = (last: string) => [
        sign('Dolor de pecho: vaya a emergencias.', 'emergencias si tiene dolor de pecho'),
        sign('Dolor de cabeza muy fuerte: vaya a emergencias.', 'dolor de cabeza muy fuerte'),
        sign(last, 'se le adormece un lado del cuerpo'),
      ]; // prettier-ignore

      expect(coverage(line, split('Adormecimiento de un lado del cuerpo.')).urgencyLost).toBe(true); // prettier-ignore
      expect(coverage(line, split('Adormecimiento de un lado del cuerpo: vaya a emergencias.'))).toMatchObject({ uncovered: false, urgencyLost: false }); // prettier-ignore
    });

    it('AS-452 a line sending to emergencies is not carried by «Cuándo volver» alone (M-3; control: a control is)', () => {
      const urgent = 'Acuda a emergencias si tiene dolor de pecho';
      const control = 'Regrese mañana a control';
      expect(coverage(urgent, [], [sign('Vuelva si tiene dolor de pecho o vaya a emergencias.', 'emergencias si tiene dolor de pecho')]).urgencyLost).toBe(true); // prettier-ignore
      expect(coverage(control, [], [sign('Regrese mañana a control.', 'Regrese mañana a control')]).uncovered).toBe(false); // prettier-ignore
    });

    it('AS-449 a colloquial word of a receta line put back is named too (M-2)', () => {
      const receta = ['Regresar si hay sangre en la caca'];
      const backed = backedSheet(sheet({ warningSigns: [sign('Sangre.', 'sangre')] }), `## Signos de alarma de la receta\n${receta[0]}`, new Set(), 6, receta); // prettier-ignore

      expect(backed.text.warningSigns).toBe(receta[0]);
      expect(backed.colloquial).toEqual(['caca']);
      // Control: said with its formal word, the sign is carried.
      expect(backedSheet(sheet({ warningSigns: [sign('Sangre en las heces.', 'sangre en la caca')] }), `## Signos de alarma de la receta\n${receta[0]}`, new Set(), 6, receta)).toMatchObject({ addedSigns: 0, colloquial: [] }); // prettier-ignore
    });
  });

  it('AS-452 the other sections keep their cap, counted apart from what the barriers drop', () => {
    const many = Array.from({ length: 8 }, (_, at) => sign(`Haga ${'x'.repeat(at + 2)}.`, 'ardor al orinar')); // prettier-ignore

    const backed = backedSheet(sheet({ avoid: many }), SOURCE_TEXT, new Set(), 6, []); // prettier-ignore

    expect(backed.text.avoid.split('\n')).toHaveLength(6);
    expect(backed.beyond).toBe(2);
    expect(backed.dropped).toBe(0);
  });
});

/**
 * AS-558 (clinical review G1). With the dates moved back, a quote with a date
 * is found in the source; a sentence that says it in other words — a month, a
 * weekday, the day and month swapped — says only what its quote says.
 */
describe('AS-558 AS-413 a sentence says no day its quote does not say', () => {
  const source = '## Plan\nControl el 15/11/2026 en ayunas.'; // fecha-fija: dato del texto, no se compara con el reloj
  const quote = 'Control el 15/11/2026 en ayunas'; // fecha-fija: dato del texto

  it.each([
    'Regrese a control en enero.',
    'Regrese a control el lunes.',
    'Regrese a control el 11/15/2026.', // fecha-fija: dato del texto
    // Second clinical review: any other way of saying when, over a quote with a date.
    'Regrese a control en nov.',
    'Regrese a control mañana en ayunas.',
    'Regrese a control la próxima semana.',
    'Regrese a control en 15 días.',
    'Regrese a control en once días.',
    'Regrese a control el 15.',
    'Regrese a control en 2026.',
    'Regrese a control el 15/11/2026, en 15 días.', // fecha-fija: dato del texto
  ])('AS-558 «%s» is dropped', (text) => {
    expect(failedBarrier({ text, quote }, source, new Set())).toBe('figure');
  });

  it('AS-558 a sentence that leaves out the date its quote says is dropped too: the day is said once, whole', () => {
    expect(failedBarrier({ text: 'Regrese a control en ayunas.', quote }, source, new Set())).toBe('figure'); // prettier-ignore
  });

  it.each([
    'Regrese a control el 15/11/2026 en ayunas.', // fecha-fija: dato del texto
    'Vuelva a control el 15/11/2026.', // fecha-fija: dato del texto
  ])('AS-558 «%s» passes: what it says of the day is its quote’s', (text) => {
    expect(failedBarrier({ text, quote }, source, new Set())).toBeNull();
  });

  it('AS-558 a month its quote says, in words, passes', () => {
    const said = 'Control en enero';
    expect(failedBarrier({ text: 'Regrese a control en enero.', quote: said }, `## Plan\n${said}.`, new Set())).toBeNull(); // prettier-ignore
  });
});

/**
 * AS-558 (third clinical review). The rule of the whole date is for a date
 * with its day and month; a range or a scale of the quote still backs its
 * figures written in plain words: those are the warning signs.
 */
describe('AS-558 AS-413 a range or a scale is no date', () => {
  it.each([
    [
      'Fiebre que persiste más de 48-72 horas',
      'Acuda si la fiebre dura más de 48 a 72 horas.',
    ],
    ['Fiebre de 38-39 grados', 'Acuda si tiene fiebre de 38 a 39 grados.'],
    [
      'Lavado nasal 2-3 veces al día',
      'Haga lavados nasales 2 o 3 veces al día.',
    ],
    ['Dolor mayor a 7/10', 'Acuda si el dolor es mayor a 7 de 10.'],
  ])('AS-558 «%s» backs «%s»', (quote, text) => {
    expect(failedBarrier({ text, quote }, `## Plan\n${quote}.`, new Set())).toBeNull(); // prettier-ignore
  });
});

/**
 * AS-574 (D-324 b). The control date is the system's: a sentence of the
 * model's «Cuándo volver» that says a date, a month or a weekday goes, even
 * when its quote says it; the lines of the system go first.
 */
describe('AS-574 the control date of «Cuándo volver» is not the model’s', () => {
  const said = 'Control en enero';
  const source = `## Plan\n${said}. Control en 15 días.`;
  const line = 'Su próxima cita es el lunes 12/01/2026 a las 10:00.'; // fecha-fija: dato del texto

  it('AS-574 with the system’s line, a month its quote says is dropped from «Cuándo volver» and counted', () => {
    const backed = backedSheet(sheet({ returnWhen: [{ text: 'Regrese a control en enero.', quote: said }] }), source, new Set(), 6, [], [line]); // prettier-ignore
    expect(backed).toMatchObject({ dropped: 1, text: { returnWhen: line } });
  });

  it('AS-574 with the system’s line, a day in any other section is dropped too: one date on the paper (clinical review G2)', () => {
    const backed = backedSheet(sheet({ avoid: [{ text: 'Venga en ayunas en enero.', quote: said }] }), source, new Set(), 6, [], [line]); // prettier-ignore
    expect(backed).toMatchObject({ dropped: 1, text: { avoid: '', returnWhen: line } }); // prettier-ignore
  });

  it('AS-574 without a line of the system, the model’s sentence with its quote’s month stays, as before (clinical review G1)', () => {
    const backed = backedSheet(sheet({ returnWhen: [{ text: 'Regrese a control en enero.', quote: said }] }), source, new Set(), 6, [], []); // prettier-ignore
    expect(backed).toMatchObject({ dropped: 0, text: { returnWhen: 'Regrese a control en enero.' } }); // prettier-ignore
  });

  it('AS-574 a span without a day stays the model’s, after the system’s line (control)', () => {
    const backed = backedSheet(sheet({ returnWhen: [{ text: 'Regrese en 15 días.', quote: 'Control en 15 días' }] }), source, new Set(), 6, [], [line]); // prettier-ignore
    expect(backed).toMatchObject({ dropped: 0, text: { returnWhen: `${line}\nRegrese en 15 días.` } }); // prettier-ignore
  });

  it('AS-574 AS-414 a line of the Plan that names a medicine is not copied, and counts (clinical review I1)', () => {
    const plan =
      'Control en enero; mientras tanto amoxicilina 500 mg cada 8 horas.';
    const backed = backedSheet(sheet({}), source, new Set(['amoxicilina']), 6, [], [plan]); // prettier-ignore
    expect(backed).toMatchObject({ dropped: 1, text: { returnWhen: '' } });
  });

  it('AS-574 the system’s lines count in the section’s cap, first', () => {
    const plan = ['Control en enero.', 'Cita en febrero.', 'Retorno en marzo.'];
    const backed = backedSheet(sheet({ returnWhen: [{ text: 'Regrese en 15 días.', quote: 'Control en 15 días' }] }), source, new Set(), 3, [], plan); // prettier-ignore
    expect(backed).toMatchObject({ beyond: 1, text: { returnWhen: plan.join('\n') } }); // prettier-ignore
  });
});

describe('AS-574 second clinical review: what the system’s line drops', () => {
  const quote = 'si la fiebre persiste hasta el lunes acudir a emergencia';
  const source = `## Plan\n${quote}. No moje la herida hasta el martes.`;
  const line = 'Su próxima cita es el lunes 12/01/2026 a las 10:00.'; // fecha-fija: dato del texto

  it('AS-574 a warning sign with its term stays with the system’s line (G1)', () => {
    const backed = backedSheet(sheet({ warningSigns: [{ text: 'Fiebre que persiste hasta el lunes: vaya a emergencias.', quote }] }), source, new Set(), 6, [], [line]); // prettier-ignore
    expect(backed).toMatchObject({ dropped: 0, text: { warningSigns: 'Fiebre que persiste hasta el lunes: vaya a emergencias.' } }); // prettier-ignore
  });

  it('AS-574 home care with a day that is no coming back stays (I3); one that names the return goes (control)', () => {
    const care = { text: 'No moje la herida hasta el martes.', quote: 'No moje la herida hasta el martes' }; // prettier-ignore
    const back = { text: 'Regrese el martes.', quote: 'No moje la herida hasta el martes' }; // prettier-ignore
    const backed = backedSheet(sheet({ avoid: [care, back] }), source, new Set(), 6, [], [line]); // prettier-ignore
    expect(backed).toMatchObject({ dropped: 1, text: { avoid: 'No moje la herida hasta el martes.' } }); // prettier-ignore
  });
});
