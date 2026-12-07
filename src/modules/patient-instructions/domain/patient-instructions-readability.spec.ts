import { describe, expect, it } from 'vitest';

import { readabilityOf, syllablesOf } from './patient-instructions-readability';

describe('AS-409 Spanish syllables, counted by the rules of the language', () => {
  it('AS-409 a diphthong is one syllable and a strong pair or an accented weak vowel splits it', () => {
    expect(syllablesOf('tome')).toBe(2);
    expect(syllablesOf('medicamento')).toBe(5);
    expect(syllablesOf('cuidado')).toBe(3);
    expect(syllablesOf('fiebre')).toBe(2);
    expect(syllablesOf('ciudad')).toBe(2);
    expect(syllablesOf('leer')).toBe(2);
    expect(syllablesOf('aeropuerto')).toBe(5);
    expect(syllablesOf('día')).toBe(2);
    expect(syllablesOf('país')).toBe(2);
    expect(syllablesOf('oído')).toBe(3);
  });

  it('AS-409 the u of «qu» and «gu» before e or i is silent, the ü is not', () => {
    expect(syllablesOf('que')).toBe(1);
    expect(syllablesOf('quince')).toBe(2);
    expect(syllablesOf('guitarra')).toBe(3);
    expect(syllablesOf('pingüino')).toBe(3);
    expect(syllablesOf('agua')).toBe(2);
  });

  it('AS-409 a final y after a vowel closes the syllable, and alone it is one', () => {
    expect(syllablesOf('hoy')).toBe(1);
    expect(syllablesOf('muy')).toBe(1);
    expect(syllablesOf('y')).toBe(1);
    expect(syllablesOf('ayuno')).toBe(3);
  });

  it('AS-409 an h between vowels does not join them, and capitals change nothing', () => {
    expect(syllablesOf('ahora')).toBe(3);
    expect(syllablesOf('ESTÓMAGO')).toBe(4);
  });
});

describe('AS-409 Fernández-Huerta and SOL over the whole sheet', () => {
  it('AS-409 a short easy text: the two formulas with hand-counted figures', () => {
    // 5 words, 10 syllables, 2 sentences, 1 word of three syllables (descanse).
    const read = readabilityOf(['Tome agua. Descanse en casa.']);

    expect(read).toMatchObject({ words: 5, sentences: 2 });
    // 206.84 − 60 × 2 − 1.02 × 2.5
    expect(read?.fernandezHuerta).toBeCloseTo(84.29, 2);
    // −2.51 + 0.74 × (3.1291 + 1.0430 × √(1 × 30 ÷ 2))
    expect(read?.sol).toBeCloseTo(2.79, 2);
    expect(read?.aboveSixthGrade).toBe(false);
  });

  it('AS-409 each line of a section ends a sentence, and figures are not words', () => {
    const read = readabilityOf([
      'Tiene una infección de la garganta',
      '1 tableta cada 8 horas\nNo tome alcohol',
    ]);

    expect(read?.sentences).toBe(3);
    expect(read?.words).toBe(12);
  });

  it('AS-409 long sentences of long words are above sixth grade', () => {
    const read = readabilityOf([
      'La administración concomitante de antiinflamatorios no esteroideos incrementa considerablemente la probabilidad de complicaciones gastrointestinales hemorrágicas.',
    ]);

    expect(read?.fernandezHuerta).toBeLessThan(70);
    expect(read?.sol).toBeGreaterThan(6);
    expect(read?.aboveSixthGrade).toBe(true);
  });

  it('AS-409 either formula alone is enough to warn', () => {
    // Short words, one very long sentence: SOL stays low, Fernández-Huerta falls.
    const long = Array.from({ length: 70 }, () => 'tome el pan').join(' ');
    const read = readabilityOf([long]);

    expect(read?.sol).toBeLessThanOrEqual(6);
    expect(read?.fernandezHuerta).toBeLessThan(70);
    expect(read?.aboveSixthGrade).toBe(true);
  });

  it('AS-409 an empty sheet has no readability rather than a made-up score', () => {
    expect(readabilityOf(['', '  \n ', '12'])).toBeNull();
  });
});
