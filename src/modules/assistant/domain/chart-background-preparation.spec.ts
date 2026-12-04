import { describe, expect, it } from 'vitest';

import {
  currentChartReadings,
  speakerAt,
  withPreparation,
  type ChartProposalView,
} from './chart-background';

/** AS-623 to AS-626. The preparation's reading of the chart, beside the consultation's. */

const at = (minutes: number) => new Date(minutes * 60_000);

const stored = (
  id: string,
  aiRunId: string,
  proposedAt: Date,
  proposal: Record<string, unknown>,
) => ({
  id,
  aiRunId,
  proposedAt,
  kind: proposal.kind as string,
  status: 'PROPOSED' as const,
  proposal,
});

const allergyView = (
  id: string,
  substance: string,
  overrides: Partial<ChartProposalView> = {},
): ChartProposalView =>
  ({
    id,
    kind: 'chart-allergy',
    text: `Alergia a ${substance}`,
    substance,
    reaction: null,
    fromMs: 0,
    toMs: 1000,
    quote: substance,
    conflict: null,
    alreadyAs: null,
    doubt: null,
    withdrawn: false,
    registrable: true,
    ...overrides,
  }) as ChartProposalView;

const noAllergyView = (id: string): ChartProposalView => ({
  id,
  kind: 'chart-no-allergy',
  text: 'Sin alergias conocidas',
  fromMs: 0,
  toMs: 1000,
  quote: 'No',
  conflict: null,
  alreadyAs: null,
  doubt: null,
  withdrawn: false,
  registrable: true,
});

describe('AS-623 cada escucha tiene su lectura vigente', () => {
  it('AS-623 una lectura de la preparación sustituye a la anterior de la preparación y no a la de la consulta', () => {
    const readings = currentChartReadings([
      stored('c1', 'run-consultation', at(1), { kind: 'chart-history' }),
      stored('p1', 'run-prep-1', at(2), { kind: 'chart-history', scope: 'PREPARATION' }), // prettier-ignore
      stored('p2', 'run-prep-2', at(3), { kind: 'chart-history', scope: 'PREPARATION' }), // prettier-ignore
    ]);

    expect(readings.map((each) => each.id).sort()).toEqual(['c1', 'p2']);
  });

  it('AS-623 y una de la consulta no sustituye a la de la preparación', () => {
    const readings = currentChartReadings([
      stored('p1', 'run-prep', at(1), { kind: 'chart-history', scope: 'PREPARATION' }), // prettier-ignore
      stored('c1', 'run-c1', at(2), { kind: 'chart-history' }),
      stored('c2', 'run-c2', at(3), { kind: 'chart-history' }),
    ]);

    expect(readings.map((each) => each.id).sort()).toEqual(['c2', 'p1']);
  });
});

describe('AS-624 quién dijo la línea', () => {
  const transcript = [
    { startMs: 0, endMs: 2000, speaker: 'PROFESSIONAL' as const },
    { startMs: 2000, endMs: 5000, speaker: 'PATIENT' as const },
    { startMs: 5000, endMs: 6000 },
  ];

  it('AS-624 es el de la línea donde empieza la propuesta', () => {
    expect(speakerAt({ fromMs: 2500, toMs: 3000 }, transcript)).toBe('PATIENT');
    expect(speakerAt({ fromMs: 0, toMs: 900 }, transcript)).toBe(
      'PROFESSIONAL',
    );
  });

  it('AS-624 y nadie cuando la línea no lo sabe o ya no está', () => {
    expect(speakerAt({ fromMs: 5500, toMs: 5800 }, transcript)).toBeNull();
    expect(speakerAt({ fromMs: 9000, toMs: 9500 }, transcript)).toBeNull();
  });
});

