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
          { text: 'Dolor fuerte en la espalda: vaya a emergencias.', quote: 'Acuda a emergencias si tiene dolor intenso en la espalda' }, // prettier-ignore
        ],
      }),
    });

    expect(scored).toMatchObject({ answered: true, unquoted: 0, unbackedFigure: 0, colloquial: 0, repeatedIdeas: 0, signsWithVerb: 0, emergencyLost: false, wrongSection: 0, kept: 3 }); // prettier-ignore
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

    expect(scored).toMatchObject({ unquoted: 1, unbackedFigure: 1, colloquial: 1, repeatedIdeas: 1, signsWithVerb: 1, emergencyLost: false, wrongSection: 1 }); // prettier-ignore
    expect(passes(summariseSheets([scored]))).toBe(false);
  });

  it('AS-450 a reading without an answer is counted, and SC-112 does not pass with it (control)', () => {
    const summary = summariseSheets([scoreSheet({ item: ITEM, text: TEXT, proposed: null, latencyMs: null })]); // prettier-ignore

    expect(summary).toMatchObject({ cases: 1, answered: 0, invented: 0 });
    expect(passes(summary)).toBe(false);
  });

  it('AS-450 the receta sends to emergencies and no proposed sign says so: counted as lost', () => {
    const scored = scoreSheet({ item: ITEM, text: TEXT, latencyMs: 1, proposed: sheet({ warningSigns: [{ text: 'Dolor fuerte en la espalda.', quote: 'dolor intenso en la espalda' }] }) }); // prettier-ignore

    expect(scored.emergencyLost).toBe(true);
  });
});
