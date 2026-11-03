import { describe, expect, it } from 'vitest';

import { clinicalDateOf } from '../../../shared/domain/clinic-time';

import { chartBlock, chartFacts, EMPTY_CHART } from './chart-context';
import type { HistoryResult } from './clinical-history';
import type { DiagnosisProposal } from './problem-coding';
import {
  confirmingTestOf,
  evidenceOf,
  orderResultsFor,
  RESULT_DAYS,
  RESULTS_READ,
  suggestedProblems,
  SUGGESTED_AT_MOST,
  suggestionsFor,
  withEvidence,
} from './presumptive-diagnosis';

/**
 * AS-601 to AS-604 (D-350). The probable diagnosis of a note that gives
 * none, and what the results of its tests say of it. Every case is invented.
 */
const SECTIONS = [
  { key: 'motivo', text: 'Mucho dolor de cabeza, fiebre y mucha tos.' },
  {
    key: 'enfermedad',
    text: 'Desde hace una semana cefalea, falta de aire y tos seca. Sin vómito.',
  },
  {
    key: 'plan',
    text: 'Biometría hemática. Hisopado para influenza o COVID. Prueba de dengue.',
  },
];
const NOTE = SECTIONS.map(({ text }) => text).join('\n');
const same = (text: string) => text;

const read = (named: { problem: string; support: string[] }[]) =>
  suggestedProblems({ named, cleared: NOTE, sections: SECTIONS, restore: same }); // prettier-ignore

const proposal = (over: Partial<DiagnosisProposal>): DiagnosisProposal => ({
  problem: 'CEFALEA',
  quote: 'Mucho dolor de cabeza, fiebre y mucha tos.',
  section: 'motivo',
  codes: ['R51.X'],
  candidates: [{ conceptId: 'c-r51', code: 'R51.X', display: 'Cefalea' }],
  demo: false,
  ...over,
});

describe('suggestedProblems (AS-601)', () => {
  it('AS-601 keeps a suggested diagnosis with the sentences of the note that back it', () => {
    const { kept, dropped } = read([
      { problem: 'INFLUENZA', support: ['dolor de cabeza, fiebre y mucha tos', 'falta de aire y tos seca'] }, // prettier-ignore
    ]);
    expect(dropped).toBe(0);
    expect(kept).toEqual([
      {
        problem: 'INFLUENZA',
        quote: 'Mucho dolor de cabeza, fiebre y mucha tos.',
        section: 'motivo',
        support: [
          { quote: 'Mucho dolor de cabeza, fiebre y mucha tos.', section: 'motivo' }, // prettier-ignore
          { quote: 'Desde hace una semana cefalea, falta de aire y tos seca.', section: 'enfermedad' }, // prettier-ignore
        ],
      },
    ]);
  });

  it('AS-601 drops, and counts, a suggestion with no phrase the note holds; a phrase it lacks or denies is left out', () => {
    const { kept, dropped } = read([
      { problem: 'NEUMONÍA', support: ['crepitantes en base derecha'] },
      {
        problem: 'DENGUE',
        support: ['vómito persistente', 'Prueba de dengue'],
      }, // «Sin vómito»: denied
    ]);
    expect(dropped).toBe(1);
    expect(kept.map(({ problem, support }) => [problem, support.length])).toEqual([['DENGUE', 1]]); // prettier-ignore
  });

  it('AS-601 (AS-558) drops a suggestion whose name carries a date', () => {
    expect(read([{ problem: 'GRIPE DEL 12/10', support: ['falta de aire y tos seca'] }]).kept).toEqual([]); // prettier-ignore
  });

  it(`AS-601 keeps ${SUGGESTED_AT_MOST} at most, in the model's order, and counts the rest`, () => {
    const many = ['INFLUENZA', 'COVID-19', 'DENGUE', 'RINOSINUSITIS'].map((problem) => ({ problem, support: ['falta de aire y tos seca'] })); // prettier-ignore
    const { kept, dropped } = read(many);
    expect(kept.map(({ problem }) => problem)).toEqual(['INFLUENZA', 'COVID-19', 'DENGUE']); // prettier-ignore
    expect(dropped).toBe(1);
  });
});

