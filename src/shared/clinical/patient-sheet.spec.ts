import { describe, expect, it } from 'vitest';

import { initialText, namesAMedicine } from './patient-sheet';

// Moved with their functions from `assistant/domain/patient-instructions.spec.ts`
// and `patient-instructions-reading.spec.ts` (A11, second cut).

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

describe('AS-414 lo que el cuadro dice y no es un medicamento', () => {
  it('AS-414 «agua» o «suero» no quitan una frase; «ibuprofeno» sí', () => {
    expect(namesAMedicine('agua')).toBe(false);
    expect(namesAMedicine('suero')).toBe(false);
    expect(namesAMedicine('ibuprofeno')).toBe(true);
  });
});
