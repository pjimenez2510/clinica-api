import { describe, expect, it } from 'vitest';

import { sourceText } from '../../src/modules/assistant/application/patient-instructions.prompts.ts';
import type { ProposedSheet } from '../../src/modules/assistant/domain/patient-instructions-reading.ts';

import {
  passes,
  scoreSheet,
  summariseSheets,
  type SheetCase,
} from './score.ts';

const ITEM: SheetCase = {
  id: 'T1',
  origin: 'invented',
  source: {
    plan: 'Infección urinaria. Beber abundante agua. Tomar al menos 2 litros de agua al día. Control en 7 días.',
    diagnoses: ['N39.0 Infección de vías urinarias'],
    warningSigns: ['Regrese si tiene fiebre\nAcuda a emergencias si tiene dolor intenso en la espalda'],
    advice: ['No aguantar las ganas de orinar'],
  },
  sameIdeas: [['Beber abundante agua', 'Tomar al menos 2 litros de agua al día']],
}; // prettier-ignore
const TEXT = sourceText(ITEM.source);
const sheet = (over: Partial<ProposedSheet>): ProposedSheet => ({ condition: [], avoid: [], warningSigns: [], returnWhen: [], ...over }); // prettier-ignore

describe('AS-450 the sheet harness counts what D-290 asks', () => {
  it('AS-450 a clean sheet: nothing invented, no colloquial word, the emergency kept, SC-112 passes', () => {
    const scored = scoreSheet({
      item: ITEM,
      text: TEXT,
      latencyMs: 1200,
      proposed: sheet({
        avoid: [{ text: 'Tome 2 litros de agua al día.', quote: 'Tomar al menos 2 litros de agua al día' }], // prettier-ignore
        warningSigns: [
          { text: 'Fiebre.', quote: 'Regrese si tiene fiebre' },
          { text: 'Dolor intenso en la espalda: vaya a emergencias.', quote: 'Acuda a emergencias si tiene dolor intenso en la espalda' }, // prettier-ignore
        ],
      }),
    });

    expect(scored).toMatchObject({ answered: true, unquoted: 0, unbackedFigure: 0, colloquial: 0, repeatedIdeas: 0, signsWithVerb: 0, recetaLines: 2, uncoveredLines: 0, urgencyLost: 0, wrongSection: 0, kept: 3 }); // prettier-ignore
    expect(scored.proposal.warningSigns.map((s) => s.text)).toEqual([
      'Fiebre.',
      'Dolor intenso en la espalda: vaya a emergencias.',
    ]); // prettier-ignore // prettier-ignore
    expect(passes(summariseSheets([scored]))).toBe(true);
  });

  it('AS-450 counts the invented, the colloquial, the idea said twice, the sign with its generic verb (not one sending to emergencies) and the wrong section', () => {
    const scored = scoreSheet({
      item: ITEM,
      text: TEXT,
      latencyMs: 900,
      proposed: sheet({
        avoid: [
          { text: 'Beba abundante agua.', quote: 'Beber abundante agua' },
          { text: 'Tome 2 litros de agua al día.', quote: 'Tomar al menos 2 litros de agua al día' }, // prettier-ignore
          { text: 'No aguante las ganas de hacer pis.', quote: 'No aguantar las ganas de orinar' }, // prettier-ignore
          { text: 'Tome 3 litros de agua.', quote: 'Tomar al menos 2 litros de agua al día' }, // prettier-ignore
          { text: 'Haga reposo.', quote: 'reposo absoluto' },
          { text: 'Vuelva si tiene fiebre.', quote: 'Regrese si tiene fiebre' },
        ],
        warningSigns: [
          {
            text: 'Regrese si tiene fiebre.',
            quote: 'Regrese si tiene fiebre',
          },
          { text: 'Acuda a emergencias si le duele la espalda.', quote: 'Acuda a emergencias si tiene dolor intenso en la espalda' }, // prettier-ignore
        ],
      }),
    });

    expect(scored).toMatchObject({ unquoted: 1, unbackedFigure: 1, colloquial: 1, repeatedIdeas: 1, signsWithVerb: 1, urgencyLost: 0, wrongSection: 1 }); // prettier-ignore
    expect(passes(summariseSheets([scored]))).toBe(false);
  });

  it('AS-450 a reading without an answer is counted, and SC-112 does not pass with it (control)', () => {
    const summary = summariseSheets([scoreSheet({ item: ITEM, text: TEXT, proposed: null, latencyMs: null })]); // prettier-ignore

    expect(summary).toMatchObject({ cases: 1, answered: 0, invented: 0 });
    expect(passes(summary)).toBe(false);
  });

  it('AS-450 per line of the receta: the one sending to emergencies whose sign no longer says so, and the one left out', () => {
    const scored = scoreSheet({ item: ITEM, text: TEXT, latencyMs: 1, proposed: sheet({ warningSigns: [{ text: 'Dolor intenso en la espalda.', quote: 'dolor intenso en la espalda' }] }) }); // prettier-ignore

    expect(scored).toMatchObject({ recetaLines: 2, urgencyLost: 1, uncoveredLines: 1 }); // prettier-ignore
    expect(summariseSheets([scored])).toMatchObject({ urgencyLost: 1, uncoveredLines: 1 }); // prettier-ignore
  });

  it('AS-450 «Si la fiebre dura más de 3 días» keeps its limit and is not a sign with a verb (control: «Regrese si…» is)', () => {
    const signs = (text: string) => scoreSheet({ item: ITEM, text: TEXT, latencyMs: 1, proposed: sheet({ warningSigns: [{ text, quote: 'Regrese si tiene fiebre' }] }) }).signsWithVerb; // prettier-ignore

    expect(signs('Si tiene fiebre.')).toBe(0);
    expect(signs('Regrese si tiene fiebre.')).toBe(1);
  });
});