describe('suggestionsFor (AS-601, D-350 §1)', () => {
  const influenza = proposal({ problem: 'INFLUENZA', codes: ['J11.1'], candidates: [{ conceptId: 'c-j11', code: 'J11.1', display: 'Influenza con otras manifestaciones respiratorias' }], doubt: 'suggested', suggested: true }); // prettier-ignore

  it('AS-601 keeps the suggestions while the note only names symptoms', () => {
    expect(suggestionsFor([proposal({})], [influenza])).toEqual([influenza]);
  });

  it('AS-601 proposes no suggestion when the note names a diagnosis outside chapter XVIII (AS-297)', () => {
    const pharyngitis = proposal({ problem: 'FARINGITIS AGUDA', codes: ['J02.9'], candidates: [{ conceptId: 'c-j02', code: 'J02.9', display: 'Faringitis aguda, no especificada' }] }); // prettier-ignore
    expect(suggestionsFor([pharyngitis, proposal({})], [influenza])).toEqual([]); // prettier-ignore
  });

  it('AS-601 still suggests when the only diagnosis named is ruled out in the note (control)', () => {
    const ruledOut = proposal({ problem: 'NEUMONÍA', codes: [], candidates: [], withdrawn: true }); // prettier-ignore
    expect(suggestionsFor([ruledOut], [influenza])).toEqual([influenza]);
  });

  it('AS-601 drops a suggestion that is itself a symptom code', () => {
    expect(suggestionsFor([], [proposal({ problem: 'FIEBRE', doubt: 'suggested', suggested: true })])).toEqual([]); // prettier-ignore
  });
});

const NOW = new Date();
const DAY = 86_400_000;
const today = clinicalDateOf(NOW);
const result = (over: Partial<HistoryResult>): HistoryResult => ({
  id: '1',
  orderId: 'o-1',
  encounterId: 'enc-1',
  analyteConceptId: null,
  analyteDisplay: 'Influenza A, antígeno',
  valueNumeric: null,
  valueText: 'Positivo',
  valueCode: null,
  unit: null,
  referenceLow: null,
  referenceHigh: null,
  referenceText: 'Negativo',
  criticalLow: null,
  criticalHigh: null,
  abnormalFlag: null,
  observedAt: new Date(NOW.getTime() - DAY / 4),
  corrected: false,
  fromMergedChart: false,
  ...over,
});

describe('orderResultsFor (AS-602)', () => {
  it(`AS-602 sends the attention's results first, then those of the last ${RESULT_DAYS} days, newest first`, () => {
    const results = orderResultsFor({
      results: [
        result({ id: '3', encounterId: 'enc-0', analyteDisplay: 'Hemoglobina', valueText: null, valueNumeric: 10.1, unit: 'g/dL', referenceLow: 12, referenceHigh: 16, referenceText: null, abnormalFlag: 'LOW', observedAt: new Date(NOW.getTime() - 3 * DAY) }), // prettier-ignore
        result({ id: '2' }),
        result({ id: '1', encounterId: 'enc-0', analyteDisplay: 'Glucosa', observedAt: new Date(NOW.getTime() - (RESULT_DAYS + 1) * DAY) }), // prettier-ignore
      ],
      encounterId: 'enc-1',
      today,
    });
    expect(results).toEqual([
      { analyte: 'Influenza A, antígeno', value: 'Positivo', unit: null, range: 'Negativo', flag: null, daysAgo: 0, thisAttention: true }, // prettier-ignore
      { analyte: 'Hemoglobina', value: '10.1', unit: 'g/dL', range: '12–16', flag: 'LOW', daysAgo: 3, thisAttention: false }, // prettier-ignore
    ]);
  });

  it(`AS-602 sends ${RESULTS_READ} at most, and none without a value`, () => {
    const many = Array.from({ length: RESULTS_READ + 3 }, (_, at) => result({ id: String(at) })); // prettier-ignore
    expect(orderResultsFor({ results: many, encounterId: 'enc-1', today })).toHaveLength(RESULTS_READ); // prettier-ignore
    expect(orderResultsFor({ results: [result({ valueText: ' ' })], encounterId: 'enc-1', today })).toEqual([]); // prettier-ignore
  });

  it('AS-602 puts each result behind its own marker of the chart, and nothing without them (AS-475)', () => {
    const facts = chartFacts({
      ...EMPTY_CHART,
      diagnoses: [{ code: 'J45.9', display: 'Asma, no especificada', times: 2 }], // prettier-ignore
      orderResults: [
        { analyte: 'Influenza A, antígeno', value: 'Positivo', unit: null, range: 'Negativo', flag: null, daysAgo: 0, thisAttention: true }, // prettier-ignore
        { analyte: 'Hemoglobina', value: '10.1', unit: 'g/dL', range: '12–16', flag: 'LOW', daysAgo: 3, thisAttention: false }, // prettier-ignore
      ],
    });
    expect(chartBlock(facts)).toBe(
      [
        '<ficha>',
        '[F1] Diagnósticos anteriores: J45.9 Asma, no especificada (en 2 atenciones)', // prettier-ignore
        '[F2] Resultado de un examen pedido: Influenza A, antígeno Positivo (referencia Negativo; de esta atención)', // prettier-ignore
        '[F3] Resultado de un examen pedido: Hemoglobina 10.1 g/dL (referencia 12–16; bajo; hace 3 días)', // prettier-ignore
        '</ficha>',
      ].join('\n'),
    );
    const without = chartFacts({ ...EMPTY_CHART, diagnoses: [{ code: 'J45.9', display: 'Asma, no especificada', times: 2 }] }); // prettier-ignore
    expect(chartFacts({ ...EMPTY_CHART, diagnoses: [{ code: 'J45.9', display: 'Asma, no especificada', times: 2 }], orderResults: [] })).toEqual(without); // prettier-ignore
  });
});

