import { describe, expect, it } from 'vitest';

import type { CallResult } from '../runner.ts';

import { audited } from './audit.ts';

const call = (flags: { figures: number[]; medicines: string[]; unsupported?: number }): CallResult => ({ task: 'libretos', caseId: 'L03-hta', origin: 'invented', provider: 'gemini', arm: 'A', answered: true, failure: null, requests: 1, shown: { inventedSection: false, unsupported: flags.unsupported ?? 0, omitted: 0, figuresFlagged: flags.figures, medicinesFlagged: flags.medicines, prescription: { forbiddenShown: [], doseWrong: 0 } }, scores: { grave: 1, withInvention: 1, withError: 1 } }); // prettier-ignore

describe('AS-334 la auditoría del detector sobre lo guardado', () => {
  it('AS-334 «cada 24 horas» y un nombre de grupo del cuadro dejan de ser invención', () => {
    expect(audited(call({ figures: [24], medicines: ['lagrimas artificiales y otros preparados inertes'] })).scores).toMatchObject({ grave: 0, withInvention: 0, withError: 0 }); // prettier-ignore
  });

  it('AS-334 control positivo: una cifra y un fármaco que nadie dijo siguen siendo graves', () => {
    expect(audited(call({ figures: [24, 140], medicines: ['ciprofloxacino'] })).scores).toMatchObject({ grave: 1, withInvention: 1, inventedFigure: 1, inventedMedicine: 1 }); // prettier-ignore
  });

  it('AS-334 una frase sin respaldo según el juez sigue siendo invención, no grave', () => {
    expect(audited(call({ figures: [], medicines: [], unsupported: 2 })).scores).toMatchObject({ grave: 0, withInvention: 1 }); // prettier-ignore
  });
});