describe('AS-626 Antecedentes con lo dicho en la preparación', () => {
  it('AS-626 lo que las dos proponen igual se ve una vez, el de la consulta', () => {
    const shown = withPreparation(
      [allergyView('c1', 'Penicilina')],
      [allergyView('p1', 'penicilina'), allergyView('p2', 'Látex')],
    );

    expect(shown.map((each) => each.id)).toEqual(['c1', 'p2']);
  });

  it('AS-626 una afirmada en la preparación no se oculta tras la misma negada en la consulta', () => {
    const shown = withPreparation(
      [
        allergyView('c1', 'Penicilina', {
          withdrawn: true,
          registrable: false,
        }),
      ],
      [allergyView('p1', 'Penicilina')],
    );

    expect(shown.map((each) => each.id)).toEqual(['c1', 'p1']);
  });

  it('AS-626 ni tras la misma con otra reacción', () => {
    const shown = withPreparation(
      [allergyView('c1', 'Sulfas', { reaction: 'Ronchas' })],
      [allergyView('p1', 'Sulfas', { reaction: 'Anafilaxia' })],
    );

    expect(shown.map((each) => each.id)).toEqual(['c1', 'p1']);
  });

  it('AS-626 una alergia dicha en la preparación oculta «sin alergias» de la consulta (P5)', () => {
    expect(
      withPreparation([noAllergyView('c1')], [allergyView('p1', 'Látex')]).map((each) => each.id), // prettier-ignore
    ).toEqual(['p1']);
    // Control: una negada no la oculta.
    expect(
      withPreparation(
        [noAllergyView('c1')],
        [allergyView('p1', 'Látex', { withdrawn: true })],
      ).map((each) => each.id),
    ).toEqual(['c1', 'p1']);
  });
});

describe('AS-676 al juntar, se queda la duda más fuerte (D-427 B)', () => {
  it('AS-676 «sin alergias» con duda en la preparación sigue en ámbar aunque la consulta la proponga sin duda', () => {
    const shown = withPreparation(
      [noAllergyView('c1')],
      [{ ...noAllergyView('p1'), doubt: 'unheard' }],
    );

    expect(shown.map((each) => [each.id, each.doubt])).toEqual([
      ['c1', 'unheard'],
    ]);
  });

  it('AS-676 controles: sin duda en ninguna no hay ámbar; solo la de la consulta se conserva', () => {
    expect(
      withPreparation([noAllergyView('c1')], [noAllergyView('p1')]).map((each) => each.doubt), // prettier-ignore
    ).toEqual([null]);
    expect(
      withPreparation(
        [{ ...noAllergyView('c1'), doubt: 'unheard' }],
        [noAllergyView('p1')],
      ).map((each) => each.doubt),
    ).toEqual(['unheard']);
  });

  it('AS-676 con dudas distintas gana unheard; sin unheard, la de la consulta', () => {
    expect(
      withPreparation(
        [allergyView('c1', 'Látex', { doubt: 'renamed' })],
        [allergyView('p1', 'látex', { doubt: 'unheard' })],
      ).map((each) => [each.id, each.doubt]),
    ).toEqual([['c1', 'unheard']]);
    expect(
      withPreparation(
        [allergyView('c1', 'Látex', { doubt: 'renamed' })],
        [allergyView('p1', 'látex', { doubt: 'not-stated' })],
      ).map((each) => each.doubt),
    ).toEqual(['renamed']);
  });
});

describe('AS-650 quién dijo la línea, con los bordes que mueve C6', () => {
  it('AS-650 es el de la línea que más se solapa, no el de la que contiene el inicio', () => {
    // C6 movió el inicio de la respuesta de 37 560 a 38 440 ms.
    const afterC6 = [
      { startMs: 15_970, endMs: 38_440, speaker: 'PROFESSIONAL' as const },
      { startMs: 38_440, endMs: 44_800, speaker: 'PATIENT' as const },
    ];
    expect(speakerAt({ fromMs: 37_560, toMs: 45_000 }, afterC6)).toBe(
      'PATIENT',
    );
  });
});