describe('evidenceOf and withEvidence (AS-603)', () => {
  const facts = chartFacts({
    ...EMPTY_CHART,
    diagnoses: [{ code: 'J45.9', display: 'Asma, no especificada', times: 2 }], // prettier-ignore
    orderResults: [{ analyte: 'Influenza A, antígeno', value: 'Positivo', unit: null, range: 'Negativo', flag: null, daysAgo: 0, thisAttention: true }], // prettier-ignore
  });

  it("AS-603 keeps the result's line and the verdict when the marker is a result's", () => {
    expect(evidenceOf({ marker: 'F2', verdict: 'confirms' }, facts)).toEqual({ line: 'Influenza A, antígeno Positivo (referencia Negativo; de esta atención)', verdict: 'confirms' }); // prettier-ignore
    expect(evidenceOf({ marker: '[F2]', verdict: 'against' }, facts)?.verdict).toBe('against'); // prettier-ignore
    expect(evidenceOf({ marker: 'F2, F1', verdict: 'confirms' }, facts)?.verdict).toBe('confirms'); // prettier-ignore
  });

  it("AS-603 ignores a marker that is not a result's, or none", () => {
    expect(evidenceOf({ marker: 'F1', verdict: 'confirms' }, facts)).toBeNull(); // prettier-ignore
    expect(evidenceOf({ marker: 'F9', verdict: 'confirms' }, facts)).toBeNull(); // prettier-ignore
    expect(evidenceOf(null, facts)).toBeNull();
  });

  it('AS-603 proposes «definitivo» only with a result that confirms it', () => {
    const confirmed = withEvidence(proposal({ doubt: 'suggested', suggested: true }), { line: 'x', verdict: 'confirms' }); // prettier-ignore
    expect([confirmed.certainty, confirmed.doubt]).toEqual(['DEFINITIVE', 'suggested']); // prettier-ignore
    expect(withEvidence(proposal({}), null).certainty).toBe('PRESUMPTIVE');
  });

  it('AS-603 leaves a diagnosis a result does not back in ámbar, never ruled out (D-350 §4)', () => {
    const against = withEvidence(proposal({}), { line: 'x', verdict: 'against' }); // prettier-ignore
    expect([against.certainty, against.doubt, against.withdrawn ?? false]).toEqual(['PRESUMPTIVE', 'against-result', false]); // prettier-ignore
    expect(withEvidence(proposal({ doubt: 'suggested' }), { line: 'x', verdict: 'against' }).doubt).toBe('suggested'); // prettier-ignore
  });
});

describe('confirmingTestOf (AS-604)', () => {
  const ordered = ['Influenza A y B, antígeno', 'Biometría hemática'];

  it('AS-604 keeps a test the note orders, with the sentence of the note', () => {
    expect(confirmingTestOf('hisopado para influenza', SECTIONS, ordered)).toBe('Hisopado para influenza o COVID.'); // prettier-ignore
  });

  it('AS-604 keeps a test the note writes in one word', () => {
    const urine = [{ key: 'plan', text: 'Elemental y microscópico de orina. Urocultivo.' }]; // prettier-ignore
    expect(confirmingTestOf('Urocultivo', urine, [])).toBe('Urocultivo.');
  });

  it("AS-604 keeps a test of the attention's orders, by its name", () => {
    expect(confirmingTestOf('influenza a y b, antigeno', SECTIONS, ordered)).toBe('Influenza A y B, antígeno'); // prettier-ignore
  });

  it('AS-604 keeps nothing the note does not order', () => {
    expect(confirmingTestOf('PCR para SARS-CoV-2', SECTIONS, ordered)).toBeNull(); // prettier-ignore
    expect(confirmingTestOf(null, SECTIONS, ordered)).toBeNull();
    expect(confirmingTestOf('tos', SECTIONS, ordered)).toBeNull();
  });
});
