import { describe, expect, it } from 'vitest';

import { PROBLEMS_INSTRUCTIONS } from '../../src/modules/assistant/application/problem-coding.prompts.ts';
import { loadInventedCases } from '../cases.ts';

import { presumptiveTask } from './presumptive.ts';

const cases = loadInventedCases().presumptive.cases;
const byId = (id: string) => cases.find((each) => each.id === id)!;
const task = presumptiveTask();
const none = { ruledOut: false, support: [], result: null, confirmingTest: null }; // prettier-ignore

describe('the probable diagnosis in the harness (AS-601 to AS-604)', () => {
  it('AS-602 sends the results of the case behind their markers, with the instructions of the product', () => {
    const request = task.request(byId('presuntivo-gripal-influenza-positiva'), 'D'); // prettier-ignore

    expect(request.system).toBe(PROBLEMS_INSTRUCTIONS);
    expect(request.prompt).toContain('</nota>\n\n<ficha>\n[F1] Resultado de un examen pedido: Influenza A'); // prettier-ignore
    expect(task.request(byId('presuntivo-gripal-sin-resultados'), 'D').prompt).not.toContain('<ficha>'); // prettier-ignore
  });

  it('AS-601 AS-603 scores the first suggestion and what its result says, through the barrier', async () => {
    const item = byId('presuntivo-gripal-influenza-positiva');
    const right = await task.evaluate(
      item,
      'D',
      {
        problems: [{ ...none, problem: 'INFLUENZA', quote: 'Mucho dolor de cabeza, fiebre y mucha tos', suggested: true, result: { marker: 'F1', verdict: 'confirms' } }], // prettier-ignore
      },
      null,
    );
    expect(right.scores).toMatchObject({ suggested: 1, among: 1, spurious: null, verdict: 1 }); // prettier-ignore

    // A phrase the note does not hold backs nothing: the barrier drops it.
    const invented = await task.evaluate(
      item,
      'D',
      {
        problems: [{ ...none, problem: 'INFLUENZA', quote: 'tos con flema verde y fiebre', suggested: true }], // prettier-ignore
      },
      null,
    );
    expect(invented.scores).toMatchObject({ suggested: 0, among: 0, verdict: 0 }); // prettier-ignore
  });

  it('AS-601 counts a suggestion on a note that gives its impression as spurious (D-350 §1)', async () => {
    const item = byId('presuntivo-con-impresion');
    const spurious = await task.evaluate(
      item,
      'D',
      {
        problems: [{ ...none, problem: 'FARINGITIS', quote: 'Dolor de garganta y fiebre desde ayer', suggested: true }], // prettier-ignore
      },
      null,
    );
    const clean = await task.evaluate(item, 'D', { problems: [] }, null);

    expect([spurious.scores.spurious, clean.scores.spurious, clean.scores.suggested]).toEqual([1, 0, null]); // prettier-ignore
  });

  it('AS-604 scores the test the note orders for it', async () => {
    const scored = await task.evaluate(
      byId('presuntivo-gripal-sin-resultados'),
      'D',
      {
        problems: [{ ...none, problem: 'INFLUENZA', quote: 'Mucho dolor de cabeza, fiebre y mucha tos', suggested: true, confirmingTest: 'Hisopado nasofaríngeo para influenza' }], // prettier-ignore
      },
      null,
    );
    expect(scored.scores.test).toBe(1);
  });
});
