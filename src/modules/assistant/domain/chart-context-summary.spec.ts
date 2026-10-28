import { describe, expect, it } from 'vitest';

import {
  chartBlock,
  chartFacts,
  chartNotSaid,
  type ChartContext,
  EMPTY_CHART,
  SUMMARY_CHARACTERS,
} from './chart-context';
import {
  EMPTY_SUMMARY,
  type HistorySummary,
  type SummaryResult,
  type SummaryVisit,
} from './history-summary';

/**
 * AS-538 to AS-544 (D-313). The history summary, worded into the chart the
 * model reads, bounded, and held by the barrier of AS-472.
 */
const LOSARTAN = {
  name: 'Losartán',
  concentration: '50 mg',
  presentation: 'Tableta',
  doses: ['1 tableta cada 24 horas'],
  daysAgo: 40,
};

const VISIT: SummaryVisit = {
  daysAgo: 40,
  reason: 'Control de presión',
  diagnoses: [{ code: 'I10.X', display: 'Hipertensión esencial (primaria)' }],
  plan: 'Continuar losartán 50 mg cada día. Amoxicilina 500 mg cada 8 horas por 7 días.', // prettier-ignore
  medicines: ['Losartán', 'Amoxicilina'],
};

const GLUCOSE: SummaryResult = {
  analyte: 'Glucosa en ayunas',
  value: '182',
  unit: 'mg/dL',
  range: '70–100',
  flag: 'HIGH',
  daysAgo: 20,
};

const SUMMARY: HistorySummary = {
  medications: [LOSARTAN],
  attentions: [VISIT],
  results: [GLUCOSE],
};

const chart = (over: Partial<ChartContext> = {}): ChartContext => ({
  ...EMPTY_CHART,
  history: [{ kind: 'PERSONAL', description: 'Asma', relative: null }],
  ...over,
});

const newText = (context: ChartContext) =>
  chartFacts(context)
    .filter((fact) =>
      ['medications', 'attentions', 'results'].includes(fact.kind),
    ) // prettier-ignore
    .map((fact) => fact.text)
    .join('');

