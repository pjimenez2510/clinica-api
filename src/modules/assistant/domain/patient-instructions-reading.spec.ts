import { describe, expect, it } from 'vitest';

import {
  backedSheet,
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
    const backed = backedSheet(proposed, SOURCE, new Set(['ibuprofeno']), 6);

    expect(backed.text.avoid).toBe('Tome abundantes líquidos.');
    expect(backed.dropped).toBe(1);
  });

  it('AS-414 a medicine without figures is dropped by the CNMB barrier alone', () => {
    const backed = backedSheet(
      sheet({ avoid: [{ text: 'No tome ibuprofeno.', quote: 'reposo' }] }),
      SOURCE,
      new Set(['ibuprofeno']),
      6,
    );

    expect(backed).toEqual({
      text: { condition: '', avoid: '', warningSigns: '', returnWhen: '' },
      dropped: 1,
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

    expect(backedSheet(proposed, source, medicines, 6)).toMatchObject({ dropped: 1, text: { avoid: '' } }); // prettier-ignore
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
