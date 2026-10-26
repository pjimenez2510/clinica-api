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