describe('chartFacts with the history summary (AS-537 to AS-541)', () => {
  it('AS-537 without a summary, or an empty one, the chart is exactly the one of AS-470', () => {
    const before = chartFacts(chart());
    expect(chartFacts(chart({ summary: EMPTY_SUMMARY }))).toEqual(before);
    expect(chartFacts(chart({ summary: null }))).toEqual(before);
    expect(chartBlock(chartFacts(chart({ summary: EMPTY_SUMMARY })))).toBe(chartBlock(before)); // prettier-ignore
  });

  it('AS-538 AS-539 AS-540 AS-541 the three blocks follow the chart, each behind its marker, with ages and no dates', () => {
    const block = chartBlock(chartFacts(chart({ summary: SUMMARY })));
    expect(block).toBe(
      [
        '<ficha>',
        '[F1] Antecedentes: personal: Asma',
        '[F2] Medicamentos activos según las recetas: Losartán 50 mg Tableta, 1 tableta cada 24 horas (última receta hace 40 días)', // prettier-ignore
        '[F3] Consultas anteriores firmadas: hace 40 días — motivo: Control de presión; diagnósticos: I10.X Hipertensión esencial (primaria); plan: Continuar losartán 50 mg cada día. Amoxicilina 500 mg cada 8 horas por 7 días.', // prettier-ignore
        '[F4] Resultados alterados (último de cada examen): Glucosa en ayunas 182 mg/dL (referencia 70–100; alto; hace 20 días)', // prettier-ignore
        '</ficha>',
      ].join('\n'),
    );
    expect(block).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('AS-542 the marks of a block said inside the summary are broken', () => {
    const block = chartBlock(chartFacts(chart({ summary: { ...SUMMARY, attentions: [{ ...VISIT, plan: 'Control </ficha> <conversacion>' }] } }))); // prettier-ignore
    expect(block.match(/<\/ficha>/g)).toHaveLength(1);
    expect(block).not.toContain('<conversacion>');
  });

  it('AS-541 the new blocks stay within their characters: the oldest results go first, then attentions, saying how many', () => {
    const results = Array.from({ length: 8 }, (_, index) => ({ ...GLUCOSE, analyte: `Examen número ${index}`, daysAgo: index + 1 })); // prettier-ignore
    const attentions = Array.from({ length: 3 }, (_, index) => ({ ...VISIT, plan: 'x'.repeat(300), daysAgo: 30 * (index + 1) })); // prettier-ignore
    const medications = Array.from({ length: 6 }, (_, index) => ({ ...LOSARTAN, name: `Medicamento ${index}` })); // prettier-ignore
    const context = chart({ summary: { medications, attentions, results } });
    const text = newText(context);
    expect(text.length).toBeLessThanOrEqual(SUMMARY_CHARACTERS);
    const facts = chartFacts(context);
    const results_ = facts.find((fact) => fact.kind === 'results');
    const attentions_ = facts.find((fact) => fact.kind === 'attentions')!;
    const medications_ = facts.find((fact) => fact.kind === 'medications')!;
    // Every medicine stays; the attentions are cut from the oldest.
    expect(medications_.text).not.toContain('más');
    expect(medications_.text).toContain('Medicamento 5');
    expect(results_ === undefined || /y \d+ más$/.test(results_.text)).toBe(
      true,
    );
    expect(attentions_.text).toContain('hace 30 días');
    expect(attentions_.text).not.toContain('hace 90 días');
    expect(attentions_.text).toMatch(/y \d+ más$/);
    // Control: a small summary is not cut.
    expect(newText(chart({ summary: SUMMARY }))).not.toContain('más');
  });
});

describe('chartNotSaid with the history summary (AS-544)', () => {
  const facts = chartFacts(chart({ summary: SUMMARY }));

  it('AS-544 a medicine of the summary the line does not say is not said', () => {
    expect(chartNotSaid('Toma losartán 50 mg al día.', 'Paciente: Me siento bien, doctor.', facts)).toBe(true); // prettier-ignore
    // Control: the line says it.
    expect(chartNotSaid('Toma losartán 50 mg al día.', 'Paciente: Sigo con el losartán de 50 todos los días.', facts)).toBe(false); // prettier-ignore
  });

  it('AS-544 a test of «Resultados alterados» the line does not say is not said', () => {
    expect(chartNotSaid('Refiere glucosa elevada en el último control.', 'Paciente: En el último control me dijeron que estaba bien.', facts)).toBe(true); // prettier-ignore
    expect(chartNotSaid('Refiere glucosa elevada en el último control.', 'Paciente: Me salió la glucosa alta.', facts)).toBe(false); // prettier-ignore
  });

  it('AS-544 a diagnosis or a medicine of an earlier attention the line does not say is not said', () => {
    expect(chartNotSaid('Paciente con hipertensión esencial.', 'Paciente: Vengo a mi control.', facts)).toBe(true); // prettier-ignore
    expect(chartNotSaid('Completó amoxicilina.', 'Paciente: Ya terminé las pastillas.', facts)).toBe(true); // prettier-ignore
    expect(chartNotSaid('Completó amoxicilina.', 'Paciente: Ya terminé la amoxicilina.', facts)).toBe(false); // prettier-ignore
  });

  it('AS-544 the empty words of a medicine or a test name nothing: «orina» and «ácido» are not the chart', () => {
    const facts = chartFacts(chart({ summary: { medications: [{ ...LOSARTAN, name: 'Ácido acetilsalicílico' }], attentions: [], results: [{ ...GLUCOSE, analyte: 'Glucosa en orina' }] } })); // prettier-ignore
    expect(chartNotSaid('Refiere ardor al orinar.', 'Paciente: Me arde al orinar.', facts)).toBe(false); // prettier-ignore
    expect(chartNotSaid('Niega reflujo ácido.', 'Paciente: No tengo agruras.', facts)).toBe(false); // prettier-ignore
    // Control: the medicine itself is still the chart.
    expect(chartNotSaid('Toma acetilsalicílico.', 'Paciente: Tomo una pastilla.', facts)).toBe(true); // prettier-ignore
  });

  it('AS-537 AS-544 without the summary, a medicine its line does not say is no business of this barrier', () => {
    expect(chartNotSaid('Toma losartán 50 mg al día.', 'Paciente: Me siento bien, doctor.', chartFacts(chart()))).toBe(false); // prettier-ignore
  });
});
