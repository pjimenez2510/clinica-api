import { describe, expect, it } from 'vitest';

import { referredSentences, saysReferred } from './referred-reading';

describe('AS-514 a reading of another moment or another place', () => {
  it.each([
    'Temperatura en la casa treinta y nueve.',
    'En su casa le salió ciento cincuenta.',
    'Anoche tuvo treinta y nueve.',
    'Ayer la presión estaba en ciento sesenta sobre cien.',
    'La vez pasada pesaba setenta y cuatro.',
    'La última vez tenía noventa.',
    'En la farmacia le salió noventa y dos de oxígeno.',
    'El otro día tuvo fiebre de treinta y ocho.',
    'Hace dos días tuvo treinta y nueve.',
    'Hace un rato estaba en treinta y ocho.',
    'Refiere temperatura de treinta y nueve.',
    'Dice que tuvo treinta y nueve.',
    'En el control anterior pesaba ochenta.',
  ])('AS-514 «%s» says another moment or place', (sentence) => {
    expect(saysReferred(sentence)).toBe(true);
  });

  it.each([
    'Temperatura treinta y seis y medio.',
    'Pulso ochenta.',
    'Respire normal.',
    'Antes de nada, la presión: ciento veinte con ochenta.',
    'Tenía treinta y nueve.',
    'Hace frío, temperatura treinta y seis.',
    'Hemoglobina 22.5, se lo midió de pie, desde hace 3 días.',
  ])('AS-514 control: «%s» is of now', (sentence) => {
    expect(saysReferred(sentence)).toBe(false);
  });

  it('AS-514 the next sentence of the same person places the value: «Tenía treinta y nueve. Eso fue anoche.»', () => {
    expect(
      referredSentences(['Tenía treinta y nueve.', 'Eso fue anoche.']),
    ).toEqual([true, true]);
    expect(
      referredSentences(['Temperatura treinta y nueve.', 'Hace dos días.']),
    ).toEqual([true, true]);
  });

  it('AS-514 control: a next sentence with its own number, a question or a «no» places nothing before it', () => {
    expect(
      referredSentences(['Pulso ochenta.', 'Ayer tuvo fiebre de treinta y nueve.']), // prettier-ignore
    ).toEqual([false, true]);
    expect(
      referredSentences(['Temperatura treinta y seis y medio.', '¿Ha tenido fiebre en la casa?']), // prettier-ignore
    ).toEqual([false, true]);
    expect(
      referredSentences(['Temperatura treinta y seis.', 'No fue en la casa.']),
    ).toEqual([false, true]);
  });

  it('AS-514 control: how long a complaint lasts places nothing: «Pulso ochenta. Me duele la garganta desde ayer.»', () => {
    expect(
      referredSentences(['Pulso ochenta.', 'Me duele la garganta desde ayer.']),
    ).toEqual([false, false]);
  });

  it('AS-514 control: the next sentence of another person places nothing', () => {
    expect(
      referredSentences(['Temperatura treinta y nueve.', 'Eso fue anoche.'], () => false), // prettier-ignore
    ).toEqual([false, true]);
  });
});

describe('AS-514 revisión clínica', () => {
  it.each([
    'Hace rato tenía temperatura treinta y nueve.',
    'Hace como dos horas tuvo temperatura de treinta y nueve.',
    'Hace unas dos horas tuvo temperatura de treinta y nueve.',
    'Hace media hora tuvo temperatura de treinta y nueve.',
    'Esta mañana tenía treinta y nueve.',
    'El lunes le salió ciento sesenta.',
    'En el seguro le tomaron ciento cincuenta.',
    'En emergencia le salió treinta y nueve.',
    'Frecuencia cardiaca fetal ciento cuarenta.',
  ])('AS-514 G2 «%s» says another moment, place or person', (sentence) => {
    expect(saysReferred(sentence)).toBe(true);
  });

  it.each([
    'Saturación noventa y cuatro según el oxímetro.',
    'El monitor reporta saturación de noventa y cuatro.',
  ])('AS-514 I2 control: «%s» is what the instrument says now', (sentence) => {
    expect(saysReferred(sentence)).toBe(false);
  });

  it('AS-514 G1 a number alone after a sentence of the house is of the house: «Temperatura en la casa. Treinta y nueve.»', () => {
    expect(referredSentences(['Temperatura en la casa.', 'Treinta y nueve.'])).toEqual([true, true]); // prettier-ignore
    expect(referredSentences(['En la casa le tomaron la temperatura.', 'Treinta y nueve.'])).toEqual([true, true]); // prettier-ignore
    // Whoever says it: the number alone is read as the sentence before's.
    expect(referredSentences(['Temperatura en la casa.', 'Treinta y nueve.'], () => false)).toEqual([true, true]); // prettier-ignore
    // Control: a sentence naming its sign stands on its own.
    expect(referredSentences(['En la casa tuvo fiebre.', 'Temperatura treinta y seis y medio.'])).toEqual([true, false]); // prettier-ignore
  });

  it.each([
    ['Presión ciento veinte sobre ochenta.', 'Refiere dolor de cabeza.'],
    ['Temperatura treinta y seis y medio.', 'Ayer tuvo fiebre alta.'],
    ['Saturación noventa y cinco.', 'Viene del subcentro.'],
  ])(
    'AS-514 I1 control: «%s» stays; «%s» speaks of something else',
    (measured, next) => {
      expect(referredSentences([measured, next])).toEqual([false, true]);
    },
  );

  it.each(['Eso fue anoche.', 'Fue en la casa.', 'En la casa.', 'Anoche.', 'Eso fue anoche, me dice.', 'Se la tomaron en la farmacia.'])(
    'AS-514 «%s» only places the sentence before it',
    (next) => {
      expect(referredSentences(['Temperatura treinta y nueve.', next])).toEqual([true, true]);
    },
  ); // prettier-ignore
});
