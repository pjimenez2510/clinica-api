import { describe, expect, it } from 'vitest';

import {
  backedChart,
  currentChartReading,
  sentenceOf,
  shownChart,
  type ChartAnswer,
  type StoredChartProposal,
  heldAlready,
  type ChartProposal,
} from './chart-background';
import {
  conversationOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';

/** The libreto's lines, as the recogniser would give them. */
const LINES: TranscriptLine[] = [
  { startMs: 0, endMs: 4_000, text: '¿Es alérgica a algún medicamento?' },
  { startMs: 4_500, endMs: 7_000, text: 'No, que yo sepa, a ninguno.' },
  { startMs: 7_500, endMs: 11_000, text: '¿Alguna enfermedad que tenga usted o su familia?' }, // prettier-ignore
  { startMs: 11_500, endMs: 14_000, text: 'Yo no. Mi mamá es hipertensa.' },
  { startMs: 14_500, endMs: 18_000, text: 'Soy alérgica a la amoxicilina, me da ronchas.' }, // prettier-ignore
];
const { markers } = conversationOf(LINES);
const same = (text: string) => text;

function answer(overrides: Partial<ChartAnswer> = {}): ChartAnswer {
  return { noKnownAllergies: null, allergies: [], history: [], ...overrides };
}

describe('what the conversation said of the chart (AS-260, AS-262)', () => {
  it('AS-260 the libreto: «sin alergias conocidas» and «Hipertensión arterial · Madre», each with the stretch of its line', () => {
    const { kept, dropped } = backedChart({
      answer: answer({
        noKnownAllergies: { source: 'L2' },
        history: [{ kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', source: 'L4' }], // prettier-ignore
      }),
      markers,
      restore: same,
    });

    expect(dropped).toBe(0);
    expect(kept).toEqual([
      // AS-389. A bare answer's stretch starts at the question it answers.
      { kind: 'chart-no-allergy', text: 'Sin alergias conocidas', fromMs: 0, toMs: 7_000 }, // prettier-ignore
      { kind: 'chart-history', text: 'Hipertensión arterial · Madre', history: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', fromMs: 11_500, toMs: 14_000 }, // prettier-ignore
    ]);
  });

  it('AS-262 an allergy whose substance its line names is kept; one its line does not name is dropped and counted', () => {
    const { kept, dropped } = backedChart({
      answer: answer({
        allergies: [
          { substance: 'Amoxicilina', reaction: 'ronchas', source: 'L5' },
          { substance: 'Penicilina', reaction: null, source: 'L5' },
          { substance: 'Látex', reaction: null, source: 'L9' },
        ],
      }),
      markers,
      restore: same,
    });

    expect(kept).toEqual([
      { kind: 'chart-allergy', text: 'Amoxicilina · ronchas', substance: 'Amoxicilina', reaction: 'ronchas', fromMs: 14_500, toMs: 18_000 }, // prettier-ignore
    ]);
    expect(dropped).toBe(2);
  });

  it('AS-262 a family entry needs a relative of the list said with the disease; a question backs nothing', () => {
    const { kept, dropped } = backedChart({
      answer: answer({
        history: [
          { kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Padre', source: 'L4' }, // prettier-ignore
          { kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Vecina', source: 'L4' }, // prettier-ignore
          { kind: 'FAMILY', description: 'Hipertensión arterial', relative: null, source: 'L4' }, // prettier-ignore
          { kind: 'PERSONAL', description: 'Asma', relative: null, source: 'L3' }, // prettier-ignore
        ],
      }),
      markers,
      restore: same,
    });

    // AS-497. The father and the relative-less one, named in their line, are in ámbar now; the neighbour and the question stay dropped.
    const { doubtful } = backedChart({ answer: answer({ history: [{ kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Padre', source: 'L4' }, { kind: 'FAMILY', description: 'Hipertensión arterial', relative: null, source: 'L4' }] }), markers, restore: same }); // prettier-ignore
    expect(dropped).toBe(2);
    expect(doubtful.map((each) => [each.text, each.doubt])).toEqual([['Hipertensión arterial · Padre', 'relative-not-said'], ['Hipertensión arterial', 'relative-unknown']]); // prettier-ignore
    expect(kept).toEqual([]);
  });

  it('AS-262 (review G1, I2) what is asked, denied or not said is no record; what is stated is', () => {
    const talk: TranscriptLine[] = [
      { startMs: 0, endMs: 1, text: '¿Es alérgico a la penicilina?' },
      { startMs: 2, endMs: 3, text: 'No.' },
      { startMs: 4, endMs: 5, text: 'Me duele la garganta desde ayer.' },
      { startMs: 6, endMs: 7, text: 'Mi mamá me trajo. Yo tengo asma desde niña.' }, // prettier-ignore
      { startMs: 8, endMs: 9, text: 'No soy alérgico a nada. Mi papá no es diabético.' }, // prettier-ignore
    ];
    const { markers: talked } = conversationOf(talk);
    const { kept } = backedChart({
      answer: answer({
        noKnownAllergies: { source: 'L3' },
        allergies: [{ substance: 'Penicilina', reaction: null, source: 'L1' }],
        history: [
          { kind: 'FAMILY', description: 'Diabetes mellitus', relative: 'Madre', source: 'L4' }, // prettier-ignore
          { kind: 'FAMILY', description: 'Diabetes mellitus', relative: 'Padre', source: 'L5' }, // prettier-ignore
          { kind: 'PERSONAL', description: 'Asma', relative: null, source: 'L4' }, // prettier-ignore
        ],
      }),
      markers: talked,
      restore: same,
    });
    expect(kept.map((each) => each.text)).toEqual(['Asma']);

    const denied = backedChart({ answer: answer({ noKnownAllergies: { source: 'L5' } }), markers: talked, restore: same }); // prettier-ignore
    expect(denied.kept.map((each) => each.text)).toEqual(['Sin alergias conocidas']); // prettier-ignore
    // AS-389 (revisión clínica G1). With a «pero» in the line, the physician records it.
    const butLine = conversationOf([{ startMs: 0, endMs: 1, text: 'No soy alérgico a nada, pero mi papá no es diabético.' }]).markers; // prettier-ignore
    expect(backedChart({ answer: answer({ noKnownAllergies: { source: 'L1' } }), markers: butLine, restore: same }).kept).toEqual([]); // prettier-ignore
  });

  it('AS-262 «sin alergias» beside an allergy of the same reading is no proposal; with no line, neither', () => {
    const both = backedChart({
      answer: answer({
        noKnownAllergies: { source: 'L2' },
        allergies: [{ substance: 'amoxicilina', reaction: null, source: 'L5' }],
      }),
      markers,
      restore: same,
    });
    expect(both.kept.map((each) => each.kind)).toEqual(['chart-allergy']);
    expect(both.dropped).toBe(1);

    const unbacked = backedChart({ answer: answer({ noKnownAllergies: { source: null } }), markers, restore: same }); // prettier-ignore
    // AS-497. With no line, nothing to show: still dropped.
    expect(unbacked).toEqual({ kept: [], doubtful: [], withdrawn: [], dropped: 1 }); // prettier-ignore
  });

  it('AS-262 the pseudonymizer’s markers are put back, and an entry said twice is proposed once', () => {
    const { kept } = backedChart({
      answer: answer({
        allergies: [
          { substance: 'amoxicilina', reaction: '[PERSONA_1] dice ronchas', source: 'L5' }, // prettier-ignore
          { substance: 'Amoxicilina', reaction: null, source: 'L5' },
        ],
      }),
      markers,
      restore: (text) => text.replace('[PERSONA_1]', 'Lucía'),
    });

    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ reaction: 'Lucía dice ronchas' });
  });
});

describe('what Antecedentes shows (AS-263, AS-264)', () => {
  const stored = (id: string, proposal: Record<string, unknown>, status: StoredChartProposal['status'] = 'PROPOSED'): StoredChartProposal => ({ id, status, proposal }); // prettier-ignore
  const proposals = [
    stored('s-1', { kind: 'chart-no-allergy', text: 'Sin alergias conocidas', fromMs: 4_500, toMs: 7_000 }), // prettier-ignore
    stored('s-2', { kind: 'chart-allergy', text: 'Amoxicilina · ronchas', substance: 'Amoxicilina', reaction: 'ronchas', fromMs: 14_500, toMs: 18_000 }), // prettier-ignore
    stored('s-3', { kind: 'chart-history', text: 'Hipertensión arterial · Madre', history: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', fromMs: 11_500, toMs: 14_000 }), // prettier-ignore
  ];
  const empty = { allergies: [], absence: false, history: [] };

  it('AS-263 on an empty chart every proposal shows, with the line read again from the transcript', () => {
    const shown = shownChart([proposals[0]!, proposals[2]!], [], empty, LINES);

    expect(shown.map((each) => [each.id, each.quote, each.conflict])).toEqual([
      ['s-1', 'No, que yo sepa, a ninguno.', null],
      ['s-3', 'Mi mamá es hipertensa.', null],
    ]);
  });

  it('AS-264 (review G1) beside an allergy said and undecided, «sin alergias» is never offered', () => {
    expect(shownChart(proposals, [], empty, LINES).map((each) => each.id)).toEqual(['s-2', 's-3']); // prettier-ignore
  });

  it('AS-263 (review G1) an allergy of an earlier reading still undecided stays when a later reading missed it', () => {
    const at = (ms: number) => new Date(ms);
    const stored = [
      { ...proposals[1]!, aiRunId: 'run-1', proposedAt: at(1), kind: 'chart-allergy' }, // prettier-ignore
      { ...proposals[0]!, id: 's-4', aiRunId: 'run-2', proposedAt: at(2), kind: 'chart-no-allergy' }, // prettier-ignore
    ];

    const current = currentChartReading(stored);

    expect(current.map((each) => each.id)).toEqual(['s-4', 's-2']);
    expect(shownChart(current, [], empty, LINES).map((each) => each.id)).toEqual(['s-2']); // prettier-ignore
  });

  it('AS-263 what the chart already has is not proposed again; nor what was discarded, in a later reading', () => {
    const chart = {
      allergies: ['AMOXICILINA'],
      absence: false,
      history: [{ kind: 'FAMILY' as const, description: 'hipertensión arterial', relative: 'Madre' }], // prettier-ignore
    };
    expect(shownChart(proposals, [], chart, LINES).map((each) => each.id)).toEqual(['s-1']); // prettier-ignore
    expect(shownChart(proposals, ['Sin alergias conocidas'], empty, LINES).map((each) => each.id)).toEqual(['s-2', 's-3']); // prettier-ignore
    expect(shownChart(proposals, [], { ...empty, absence: true }, LINES).map((each) => each.id)).toEqual(['s-2', 's-3']); // prettier-ignore
  });

  it('AS-292 a history entry the chart has in other words shows what the chart says, not as new', () => {
    const own = stored('s-5', { kind: 'chart-history', text: 'Hipertensión arterial', history: 'PERSONAL', description: 'Hipertensión arterial', relative: null, fromMs: 11_500, toMs: 14_000 }); // prettier-ignore
    const chart = {
      ...empty,
      history: [
        {
          kind: 'PERSONAL' as const,
          description: 'HIPERTENSO',
          relative: null,
        },
        {
          kind: 'FAMILY' as const,
          description: 'DIABETES 4',
          relative: 'MADRE',
        },
      ],
    };
    const diabetes = stored('s-6', { kind: 'chart-history', text: 'Diabetes mellitus · Madre', history: 'FAMILY', description: 'Diabetes mellitus', relative: 'Madre', fromMs: 11_500, toMs: 14_000 }); // prettier-ignore

    const shown = shownChart([own, diabetes, proposals[2]!], [], chart, LINES);

    expect(shown.map((each) => [each.id, each.alreadyAs])).toEqual([
      ['s-5', 'HIPERTENSO'],
      ['s-6', 'DIABETES 4 · MADRE'],
      // Positive control: the mother's hypertension is not the patient's own.
      ['s-3', null],
    ]);
  });

  it('AS-510 what was accepted in this attention is not proposed again, though recorded with changes', () => {
    const accepted = [
      { kind: 'chart-no-allergy' as const, text: 'Sin alergias conocidas', fromMs: 0, toMs: 1 }, // prettier-ignore
      { kind: 'chart-history' as const, text: 'Hipertensión arterial · Madre', history: 'FAMILY' as const, description: 'Hipertensión arterial', relative: 'Madre', fromMs: 0, toMs: 1 }, // prettier-ignore
    ];
    const chart = { ...empty, accepted };
    // The chart says it otherwise («HTA»): the proposal is known by its own words.
    expect(shownChart([proposals[0]!, proposals[2]!], [], chart, LINES)).toEqual([]); // prettier-ignore
    // Positive control: another relative's is still offered.
    const father = stored('s-10', { kind: 'chart-history', text: 'Hipertensión arterial · Padre', history: 'FAMILY', description: 'Hipertensión arterial', relative: 'Padre', fromMs: 11_500, toMs: 14_000 }); // prettier-ignore
    expect(shownChart([father], [], chart, LINES).map((each) => each.id)).toEqual(['s-10']); // prettier-ignore
  });

  it('AS-510 heldAlready: what a reading should not write again', () => {
    const allergy = proposals[1]!.proposal as unknown as ChartProposal;
    const none = proposals[0]!.proposal as unknown as ChartProposal;
    const history = proposals[2]!.proposal as unknown as ChartProposal;
    expect(heldAlready(allergy, { ...empty, allergies: ['AMOXICILINA'] })).toBe(true); // prettier-ignore
    expect(heldAlready(none, { ...empty, absence: true })).toBe(true);
    expect(heldAlready(history, { ...empty, history: [{ kind: 'FAMILY', description: 'HIPERTENSIÓN ARTERIAL', relative: 'MADRE' }] })).toBe(true); // prettier-ignore
    // An allergy is weighed against the chart alone (revisión clínica M1).
    expect(heldAlready(allergy, { ...empty, accepted: [allergy] })).toBe(false);
    expect(heldAlready(history, { ...empty, accepted: [history] })).toBe(true);
    // Positive control: an empty chart holds none of them.
    expect([allergy, none, history].map((each) => heldAlready(each, empty))).toEqual([false, false, false]); // prettier-ignore
  });

  it('AS-292 another disease that only shares a root with the chart is offered to register (revisión G1)', () => {
    const entry = (kind: 'PERSONAL' | 'FAMILY', description: string, relative: string | null = null) => ({ kind, description, relative }); // prettier-ignore
    const chart = { ...empty, history: [entry('PERSONAL', 'Hipertensión arterial'), entry('FAMILY', 'Cáncer de pulmón', 'Madre'), entry('PERSONAL', 'Diabetes mellitus tipo 2')] }; // prettier-ignore
    const said = (id: string, description: string, history: 'PERSONAL' | 'FAMILY', relative: string | null = null) => stored(id, { kind: 'chart-history', text: description, history, description, relative, fromMs: 11_500, toMs: 14_000 }); // prettier-ignore

    const shown = shownChart([said('s-7', 'Hipertiroidismo', 'PERSONAL'), said('s-8', 'Cáncer de mama', 'FAMILY', 'Madre'), said('s-9', 'Diabetes gestacional', 'PERSONAL')], [], chart, LINES); // prettier-ignore

    expect(shown.map((each) => [each.id, each.alreadyAs])).toEqual([['s-7', null], ['s-8', null], ['s-9', null]]); // prettier-ignore
  });

  it('AS-510 (revisión G1) only the same words are held: another letter, number or qualifier is another disease', () => {
    const said = (description: string, relative: string | null = null): ChartProposal => ({ kind: 'chart-history', text: description, history: relative ? 'FAMILY' : 'PERSONAL', description, relative, fromMs: 0, toMs: 1 }); // prettier-ignore
    const entry = (description: string, relative: string | null = null) => ({ kind: relative ? ('FAMILY' as const) : ('PERSONAL' as const), description, relative }); // prettier-ignore
    const pairs: [string, string, string | null][] = [
      ['Hepatitis B', 'Hepatitis C', null],
      ['Diabetes mellitus tipo 1', 'Diabetes mellitus tipo 2', 'Padre'],
      ['Insuficiencia renal aguda', 'Insuficiencia renal crónica', null],
      [
        'Enfermedad renal crónica estadio 3',
        'Enfermedad renal crónica estadio 5',
        null,
      ],
    ];
    for (const [recorded, spoken, relative] of pairs) {
      expect(heldAlready(said(spoken, relative), { ...empty, history: [entry(recorded, relative)] })).toBe(false); // prettier-ignore
      expect(heldAlready(said(spoken, relative), { ...empty, accepted: [said(recorded, relative)] })).toBe(false); // prettier-ignore
      // Positive control: the same words are held.
      expect(heldAlready(said(spoken, relative), { ...empty, history: [entry(spoken.toUpperCase(), relative)] })).toBe(true); // prettier-ignore
    }
  });

  it('AS-264 with an active allergy on the chart, «sin alergias» shows its conflict and is never offered as is', () => {
    const chart = { allergies: ['Penicilina'], absence: false, history: [] };

    const [none] = shownChart(proposals.slice(0, 1), [], chart, LINES);

    expect(none).toMatchObject({ id: 's-1', conflict: 'active-allergy' });
  });

  it('AS-263 a decided proposal, or one whose line the transcript no longer has, is not shown', () => {
    const decided = [stored('s-9', { kind: 'chart-history', text: 'Asma', history: 'PERSONAL', description: 'Asma', relative: null, fromMs: 7_500, toMs: 11_000 }, 'ACCEPTED')]; // prettier-ignore
    expect(shownChart(decided, [], empty, LINES)).toEqual([]);
    expect(shownChart(proposals, [], empty, [])).toEqual([]);
  });
});

describe('the sentence that says it (AS-261)', () => {
  const stretch =
    'algo para el dolor? Paracetamol de 500, cada 8 horas. ¿Es alérgica a algún medicamento? No, que yo sepa, a ninguno. ¿Alguna enfermedad que te';

  it('AS-261 a stretch of 20 s is cut to the sentence that says the proposal', () => {
    expect(sentenceOf({ kind: 'chart-no-allergy', text: 'Sin alergias conocidas', fromMs: 0, toMs: 1 }, stretch)).toBe('¿Es alérgica a algún medicamento? No, que yo sepa, a ninguno.'); // prettier-ignore
    expect(sentenceOf({ kind: 'chart-history', text: 'x', history: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', fromMs: 0, toMs: 1 }, 'usted o su familia. Yo no. Mi mamá es hipertensa. Vamos a revisarla.')).toBe('Mi mamá es hipertensa.'); // prettier-ignore
  });

  it('AS-261 an unpunctuated stretch is cut to the words around what says it', () => {
    const plain = 'usted o su familia yo no mi mamá es hipertensa vamos a revisarla abra la boca la faringe está enrojecida con placas blancas'; // prettier-ignore
    expect(sentenceOf({ kind: 'chart-history', text: 'x', history: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', fromMs: 0, toMs: 1 }, plain)).toBe('…o su familia yo no mi mamá es hipertensa vamos a revisarla…'); // prettier-ignore
  });

  it('AS-261 with nothing that says it, the whole stretch', () => {
    const plain = 'el paciente dice que todo está bien';
    expect(sentenceOf({ kind: 'chart-history', text: 'x', history: 'PERSONAL', description: 'Asma', relative: null, fromMs: 0, toMs: 1 }, plain)).toBe(plain); // prettier-ignore
  });
});

/** A conversation of the libretos, line by line: markers L1, L2… */
function reading(texts: string[], answered: Partial<ChartAnswer>) {
  const lines = texts.map((text, at) => ({ startMs: at * 5_000, endMs: at * 5_000 + 4_000, text })); // prettier-ignore
  return backedChart({ answer: answer(answered), markers: conversationOf(lines).markers, restore: same }); // prettier-ignore
}

describe('AS-389 «sin alergias» answered with a bare «No.» to the question about allergies', () => {
  it('AS-389 the bare answers of the libretos back it when the line before asks about allergies', () => {
    for (const [question, reply] of [
      ['¿Alergias a medicamentos?', 'No.'], // L12, L18
      ['¿Es alérgico a algún medicamento?', 'No, a ninguno.'], // L02
      ['¿Es alérgica a algo?', 'No, ninguna, doctora.'],
      ['¿Alergias?', 'No.'], // L19
      ['¿Alergias?', 'No tengo.'], // L21
      ['¿Alergias?', 'Ninguna.'], // L25
      ['¿Alergias?', 'No que sepamos.'], // L23
      [
        '¿Toma algo? ¿Alergias?',
        'Tomo paracetamol cuando me duele. Alergias, no.',
      ], // L09
      [
        '¿Toma algún medicamento? ¿Alergias?',
        'Terminé un antibiótico para una muela la semana pasada. Alergias no.',
      ], // L17
    ] as const) {
      const { kept } = reading([question, reply], { noKnownAllergies: { source: 'L2' } }); // prettier-ignore
      expect(kept.map((each) => each.kind), `${question} ${reply}`).toEqual(['chart-no-allergy']); // prettier-ignore
    }
  });

  it('AS-389 a bare «No.» to another question backs nothing; nor one that also states an allergy', () => {
    // AS-497. Not backed, it is seen in ámbar and never registrable.
    expect(reading(['¿Toma algún medicamento?', 'No.'], { noKnownAllergies: { source: 'L2' } })).toMatchObject({ kept: [], doubtful: [{ doubt: 'unbacked', registrable: false }], dropped: 0 }); // prettier-ignore
    expect(reading(['¿Le duele al orinar?', 'Ninguna molestia.'], { noKnownAllergies: { source: 'L2' } }).kept).toEqual([]); // prettier-ignore
    expect(reading(['¿Alergias?', 'No. Bueno, soy alérgica a la penicilina.'], { noKnownAllergies: { source: 'L2' } }).kept).toEqual([]); // prettier-ignore
    // The question itself is no answer.
    expect(reading(['¿Alergias?', 'No.'], { noKnownAllergies: { source: 'L1' } }).kept).toEqual([]); // prettier-ignore
  });
});

describe('AS-390 a history entry backed by any word of its name', () => {
  const family = (description: string, relative: string) => ({ history: [{ kind: 'FAMILY' as const, description, relative, source: 'L2' }] }); // prettier-ignore

  it('AS-390 the libretos: an infarct, two diabetics, an asthmatic and a rhinitis of the family', () => {
    expect(reading(['¿Alguien en su familia con problemas del corazón?', 'Mi papá murió de un infarto a los 60 años.'], family('Infarto agudo de miocardio', 'Padre')).kept).toMatchObject([{ text: 'Infarto agudo de miocardio · Padre' }]); // prettier-ignore
    const l04 = reading(['¿Su familia tiene diabetes?', 'Mi mamá era diabética, y mi hermana también.'], { history: [{ kind: 'FAMILY', description: 'Diabetes mellitus', relative: 'Madre', source: 'L2' }, { kind: 'FAMILY', description: 'Diabetes mellitus', relative: 'Hermana', source: 'L2' }] }); // prettier-ignore
    expect(l04.kept.map((each) => each.text)).toEqual(['Diabetes mellitus · Madre', 'Diabetes mellitus · Hermana']); // prettier-ignore
    expect(reading(['¿Alguien más en su familia con asma?', 'Mi mamá también es asmática.'], family('Asma bronquial', 'Madre')).kept).toHaveLength(1); // prettier-ignore
    expect(reading(['¿Alguien en su familia con alergias?', 'Mi papá tiene rinitis también.'], family('Rinitis alérgica', 'Padre')).kept).toHaveLength(1); // prettier-ignore
  });

  it('AS-390 the denial and the relative in the same sentence are still required', () => {
    expect(reading(['¿Diabetes en la familia?', 'Nadie en mi familia es diabético.'], family('Diabetes mellitus', 'Madre')).kept).toEqual([]); // prettier-ignore
    expect(reading(['¿Y su papá?', 'Mi papá no es diabético.'], family('Diabetes mellitus', 'Padre')).kept).toEqual([]); // prettier-ignore
    expect(reading(['¿Su familia?', 'Mi mamá está bien. Yo tuve un infarto.'], family('Infarto agudo de miocardio', 'Madre')).kept).toEqual([]); // prettier-ignore
    // A short word of the name («de», «tipo») says nothing.
    expect(reading(['¿Su familia?', 'Mi papá es de la costa.'], family('Cáncer de próstata', 'Padre')).kept).toEqual([]); // prettier-ignore
  });
});

describe('AS-389 AS-390 (revisión clínica G1 a G4): what must not pass', () => {
  const none = (texts: string[], source = `L${texts.length}`) => reading(texts, { noKnownAllergies: { source } }).kept; // prettier-ignore

  it('AS-389 G1: «alergia… no» that is no denial of every allergy backs nothing', () => {
    for (const line of [
      'Tengo una alergia, no sé a qué.',
      'Alergias no a medicamentos, pero sí a los mariscos.',
      'Alergias no, pero el ibuprofeno me hincha los labios.',
      'Alergia no sé, nunca me hicieron pruebas.',
      'La alergia no se me quita desde marzo.',
    ]) expect(none([line], 'L1'), line).toEqual([]); // prettier-ignore
    // Controls: the bare sentence alone, and «ninguna alergia» in its own words (as on main).
    for (const line of ['No tengo ninguna alergia.', 'Ninguna alergia, doctora.', 'No, ninguna alergia.']) expect(none([line], 'L1'), line).toHaveLength(1); // prettier-ignore
    expect(none(['¿Alergias?', 'Que yo sepa, ninguna.'])).toHaveLength(1);
    expect(none(['Tomo paracetamol cuando me duele. Alergias, no.'], 'L1')).toHaveLength(1); // prettier-ignore
  });

  it('AS-389 G2: a «No.» to a question about one substance, to another question, or followed by an allergy backs nothing', () => {
    expect(none(['¿Es alérgico a la penicilina?', 'No.'])).toEqual([]);
    expect(none(['¿Es alérgica a algo? ¿Fuma?', 'No.'])).toEqual([]);
    expect(none(['¿La alergia le empeora en la noche?', 'No.'])).toEqual([]);
    expect(none(['¿Alergias?', 'No.', 'Bueno, la penicilina me dio ronchas.'], 'L2')).toEqual([]); // prettier-ignore
    expect(none(['¿Alergias?', 'No. Bueno, la penicilina me dio ronchas.'])).toEqual([]); // prettier-ignore
    expect(none(['¿Alergias? ¿Y fuma?', 'No.'])).toEqual([]);
    expect(none(['¿Alguna otra alergia aparte de la penicilina?', 'No.'])).toEqual([]); // prettier-ignore
    expect(none(['Tengo tos. ¿Alergias?', '¿Toma algún medicamento? No.'])).toEqual([]); // prettier-ignore
    expect(none(['¿Será alergia, doctora?', 'No.'])).toEqual([]);
    // The recogniser's real line (f04-asistente-ajustes): question and answer in one, among other talk.
    expect(none(['algo para el dolor? Paracetamol de 500, cada 8 horas, pero se me pasa un rato y vuelve. ¿Tiene dolor de oído, le cuesta respirar o tiene manchas en la piel? No, nada de eso. ¿Es alérgica a algún medicamento? No, que yo sepa, a ninguno. ¿Alguna enfermedad que te'], 'L1')).toHaveLength(1); // prettier-ignore
    expect(none(['¿Le duele? No, nada de eso. ¿Es alérgica a la penicilina? No.'], 'L1')).toEqual([]); // prettier-ignore
    // Control: the general question answered alone.
    expect(none(['¿Es alérgica a algún medicamento?', 'No.', 'Abra la boca.'], 'L2')).toHaveLength(1); // prettier-ignore
  });

  it('AS-389 the quote of a bare answer carries the question it answers', () => {
    const said = '¿Alergias a medicamentos? No.';
    const [proposal] = none(['¿Alergias a medicamentos?', 'No.']);
    expect(sentenceOf(proposal!, said)).toBe('¿Alergias a medicamentos? No.');
  });

  const history = (line: string, description: string, kind: 'PERSONAL' | 'FAMILY', relative: string | null) => reading(['¿Antecedentes?', line], { history: [{ kind, description, relative, source: 'L2' }] }).kept; // prettier-ignore

  it('AS-390 G3: another disease, another organ, or a relative’s disease as the patient’s, is no history', () => {
    expect(history('Mi mamá tiene diabetes.', 'Cáncer de mama', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(history('Mi papá tuvo cáncer de pulmón.', 'Cáncer de próstata', 'FAMILY', 'Padre')).toEqual([]); // prettier-ignore
    expect(history('Mi mamá tiene hipertiroidismo.', 'Hipertensión arterial', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(history('Mi papá tuvo un infarto cerebral.', 'Infarto agudo de miocardio', 'FAMILY', 'Padre')).toEqual([]); // prettier-ignore
    expect(history('Mi papá murió en un accidente de tránsito.', 'Accidente cerebrovascular', 'FAMILY', 'Padre')).toEqual([]); // prettier-ignore
    expect(history('Mi papá está enfermo de la próstata.', 'Enfermedad renal crónica', 'FAMILY', 'Padre')).toEqual([]); // prettier-ignore
    expect(history('Mi papá murió de un infarto a los 60 años.', 'Infarto agudo de miocardio', 'PERSONAL', null)).toEqual([]); // prettier-ignore
    expect(history('Yo no, pero mi mamá sí es diabética.', 'Diabetes mellitus', 'PERSONAL', null)).toEqual([]); // prettier-ignore
    expect(history('Tengo presión alta.', 'Presión arterial baja', 'PERSONAL', null)).toEqual([]); // prettier-ignore
    // Controls: what was said, with its organ when the name needs one.
    expect(history('Mi mamá tuvo cáncer de mama.', 'Cáncer de mama', 'FAMILY', 'Madre')).toHaveLength(1); // prettier-ignore
    expect(history('Mi papá tuvo un infarto al corazón.', 'Infarto agudo de miocardio', 'FAMILY', 'Padre')).toHaveLength(1); // prettier-ignore
    expect(history('Soy hipertenso, tomo enalapril de 10.', 'Hipertensión arterial', 'PERSONAL', null)).toHaveLength(1); // prettier-ignore
  });

  it('AS-390 G4: a disease denied anywhere before it in its clause is no history', () => {
    expect(history('Mi mamá nunca ha tenido problemas de diabetes.', 'Diabetes mellitus', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(history('Ni mi mamá ni mi papá son diabéticos.', 'Diabetes mellitus', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(history('Mi mamá no tiene ni presión ni diabetes.', 'Diabetes mellitus', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    // Control: a «no» of another clause does not deny it.
    expect(history('No, pero mi mamá es diabética.', 'Diabetes mellitus', 'FAMILY', 'Madre')).toHaveLength(1); // prettier-ignore
  });
});

describe('AS-389 AS-390 (revisión clínica, segunda ronda)', () => {
  const read = (texts: string[], answered: Partial<ChartAnswer>) => reading(texts, answered).kept.map((each) => each.text); // prettier-ignore
  const sub = (substance: string, source = 'L1') => ({ substance, reaction: null, source }); // prettier-ignore

  it('AS-389 G-A G-C: an allergy said with «no tengo alergias» stays, and «sin alergias» does not', () => {
    expect(read(['No tengo alergias, solo a la penicilina.'], { noKnownAllergies: { source: 'L1' }, allergies: [sub('Penicilina')] })).toEqual(['Penicilina']); // prettier-ignore
    expect(read(['No tengo alergias, salvo al ibuprofeno.'], { noKnownAllergies: { source: 'L1' }, allergies: [sub('Ibuprofeno')] })).toEqual(['Ibuprofeno']); // prettier-ignore
    expect(read(['No soy alérgica, solo me cae mal el ibuprofeno.'], { noKnownAllergies: { source: 'L1' } })).toEqual([]); // prettier-ignore
    expect(read(['No tengo alergia a medicamentos, a los mariscos sí.'], { noKnownAllergies: { source: 'L1' } })).toEqual([]); // prettier-ignore
    expect(read(['No soy alérgico a la penicilina.'], { noKnownAllergies: { source: 'L1' } })).toEqual([]); // prettier-ignore
    // Control: the denial of every allergy.
    expect(read(['No soy alérgica a nada.'], { noKnownAllergies: { source: 'L1' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
  });

  it('AS-389 G-B: what follows, even after another question, can take it back', () => {
    expect(read(['¿Alergias? No. ¿Y a la penicilina? Sí, a esa sí.'], { noKnownAllergies: { source: 'L1' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Alergias?', 'No.', '¿Seguro? Bueno, la amoxicilina me brotó.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Es alérgica a algún medicamento?', 'No.', 'Ah, ¿y la presión?', 'Es que con la penicilina me salen ronchas.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Alergias? No. Ah no, espere, sí, a la penicilina.'], { noKnownAllergies: { source: 'L1' } })).toEqual([]); // prettier-ignore
  });

  it('AS-389 I-D: the general question as it is asked, and talk of other things after it, still back it', () => {
    for (const question of ['¿Alergia a alguna medicina?', '¿Es alérgica a medicinas?', '¿Le han dicho que es alérgica a algo?', '¿Algún tipo de alergia?', '¿Y alergias, señora?', '¿Algún medicamento le da alergia?']) // prettier-ignore
      expect(read([question, 'No.'], { noKnownAllergies: { source: 'L2' } }), question).toEqual(['Sin alergias conocidas']); // prettier-ignore
    expect(read(['No tengo alergias. Me duele la cabeza y me da mareo.'], { noKnownAllergies: { source: 'L1' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
    expect(read(['No soy alérgica a nada.', 'Me duele aquí, pero solo cuando camino.'], { noKnownAllergies: { source: 'L1' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
  });

  it('AS-389 I-A: the quote is the answer to the allergy question, not to another', () => {
    const [proposal] = reading(['¿Tiene fiebre? No. ¿Es alérgica a algún medicamento? No.'], { noKnownAllergies: { source: 'L1' } }).kept; // prettier-ignore
    expect(sentenceOf(proposal!, '¿Tiene fiebre? No. ¿Es alérgica a algún medicamento? No.')).toBe('¿Es alérgica a algún medicamento? No.'); // prettier-ignore
  });

  const entry = (line: string, description: string, kind: 'PERSONAL' | 'FAMILY', relative: string | null) => read(['¿Antecedentes?', line], { history: [{ kind, description, relative, source: 'L2' }] }); // prettier-ignore

  it('AS-390 G-D I-B: the relative of its own clause, not the «mama» of a name, nor one denied after', () => {
    expect(entry('Mi tía tuvo cáncer de mama.', 'Cáncer de mama', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(entry('Mi abuela tuvo cáncer de mama.', 'Cáncer de mama', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(entry('Yo tuve cáncer de mama.', 'Cáncer de mama', 'PERSONAL', null)).toEqual(['Cáncer de mama']); // prettier-ignore
    expect(entry('Mi mamá tiene diabetes y mi papá hipertensión.', 'Hipertensión arterial', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(entry('Mi papá es hipertenso, mi mamá no.', 'Hipertensión arterial', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    expect(entry('Diabetes no tiene mi mamá.', 'Diabetes mellitus', 'FAMILY', 'Madre')).toEqual([]); // prettier-ignore
    // The recogniser's real line (f04-asistente-ajustes): the patient's own «yo no» is not the mother's.
    expect(entry('usted o su familia yo no mi mamá es hipertensa vamos a revisarla abra la boca', 'Hipertensión arterial', 'FAMILY', 'Madre')).toEqual(['Hipertensión arterial · Madre']); // prettier-ignore
    // Controls: L04, and its relative of the same clause.
    expect(entry('Mi mamá era diabética, y mi hermana también.', 'Diabetes mellitus', 'FAMILY', 'Hermana')).toEqual(['Diabetes mellitus · Hermana']); // prettier-ignore
    expect(entry('Mi mamá tiene diabetes y mi papá hipertensión.', 'Hipertensión arterial', 'FAMILY', 'Padre')).toEqual(['Hipertensión arterial · Padre']); // prettier-ignore
  });

  it('AS-390 I-C I-E: someone else’s, or a disease not affirmed, is no personal history; one controlled is', () => {
    for (const line of ['Mi esposo es diabético.', 'Mi prima es diabética.', 'Me descartaron la diabetes.', 'Vamos a descartar diabetes.', 'Le voy a pedir exámenes para ver si tiene diabetes.']) // prettier-ignore
      expect(entry(line, 'Diabetes mellitus', 'PERSONAL', null), line).toEqual([]); // prettier-ignore
    expect(entry('Me puse la vacuna de la hepatitis.', 'Hepatitis', 'PERSONAL', null)).toEqual([]); // prettier-ignore
    expect(entry('Tomo metformina sin falta porque tengo diabetes.', 'Diabetes mellitus', 'PERSONAL', null)).toEqual(['Diabetes mellitus']); // prettier-ignore
    expect(entry('No me controlo bien la diabetes.', 'Diabetes mellitus', 'PERSONAL', null)).toEqual(['Diabetes mellitus']); // prettier-ignore
  });
});

describe('AS-485 «sin alergias» as the guion L02 says it', () => {
  const read = (texts: string[], answered: Partial<ChartAnswer>) => reading(texts, answered).kept.map((each) => each.text); // prettier-ignore
  const asked = '¿Es alérgico a algún medicamento? Se lo pregunto especialmente por la penicilina y la amoxicilina.'; // prettier-ignore

  it('AS-485 «No, a ninguno» answers the general question even when the physician adds which ones worry him; a bare «No.» does not', () => {
    expect(read([asked, 'No, a ninguno.'], { noKnownAllergies: { source: 'L2' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
    expect(read([asked, 'No, ninguna, doctor.'], { noKnownAllergies: { source: 'L2' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
    // Controls: a bare «No.» after penicillin named; and a question after the general one.
    expect(read([asked, 'No.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Es alérgico a algún medicamento? ¿Y a la penicilina?', 'No, a ninguno.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    // Revisión clínica C1: an allergy stated between the question and the answer.
    expect(read(['¿Es alérgico a algún medicamento? Sí, a la penicilina.', 'No, a ninguno.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Es alérgica a algún medicamento? La amoxicilina me dio ronchas.', 'Nada.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Es alérgica a algún medicamento? Sí.', 'No, a ninguno.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
  });

  it('AS-485 the physician repeating that there is none confirms it; an allergy said after still takes it back', () => {
    const summary = 'Perfecto. Resumo: dolor de garganta de dos días, sin tos y sin moco, y no es alérgico a ningún medicamento. Ahora le examino.'; // prettier-ignore
    expect(read(['¿Es alérgico a algún medicamento?', 'No, a ninguno.', summary], { noKnownAllergies: { source: 'L2' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
    expect(read(['¿Es alérgico a algún medicamento?', 'No, a ninguno.', summary, 'Bueno, la penicilina me dio ronchas.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Es alérgico a algún medicamento?', 'No, a ninguno.', 'Entonces no es alérgico a ningún medicamento, solo a la penicilina.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
    expect(read(['¿Es alérgico a algún medicamento?', 'No, a ninguno.', 'No es alérgico a ningún medicamento, pero la amoxicilina le dio ronchas.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
  });
});

describe('AS-485 ronda 2: nothing but the physician’s own clarification between the question and «No, a ninguno»', () => {
  const read = (texts: string[], answered: Partial<ChartAnswer>) => reading(texts, answered).kept.map((each) => each.text); // prettier-ignore
  it('AS-485 a medicine or a reaction said after the question keeps «Sin alergias» out', () => {
    for (const [before, answer] of [
      ['¿Es alérgico a algún medicamento? Al diclofenaco.', 'No, a ninguno.'],
      [
        '¿Es alérgico a algún medicamento? Eh, la sulfa, doctor.',
        'No, a ninguno.',
      ],
      [
        '¿Es alérgica a algún medicamento? Una vez con el ibuprofeno se me cerró la garganta.',
        'Nada.',
      ],
      [
        '¿Es alérgico a algún medicamento? Con la amoxicilina me salieron manchas en todo el cuerpo.',
        'No, a ninguno.',
      ],
      [
        '¿Es alérgico a algún medicamento? La penicilina me hizo daño una vez.',
        'No, a ninguno.',
      ],
    ] as const) {
      expect(read([before, answer], { noKnownAllergies: { source: 'L2' } }), before).toEqual([]); // prettier-ignore
    }
    // Control: the physician’s own «se lo pregunto por…» still lets it through.
    expect(read(['¿Es alérgico a algún medicamento? Se lo pregunto especialmente por la penicilina y la amoxicilina.', 'No, a ninguno.'], { noKnownAllergies: { source: 'L2' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
  });

  it('AS-485 a reaction named in the physician’s next question takes nothing back (guion L12)', () => {
    expect(read(['¿Es alérgico a algún medicamento?', 'No.', '¿Tiene alguna enfermedad, como asma, diabetes o presión alta? ¿Lo han operado?'], { noKnownAllergies: { source: 'L2' } })).toEqual(['Sin alergias conocidas']); // prettier-ignore
  });

  it('AS-485 a reaction said after the confirmation takes it back', () => {
    expect(read(['¿Es alérgico a algún medicamento?', 'No, a ninguno.', 'Entonces no es alérgico a ningún medicamento. Aunque con la aspirina me dio asma.'], { noKnownAllergies: { source: 'L2' } })).toEqual([]); // prettier-ignore
  });
});

describe('AS-485 ronda 3: an allergy said after «No, a ninguno»', () => {
  const read = (texts: string[], answered: Partial<ChartAnswer>) => reading(texts, answered).kept.map((each) => each.text); // prettier-ignore
  it('AS-485 «A la penicilina sí», «me pongo rojo y me pica», «esa me hace mal» take it back', () => {
    for (const after of [
      '¿Ni a la penicilina? A la penicilina sí.',
      'Con el diclofenaco me pongo rojo y me pica.',
      '¿Y la penicilina? Ah, esa me hace mal.',
    ]) {
      expect(read(['¿Es alérgico a algún medicamento?', 'No, a ninguno.', after], { noKnownAllergies: { source: 'L2' } }), after).toEqual([]); // prettier-ignore
    }
  });
});

describe('AS-497 what the rule does not fully back is proposed in ámbar, and what is denied is seen as denied', () => {
  const allergy = (substance: string, source = 'L1') => ({ allergies: [{ substance, reaction: null, source }] }); // prettier-ignore
  const personal = (description: string, source = 'L1') => ({ history: [{ kind: 'PERSONAL' as const, description, relative: null, source }] }); // prettier-ignore
  const family = (description: string, relative: string | null, source = 'L1') => ({ history: [{ kind: 'FAMILY' as const, description, relative, source }] }); // prettier-ignore

  it('AS-497 «la amoxi» for the amoxicilina the model wrote is in ámbar, with its line', () => {
    const read = reading(['¿Es alérgica a algún medicamento? Sí, me salieron ronchas con la amoxi.'], allergy('Amoxicilina')); // prettier-ignore

    expect(read.kept).toEqual([]);
    expect(read.withdrawn).toEqual([]);
    expect(read.doubtful).toEqual([
      { kind: 'chart-allergy', text: 'Amoxicilina', substance: 'Amoxicilina', reaction: null, fromMs: 0, toMs: 4_000, doubt: 'renamed' }, // prettier-ignore
    ]);
    expect(read.dropped).toBe(0);
  });

  it('AS-497 an allergy its line names only in a question, not denied, is in ámbar as not stated', () => {
    const read = reading(['¿Es alérgica a la penicilina? Creo que sí, una vez.'], allergy('Penicilina')); // prettier-ignore

    expect(read.doubtful.map((each) => [each.text, each.doubt])).toEqual([['Penicilina', 'not-stated']]); // prettier-ignore
    expect(read.kept).toEqual([]);
  });

  it('AS-497 «¿Es alérgica a la penicilina? No.» is seen as denied, in one line or in two, and never in ámbar', () => {
    const one = reading(['¿Es alérgica a la penicilina? No.'], allergy('Penicilina')); // prettier-ignore
    expect(one.withdrawn).toEqual([
      { kind: 'chart-allergy', text: 'Penicilina', substance: 'Penicilina', reaction: null, fromMs: 0, toMs: 4_000, withdrawn: true }, // prettier-ignore
    ]);
    expect([one.kept, one.doubtful, one.dropped]).toEqual([[], [], 0]);

    // The answer on the next line: its stretch reaches the answer.
    const two = reading(['¿Es alérgico a la penicilina?', 'No.'], allergy('Penicilina')); // prettier-ignore
    expect(two.withdrawn.map((each) => [each.text, each.fromMs, each.toMs])).toEqual([['Penicilina', 0, 9_000]]); // prettier-ignore
    expect(reading(['No soy alérgico a la penicilina.'], allergy('Penicilina')).withdrawn).toHaveLength(1); // prettier-ignore
    // In doubt between ámbar and denied, an allergy is in ámbar: «No sé».
    expect(reading(['¿Es alérgica a la penicilina? No sé.'], allergy('Penicilina')).doubtful).toHaveLength(1); // prettier-ignore
  });

  it('AS-497 positive control: what the rule backs is kept as before, with no doubt and nothing in ámbar', () => {
    const read = reading(['Soy alérgica a la amoxicilina, me da ronchas.', 'Mi mamá es hipertensa.'], { ...allergy('Amoxicilina'), ...family('Hipertensión arterial', 'Madre', 'L2') }); // prettier-ignore

    expect(read.kept).toEqual([
      { kind: 'chart-allergy', text: 'Amoxicilina', substance: 'Amoxicilina', reaction: null, fromMs: 0, toMs: 4_000 }, // prettier-ignore
      { kind: 'chart-history', text: 'Hipertensión arterial · Madre', history: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', fromMs: 5_000, toMs: 9_000 }, // prettier-ignore
    ]);
    expect([read.doubtful, read.withdrawn, read.dropped]).toEqual([[], [], 0]);
    // The same substance said sure and in ámbar is proposed once, sure.
    const twice = reading(['Soy alérgica a la amoxicilina.', 'La amoxi me dio ronchas.'], { allergies: [{ substance: 'Amoxicilina', reaction: null, source: 'L1' }, { substance: 'Amoxicilina', reaction: null, source: 'L2' }] }); // prettier-ignore
    expect([twice.kept.length, twice.doubtful.length]).toEqual([1, 0]);
  });

  it('AS-497 «Descartamos diabetes por ahora.» and «Mi papá no es diabético.» are seen as denied, not recorded', () => {
    const ruledOut = reading(['Descartamos diabetes por ahora.'], personal('Diabetes mellitus')); // prettier-ignore
    expect(ruledOut.withdrawn).toEqual([
      { kind: 'chart-history', text: 'Diabetes mellitus', history: 'PERSONAL', description: 'Diabetes mellitus', relative: null, fromMs: 0, toMs: 4_000, withdrawn: true }, // prettier-ignore
    ]);
    expect([ruledOut.kept, ruledOut.doubtful]).toEqual([[], []]);
    expect(reading(['Mi papá no es diabético.'], family('Diabetes mellitus', 'Padre')).withdrawn).toHaveLength(1); // prettier-ignore
    expect(reading(['Mi papá es hipertenso, mi mamá no.'], family('Hipertensión arterial', 'Madre')).withdrawn).toHaveLength(1); // prettier-ignore
    expect(reading(['¿Es usted diabético?', 'No.'], personal('Diabetes mellitus')).withdrawn).toHaveLength(1); // prettier-ignore
  });

  it('AS-497 a history its line names but the rule does not back is in ámbar, with why', () => {
    const doubt = (texts: string[], answered: Partial<ChartAnswer>) => reading(texts, answered).doubtful.map((each) => [each.text, each.doubt]); // prettier-ignore

    expect(doubt(['Vamos a descartar diabetes.'], personal('Diabetes mellitus'))).toEqual([['Diabetes mellitus', 'not-affirmed']]); // prettier-ignore
    expect(doubt(['Mi primo es diabético.'], family('Diabetes mellitus', 'Primo'))).toEqual([['Diabetes mellitus · Primo', 'relative-unknown']]); // prettier-ignore
    expect(doubt(['Mi mamá tiene diabetes y mi papá hipertensión.'], family('Hipertensión arterial', 'Madre'))).toEqual([['Hipertensión arterial · Madre', 'relative-not-said']]); // prettier-ignore
    expect(doubt(['Mi papá tuvo un infarto cerebral.'], family('Infarto agudo de miocardio', 'Padre'))).toEqual([['Infarto agudo de miocardio · Padre', 'renamed']]); // prettier-ignore
    expect(doubt(['Tuve un infarto cerebral.'], personal('Infarto agudo de miocardio'))).toEqual([['Infarto agudo de miocardio', 'renamed']]); // prettier-ignore
  });

  it('AS-497 still dropped: no line, nothing named, past the column, or someone else’s that is no family history', () => {
    for (const [texts, answered] of [
      [['Me duele la garganta.'], allergy('Penicilina', 'L9')],
      [['Me duele la garganta.'], allergy('Penicilina')],
      [['Soy alérgica a la penicilina.'], allergy('   ')],
      [
        ['Soy alérgica a la penicilina.'],
        allergy(`Penicilina ${'x'.repeat(240)}`),
      ],
      [['Mi esposo es diabético.'], personal('Diabetes mellitus')],
      [['Mi esposo es diabético.'], family('Diabetes mellitus', 'Esposo')],
      [['Me duele la garganta.'], personal('Diabetes mellitus')],
    ] as const) {
      const read = reading([...texts], answered);
      expect([read.kept, read.doubtful, read.withdrawn, read.dropped], texts[0]).toEqual([[], [], [], 1]); // prettier-ignore
    }
  });

  it('AS-497 «sin alergias» the rule does not back is in ámbar and not registrable; beside an allergy said, not even that', () => {
    const asked = '¿Es alérgico a algún medicamento? Se lo pregunto especialmente por la penicilina y la amoxicilina.'; // prettier-ignore
    const bare = reading([asked, 'No.'], {
      noKnownAllergies: { source: 'L2' },
    });

    expect(bare.kept).toEqual([]);
    expect(bare.doubtful).toEqual([
      { kind: 'chart-no-allergy', text: 'Sin alergias conocidas', fromMs: 0, toMs: 9_000, doubt: 'unbacked', registrable: false }, // prettier-ignore
    ]);
    expect(bare.dropped).toBe(0);

    const beside = reading(['¿Alergias?', 'No.', 'Bueno, la amoxi me dio ronchas.'], { noKnownAllergies: { source: 'L2' }, ...allergy('Amoxicilina', 'L3') }); // prettier-ignore
    expect(beside.doubtful.map((each) => each.kind)).toEqual(['chart-allergy']);
    expect(beside.dropped).toBe(1);
    // A denied allergy is no allergy said: «sin alergias» is still seen, in ámbar.
    const denied = reading(['¿Es alérgica a la penicilina? No.'], { noKnownAllergies: { source: 'L1' }, ...allergy('Penicilina') }); // prettier-ignore
    expect(denied.doubtful.map((each) => each.kind)).toEqual([
      'chart-no-allergy',
    ]);
    // Revisión clínica: a backed «sin alergias» beside an allergy in ámbar is not sure either.
    const besideAmber = reading(['¿Alergias?', 'No.', '¿Es alérgica a algún medicamento? Sí, me salieron ronchas con la amoxi.'], { noKnownAllergies: { source: 'L2' }, ...allergy('Amoxicilina', 'L3') }); // prettier-ignore
    expect(besideAmber.kept).toEqual([]);
    // Positive control: the backed one is kept, registrable, as before.
    expect(reading(['¿Alergias?', 'No.'], { noKnownAllergies: { source: 'L2' } }).kept).toEqual([{ kind: 'chart-no-allergy', text: 'Sin alergias conocidas', fromMs: 0, toMs: 9_000 }]); // prettier-ignore
  });

  it('AS-497 Antecedentes shows them while their line is there: in ámbar, denied, and «sin alergias» not registrable', () => {
    const stored = (id: string, proposal: Record<string, unknown>): StoredChartProposal => ({ id, status: 'PROPOSED', proposal }); // prettier-ignore
    const said: TranscriptLine[] = [
      { startMs: 0, endMs: 4_000, text: '¿Es alérgica a algún medicamento? Sí, me salieron ronchas con la amoxi.' }, // prettier-ignore
      {
        startMs: 5_000,
        endMs: 9_000,
        text: '¿Es alérgica a la penicilina? No.',
      },
      { startMs: 10_000, endMs: 14_000, text: 'Mi primo es diabético.' },
      { startMs: 15_000, endMs: 19_000, text: 'No.' },
    ];
    const empty = { allergies: [], absence: false, history: [] };
    const amoxi = stored('s-1', { kind: 'chart-allergy', text: 'Amoxicilina', substance: 'Amoxicilina', reaction: null, fromMs: 0, toMs: 4_000, doubt: 'renamed' }); // prettier-ignore
    const penicillin = stored('s-2', { kind: 'chart-allergy', text: 'Penicilina', substance: 'Penicilina', reaction: null, fromMs: 5_000, toMs: 9_000, withdrawn: true }); // prettier-ignore
    const cousin = stored('s-3', { kind: 'chart-history', text: 'Diabetes mellitus · Primo', history: 'FAMILY', description: 'Diabetes mellitus', relative: 'Primo', fromMs: 10_000, toMs: 14_000, doubt: 'relative-unknown' }); // prettier-ignore
    const none = stored('s-4', { kind: 'chart-no-allergy', text: 'Sin alergias conocidas', fromMs: 15_000, toMs: 19_000, doubt: 'unbacked', registrable: false }); // prettier-ignore

    const shown = shownChart([penicillin, cousin, none], [], empty, said);
    expect(shown.map((each) => [each.id, each.quote, each.doubt, each.withdrawn, each.registrable])).toEqual([
      ['s-2', '¿Es alérgica a la penicilina? No.', null, true, false],
      ['s-3', 'Mi primo es diabético.', 'relative-unknown', false, true],
      ['s-4', 'No.', 'unbacked', false, false],
    ]); // prettier-ignore
    // An allergy in ámbar, as a sure one, keeps «sin alergias» out; a denied one does not.
    expect(shownChart([amoxi, penicillin, none], [], empty, said).map((each) => [each.id, each.doubt])).toEqual([['s-1', 'renamed'], ['s-2', null]]); // prettier-ignore
    // Gone with its line, as any other.
    expect(shownChart([amoxi, penicillin, cousin, none], [], empty, [])).toEqual([]); // prettier-ignore
  });
});
