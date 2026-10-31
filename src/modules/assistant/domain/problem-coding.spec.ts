import { describe, expect, it } from 'vitest';

import {
  backedProblems,
  locateQuote,
  baselineOf,
  currentReading,
  foldText,
  followUpOccurrence,
  type OfferedCode,
  namedFirst,
  earlierFirst,
  withoutSymptoms,
  type DiagnosisProposal,
} from './problem-coding';

const SECTIONS = [
  { key: 'motivoConsulta', text: 'Dolor de garganta' },
  {
    key: 'enfermedadActual',
    text: 'Ana refiere odinofagia de tres  días y fiebre de 38,5 °C. Tensión 150/95 en dos tomas.',
  },
];
const CLEARED =
  'Dolor de garganta\n[PERSONA_1] refiere odinofagia de tres días y fiebre de 38,5 °C. Tensión 150/95 en dos tomas.';
const restore = (text: string) => text.split('[PERSONA_1]').join('Ana');

describe('the phrase of a problem (AS-028)', () => {
  it('AS-028 keeps a problem whose phrase is in the note, ignoring case, accents and spaces, with its section', () => {
    const { kept, dropped } = backedProblems({
      named: [
        { problem: 'Faringitis aguda', quote: 'Odinofagia de tres dias', codes: ['J02.9'] }, // prettier-ignore
      ],
      cleared: CLEARED,
      sections: SECTIONS,
      restore,
    });

    expect(dropped).toBe(0);
    expect(kept).toEqual([
      {
        problem: 'Faringitis aguda',
        // The note's own sentence, as written, and not the model's copy.
        quote: 'Ana refiere odinofagia de tres  días y fiebre de 38,5 °C.',
        section: 'enfermedadActual',
        codes: ['J02.9'],
      },
    ]);
  });

  it('AS-028 drops a problem whose phrase nobody wrote, and one too short to mean anything', () => {
    const { kept, dropped } = backedProblems({
      named: [
        { problem: 'Diabetes', quote: 'glucosa de 250 en ayunas', codes: ['E11.9'] }, // prettier-ignore
        { problem: 'Fiebre', quote: 'sí', codes: ['R50.9'] },
        // Control: the phrase that is there survives beside them.
        { problem: 'Hipertensión', quote: 'Tensión 150/95 en dos tomas', codes: ['I10'] }, // prettier-ignore
      ],
      cleared: CLEARED,
      sections: SECTIONS,
      restore,
    });

    expect(kept.map((problem) => problem.problem)).toEqual(['Hipertensión']);
    expect(dropped).toBe(2);
  });

  it('AS-558 AS-028 a name with a date, in figures or a month in words, is dropped; the same name without it is kept', () => {
    const fum = 'Embarazo de 8 semanas, FUM de octubre de 2026.'; // fecha-fija: dato del texto, no se compara con el reloj
    const sections = [{ key: 'enfermedadActual', text: fum }];
    const quote = 'Embarazo de 8 semanas';
    const { kept } = backedProblems({
      named: [
        { problem: 'EMBARAZO, FUM OCTUBRE DE 2026', quote, codes: [] }, // fecha-fija: dato del texto
        { problem: 'EMBARAZO, FUM DICIEMBRE', quote, codes: [] },
        { problem: 'EMBARAZO, FUM 15/10', quote, codes: [] },
        // Second clinical review: abbreviated, with full stops, a year or a weekday alone.
        { problem: 'EMBARAZO, FUM 15 NOV 2026', quote, codes: [] }, // fecha-fija: dato del texto
        { problem: 'EMBARAZO, FUM NOV. 2026', quote, codes: [] }, // fecha-fija: dato del texto
        { problem: 'EMBARAZO, FUM SEPT', quote, codes: [] },
        { problem: 'EMBARAZO, FUM 15.11.2026', quote, codes: [] }, // fecha-fija: dato del texto
        { problem: 'EMBARAZO, FUM 2026', quote, codes: [] }, // fecha-fija: dato del texto
        { problem: 'EMBARAZO, FUM MIÉRCOLES', quote, codes: [] },
        // Control: the same problem, named without the date, and with a decimal.
        { problem: 'EMBARAZO', quote, codes: [] },
        { problem: 'EMBARAZO DE 8.5 SEMANAS', quote, codes: [] },
      ],
      cleared: fum,
      sections,
      restore: (text) => text,
    });

    expect(kept.map((each) => each.problem)).toEqual(['EMBARAZO', 'EMBARAZO DE 8.5 SEMANAS']); // prettier-ignore
  });

  it('AS-028 puts the names back in what the physician reads, and checks the phrase against the note too', () => {
    const { kept } = backedProblems({
      named: [
        { problem: 'Faringitis de [PERSONA_1]', quote: '[PERSONA_1] refiere odinofagia', codes: [] }, // prettier-ignore
      ],
      cleared: CLEARED,
      sections: SECTIONS,
      restore,
    });

    expect(kept[0]).toMatchObject({
      problem: 'Faringitis de Ana',
      quote: 'Ana refiere odinofagia de tres  días y fiebre de 38,5 °C.',
    });
  });

  it('AS-028 folds only case, accents, quotes and spaces: a paraphrase is not the phrase', () => {
    expect(foldText('  Odinofagia  de «TRES» Días ')).toBe('odinofagia de tres dias'); // prettier-ignore
    expect(foldText('dolor al tragar')).not.toBe(foldText('odinofagia'));
  });
});

const entry = (code: string): OfferedCode => ({
  conceptId: `c-${code}`,
  code,
  display: `Nombre de ${code}`,
});

describe('where a phrase is in the note (AS-028, D-245 §5)', () => {
  const NOTE = [
    {
      key: 'enfermedadActual',
      text: 'Niega dolor torácico. Refiere cefalea frontal de dos días; sin fiebre.',
    },
  ];

  it('AS-028 a phrase the note denies backs nothing, and the same words asserted do', () => {
    expect(locateQuote('dolor torácico', NOTE)).toBeNull();
    expect(locateQuote('fiebre de dos', NOTE)).toBeNull();
    // Control: what the note asserts is found, with its sentence.
    expect(locateQuote('cefalea frontal', NOTE)).toEqual({
      section: 'enfermedadActual',
      sentence: 'Refiere cefalea frontal de dos días;',
    });
  });

  it('AS-028 a phrase is matched as whole words, and one too short or of one word is not a phrase', () => {
    expect(locateQuote('falea frontal', NOTE)).toBeNull();
    expect(locateQuote('cefalea', NOTE)).toBeNull();
    expect(locateQuote('de dos', NOTE)).toBeNull();
    expect(locateQuote('cefalea frontal de dos días', NOTE)?.section).toBe('enfermedadActual'); // prettier-ignore
  });

  it('AS-028 a problem whose name carries a date is dropped: the pseudonymizer moved it', () => {
    const { kept, dropped } = backedProblems({
      named: [{ problem: 'Control del 14/03', quote: 'refiere odinofagia de tres días', codes: [] }], // prettier-ignore
      cleared: CLEARED,
      sections: SECTIONS,
      restore,
    });

    expect(kept).toEqual([]);
    expect(dropped).toBe(1);
  });
});

describe('the baseline (AS-027)', () => {
  it('AS-027 offers the history first, then the clinic, without what is recorded, without repeats, five at most', () => {
    const resolved = new Map(
      ['I10.X', 'E11.9', 'J00.X', 'J02.9', 'K29.7', 'N39.0', 'M54.5'].map(
        (code) => [code, entry(code)],
      ),
    );

    const offered = baselineOf({
      history: [
        { code: 'I10.X', times: 3, lastUsedOn: '2026-01-02' }, // fecha-fija: dato, no reloj
        { code: 'E11.9', times: 1, lastUsedOn: '2025-11-10' }, // fecha-fija: dato, no reloj
      ],
      frequency: [
        { code: 'J00.X', times: 40, lastUsedOn: '2026-02-01' }, // fecha-fija: dato, no reloj
        { code: 'I10.X', times: 30, lastUsedOn: '2026-02-01' }, // fecha-fija: dato, no reloj
        { code: 'J02.9', times: 20, lastUsedOn: '2026-02-01' }, // fecha-fija: dato, no reloj
        { code: 'K29.7', times: 10, lastUsedOn: '2026-02-01' }, // fecha-fija: dato, no reloj
        { code: 'N39.0', times: 5, lastUsedOn: '2026-02-01' }, // fecha-fija: dato, no reloj
      ],
      recorded: ['J02.9'],
      resolved,
    });

    expect(offered.map(({ code, source }) => [code, source])).toEqual([
      ['I10.X', 'history'],
      ['E11.9', 'history'],
      ['J00.X', 'frequency'],
      ['K29.7', 'frequency'],
      ['N39.0', 'frequency'],
    ]);
    expect(offered[0]).toMatchObject({ display: 'Nombre de I10.X', times: 3 });
  });

  it('AS-027 a code the catalogue no longer has in force is not offered', () => {
    const offered = baselineOf({
      history: [{ code: 'U07.1', times: 2, lastUsedOn: '2025-01-01' }], // fecha-fija: dato, no reloj
      frequency: [{ code: 'J00.X', times: 9, lastUsedOn: '2026-01-01' }], // fecha-fija: dato, no reloj
      recorded: [],
      resolved: new Map([['J00.X', entry('J00.X')]]),
    });

    expect(offered.map(({ code }) => code)).toEqual(['J00.X']);
  });
});

describe('the reading on screen (AS-036, AS-038)', () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);

  it('AS-036 AS-038 shows the latest reading only, without the discarded', () => {
    const shown = currentReading([
      { id: 'old', aiRunId: 'run-1', status: 'PROPOSED', proposedAt: at(0) },
      { id: 'a', aiRunId: 'run-2', status: 'PROPOSED', proposedAt: at(5) },
      { id: 'b', aiRunId: 'run-2', status: 'ACCEPTED', proposedAt: at(5) },
      { id: 'c', aiRunId: 'run-2', status: 'DISCARDED', proposedAt: at(5) },
    ]);

    expect(shown.map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('AS-036 with nothing read, nothing is shown', () => {
    expect(currentReading([])).toEqual([]);
  });
});

describe('no symptom coded apart from the diagnosis that explains it (AS-267)', () => {
  const code = (value: string, display = value) => ({ conceptId: `c-${value}`, code: value, display }); // prettier-ignore
  const proposal = (problem: string, codes: string[]): DiagnosisProposal => ({
    problem,
    quote: `frase de ${problem}`,
    section: 'diagnostico',
    codes,
    candidates: codes.map((each) => code(each)),
    demo: false,
  });

  it('AS-267 the libreto’s tonsillitis: sore throat and fever become its phrases, and no R code is proposed', () => {
    const shown = withoutSymptoms([
      proposal('AMIGDALITIS AGUDA', ['J03.9', 'J02.9', 'R07.0']),
      proposal('ADENOPATÍA CERVICAL', ['L04.0', 'R59.0']),
      proposal('DOLOR DE GARGANTA', ['R07.0']),
      proposal('FIEBRE', ['R50.9']),
    ]);

    expect(shown.map((each) => [each.problem, each.codes])).toEqual([
      ['AMIGDALITIS AGUDA', ['J03.9', 'J02.9']],
      ['ADENOPATÍA CERVICAL', ['L04.0']],
    ]);
    expect(shown[0]!.symptoms).toEqual([
      { problem: 'DOLOR DE GARGANTA', quote: 'frase de DOLOR DE GARGANTA' },
      { problem: 'FIEBRE', quote: 'frase de FIEBRE' },
    ]);
    expect(shown.flatMap((each) => each.candidates).some((each) => each.code.startsWith('R'))).toBe(false); // prettier-ignore
  });

  it('AS-267 without a definite diagnosis the symptoms are proposed as before, and an uncoded problem keeps its row', () => {
    const symptomsOnly = [proposal('CEFALEA', ['R51.X']), proposal('FIEBRE', ['R50.9'])]; // prettier-ignore
    expect(withoutSymptoms(symptomsOnly)).toEqual(symptomsOnly);

    const shown = withoutSymptoms([proposal('LUMBALGIA', ['M54.5']), proposal('MALESTAR RARO', [])]); // prettier-ignore
    expect(shown.map((each) => each.problem)).toEqual(['LUMBALGIA', 'MALESTAR RARO']); // prettier-ignore
  });

  it('AS-267 (review I3) a problem coded as a symptom never has its alternative promoted to a diagnosis', () => {
    const shown = withoutSymptoms([
      proposal('GASTROENTERITIS AGUDA', ['A09.X']),
      proposal('DOLOR ABDOMINAL', ['R10.4', 'K35.8']),
    ]);

    expect(shown.map((each) => [each.problem, each.codes])).toEqual([['GASTROENTERITIS AGUDA', ['A09.X']]]); // prettier-ignore
    expect(shown[0]!.symptoms).toEqual([{ problem: 'DOLOR ABDOMINAL', quote: 'frase de DOLOR ABDOMINAL' }]); // prettier-ignore
  });
});

describe('AS-369 the code the physician named goes first', () => {
  const n390 = { conceptId: 'c1', code: 'N39.0', display: 'Infección de vías urinarias, sitio no especificado' }; // prettier-ignore
  const n300 = { conceptId: 'c2', code: 'N30.0', display: 'Cistitis aguda' };
  const n309 = { conceptId: 'c3', code: 'N30.9', display: 'Cistitis, no especificada' }; // prettier-ignore

  it('AS-369 «cistitis aguda» said by its name puts N30.0 before N39.0', () => {
    const said = 'Impresión diagnóstica: infección de vías urinarias baja, una cistitis aguda.'; // prettier-ignore
    expect(namedFirst([n390, n300, n309], said).map(({ code }) => code)).toEqual(['N30.0', 'N39.0', 'N30.9']); // prettier-ignore
  });

  it("AS-369 control: without the title in the phrase, the order is the model's", () => {
    expect(namedFirst([n390, n300], 'Disuria y polaquiuria de tres días.')).toEqual([n390, n300]); // prettier-ignore
    // Part of a title is not the title: «cistitis» alone does not name N30.0.
    expect(namedFirst([n390, n300], 'Una cistitis, probablemente.')).toEqual([n390, n300]); // prettier-ignore
  });
});

describe('the code of an earlier attention first (AS-474)', () => {
  const e039 = { conceptId: 'c-E03.9', code: 'E03.9', display: 'Hipotiroidismo, no especificado' }; // prettier-ignore
  const e079 = { conceptId: 'c-E07.9', code: 'E07.9', display: 'Trastorno de la glándula tiroides, no especificado' }; // prettier-ignore
  const r53 = { conceptId: 'c-R53.X', code: 'R53.X', display: 'Malestar y fatiga' }; // prettier-ignore

  it('AS-474 the code already in the chart goes before the others the model gave', () => {
    expect(earlierFirst([e079, e039, r53], [e039], 'TRASTORNO TIROIDEO').map(({ code }) => code)).toEqual(['E03.9', 'E07.9', 'R53.X']); // prettier-ignore
  });

  it('AS-474 a problem named as the earlier diagnosis gets its code even when the model did not give it', () => {
    expect(earlierFirst([e079, r53], [e039], 'HIPOTIROIDISMO, NO ESPECIFICADO').map(({ code }) => code)).toEqual(['E03.9', 'E07.9', 'R53.X']); // prettier-ignore
    // Control: a problem named otherwise does not get it added.
    expect(earlierFirst([e079, r53], [e039], 'HIPOTIROIDISMO').map(({ code }) => code)).toEqual(['E07.9', 'R53.X']); // prettier-ignore
    expect(earlierFirst([e079], [], 'HIPOTIROIDISMO, NO ESPECIFICADO')).toEqual([e079]); // prettier-ignore
  });
});

describe('a more specific code is not pushed aside by the chart (AS-474, revisión clínica I4)', () => {
  const e119 = { conceptId: 'c-E11.9', code: 'E11.9', display: 'Diabetes mellitus no insulinodependiente, sin mención de complicación' }; // prettier-ignore
  const e111 = { conceptId: 'c-E11.1', code: 'E11.1', display: 'Diabetes mellitus no insulinodependiente, con cetoacidosis' }; // prettier-ignore
  const e101 = { conceptId: 'c-E10.1', code: 'E10.1', display: 'Diabetes mellitus insulinodependiente, con cetoacidosis' }; // prettier-ignore

  it('AS-474 I4 with a code of the same category among those offered, the earlier one goes neither first nor in', () => {
    expect(earlierFirst([e111, e119], [e119], 'DIABETES TIPO 2 CON CETOACIDOSIS').map(({ code }) => code)).toEqual(['E11.1', 'E11.9']); // prettier-ignore
    expect(earlierFirst([e111, e101], [e119], e119.display).map(({ code }) => code)).toEqual(['E11.1', 'E10.1']); // prettier-ignore
    // Control: alone in its category, it still goes first.
    expect(earlierFirst([e101, e119], [e119], 'DIABETES').map(({ code }) => code)).toEqual(['E11.9', 'E10.1']); // prettier-ignore
  });
});

describe('followUpOccurrence — a known disease seen again (AS-463)', () => {
  const note = (motivo: string, plan: string) => [
    { key: 'motivoConsulta', text: motivo },
    { key: 'planTratamiento', text: plan },
  ];

  it('AS-463 a diagnosis whose phrase presents it as controlled or followed is proposed «Subsecuente»', () => {
    const sections = note('Control.', 'Impresión diagnóstica: hipotiroidismo estable.'); // prettier-ignore
    expect(followUpOccurrence({ problem: 'HIPOTIROIDISMO', quote: 'Impresión diagnóstica: hipotiroidismo estable.', sections })).toBe('SUBSEQUENT'); // prettier-ignore
    expect(followUpOccurrence({ problem: 'HIPERTENSION ESENCIAL', quote: 'Sigue con hipertensión, bien controlada.', sections })).toBe('SUBSEQUENT'); // prettier-ignore
    expect(followUpOccurrence({ problem: 'DIABETES MELLITUS TIPO 2', quote: 'Seguimiento de diabetes tipo 2.', sections })).toBe('SUBSEQUENT'); // prettier-ignore
  });

  it('AS-463 a visit the reason presents as the control of that disease proposes it «Subsecuente»', () => {
    const sections = note('Control de hipotiroidismo.', 'Impresión diagnóstica: hipotiroidismo.'); // prettier-ignore
    expect(followUpOccurrence({ problem: 'HIPOTIROIDISMO', quote: 'Impresión diagnóstica: hipotiroidismo.', sections })).toBe('SUBSEQUENT'); // prettier-ignore
  });

  it('AS-463 a new problem in a control visit, or a plan that only books the next control, stays without proposal', () => {
    // Per diagnosis (RDACAA): the cystitis found today is not the thyroid's control.
    const control = note('Control de la tiroides.', 'Impresión diagnóstica: cistitis aguda.'); // prettier-ignore
    expect(followUpOccurrence({ problem: 'CISTITIS AGUDA', quote: 'Impresión diagnóstica: cistitis aguda.', sections: control })).toBeNull(); // prettier-ignore
    // «Control en 3 días» books a visit; it does not say the disease is known.
    const first = note('Dolor de garganta desde ayer.', 'Faringitis aguda. Control en 3 días.'); // prettier-ignore
    expect(followUpOccurrence({ problem: 'FARINGITIS AGUDA', quote: 'Faringitis aguda.', sections: first })).toBeNull(); // prettier-ignore
    // «inestable» is not «estable».
    expect(followUpOccurrence({ problem: 'ANGINA INESTABLE', quote: 'Angina inestable.', sections: first })).toBeNull(); // prettier-ignore
  });
});

describe('followUpOccurrence — what the clinical review found (AS-463)', () => {
  const sections = (motivo: string, plan = '') => [
    { key: 'motivoConsulta', text: motivo },
    { key: 'planTratamiento', text: plan },
  ];
  const occurrence = (problem: string, quote: string, motivo = '', plan = '') =>
    followUpOccurrence({ problem, quote, sections: sections(motivo, plan) });

  it('AS-463 a generic word of the reason names no disease: «paciente», «embarazo», «presión»', () => {
    expect(occurrence('CISTITIS AGUDA', 'Impresión diagnóstica: cistitis aguda.', 'Paciente acude a control')).toBeNull(); // prettier-ignore
    expect(occurrence('INFECCION DE VIAS URINARIAS', 'Infección de vías urinarias.', 'Control de embarazo')).toBeNull(); // prettier-ignore
    expect(occurrence('INSUFICIENCIA ARTERIAL PERIFERICA', 'Insuficiencia arterial periférica.', 'Control de presión arterial')).toBeNull(); // prettier-ignore
  });

  it('AS-463 a shared root is not the disease: a new thyroid nodule in a control of the thyroid', () => {
    expect(occurrence('NODULO TIROIDEO', 'Nódulo tiroideo nuevo.', 'Control de la tiroides')).toBeNull(); // prettier-ignore
    // Control: the reason that names the disease itself.
    expect(occurrence('HIPOTIROIDISMO', 'Impresión diagnóstica: hipotiroidismo.', 'Control de hipotiroidismo')).toBe('SUBSEQUENT'); // prettier-ignore
  });

  it('AS-463 the qualifier counts only for the disease it is attached to', () => {
    expect(occurrence('DIABETES MELLITUS', 'Impresión diagnóstica: hipotiroidismo, diabetes.', 'Control de hipotiroidismo')).toBeNull(); // prettier-ignore
    expect(occurrence('CISTITIS AGUDA', 'Impresión diagnóstica: hipotiroidismo estable y cistitis aguda.')).toBeNull(); // prettier-ignore
    expect(occurrence('HIPOTIROIDISMO', 'Impresión diagnóstica: hipotiroidismo estable y cistitis aguda.')).toBe('SUBSEQUENT'); // prettier-ignore
    expect(occurrence('NEUMONIA', 'Neumonía adquirida en la comunidad, paciente estable.')).toBeNull(); // prettier-ignore
  });

  it('AS-463 «control del dolor», «seguimiento en 3 días» and a disease said new or uncontrolled-and-new are not a known disease', () => {
    expect(occurrence('DOLOR LUMBAR', 'Analgesia para control del dolor lumbar.')).toBeNull(); // prettier-ignore
    expect(occurrence('FARINGITIS AGUDA', 'Faringitis aguda, seguimiento en 3 días.')).toBeNull(); // prettier-ignore
    expect(occurrence('DIABETES MELLITUS TIPO 2', 'Diabetes no controlada, recién diagnosticada.')).toBeNull(); // prettier-ignore
  });
});

describe('followUpOccurrence — second review (AS-463)', () => {
  const occurrence = (problem: string, quote: string, motivo = '') =>
    followUpOccurrence({ problem, quote, sections: [{ key: 'motivoConsulta', text: motivo }] }); // prettier-ignore

  it('AS-463 an acute problem said stable or controlled is still first time: «aguda», «leve», «crisis»', () => {
    expect(occurrence('BRONQUITIS AGUDA', 'Bronquitis aguda clínicamente estable.')).toBeNull(); // prettier-ignore
    expect(occurrence('NEUMONIA', 'Impresión diagnóstica: neumonía leve estable.')).toBeNull(); // prettier-ignore
    expect(occurrence('ASMA', 'Crisis asmática controlada con nebulización.')).toBeNull(); // prettier-ignore
    // Control: a chronic disease said stable.
    expect(occurrence('HIPOTIROIDISMO', 'Impresión diagnóstica: hipotiroidismo estable.')).toBe('SUBSEQUENT'); // prettier-ignore
  });

  it('AS-463 the control of the reason is of its first disease only: «Control de diabetes y dolor de garganta»', () => {
    expect(occurrence('DOLOR DE GARGANTA', 'Dolor de garganta.', 'Control de diabetes y dolor de garganta')).toBeNull(); // prettier-ignore
    expect(occurrence('DIABETES MELLITUS', 'Diabetes mellitus.', 'Control de diabetes y dolor de garganta')).toBe('SUBSEQUENT'); // prettier-ignore
  });
});

describe('a problem quoted with more than its sentence (AS-476)', () => {
  it('AS-476 (ronda 4) a copy of several sentences backs no problem, as on main', () => {
    const plan = [{ key: 'planTratamiento', text: 'Impresión diagnóstica: hipotiroidismo estable. Levotiroxina 50 mcg, una tableta al día.' }]; // prettier-ignore
    const { kept } = backedProblems({
      named: [{ problem: 'Hipotiroidismo', quote: plan[0]!.text, codes: [] }],
      cleared: plan[0]!.text,
      sections: plan,
      restore: (text) => text,
    });
    expect(kept).toEqual([]);
  });
});

describe('a problem the same copy rules out (AS-476, revisión clínica G2, M1)', () => {
  it('AS-476 a problem ruled out in a sentence of the copy is not proposed; the one asserted beside it is', () => {
    const plan = [{ key: 'planTratamiento', text: 'Se descarta infección de vías urinarias. Infección respiratoria alta.' }]; // prettier-ignore
    const quote = plan[0]!.text;
    const { kept } = backedProblems({
      named: [
        { problem: 'Infección de vías urinarias', quote, codes: [] },
        { problem: 'Infección respiratoria alta', quote, codes: [] },
      ],
      cleared: quote,
      sections: plan,
      restore: (text) => text,
    });

    // Ronda 3: a copy with a sentence that rules anything out backs nothing,
    // as on main; the physician codes the other by hand.
    expect(kept).toEqual([]);
  });
});

describe('ronda 2: a problem the copy or its own sentence rules out (AS-476)', () => {
  const propose = (text: string, problem: string) =>
    backedProblems({ named: [{ problem, quote: text, codes: [] }], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept; // prettier-ignore
  it('AS-476 ruled out in another sentence (by any word or by the verb alone), or in its own, is not proposed', () => {
    expect(propose('Probable infección de vías urinarias. Se descarta infección urinaria con el EMO.', 'Infección de vías urinarias')).toEqual([]); // prettier-ignore
    expect(propose('Neumonía adquirida en la comunidad. Mejor la descartamos por la placa normal.', 'Neumonía adquirida en la comunidad')).toEqual([]); // prettier-ignore
    expect(propose('Se descarta neumonía.', 'Neumonía')).toEqual([]);
    // Control: asserted.
    expect(propose('Neumonía adquirida en la comunidad.', 'Neumonía adquirida en la comunidad')).toHaveLength(1); // prettier-ignore
    expect(propose('Paciente sin fiebre, faringitis aguda.', 'Faringitis aguda')).toHaveLength(1); // prettier-ignore
  });
});

describe('ronda 3: a problem ruled out anywhere in the copy, or after its name (AS-476)', () => {
  const propose = (text: string, problem: string) =>
    backedProblems({ named: [{ problem, quote: text, codes: [] }], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).kept; // prettier-ignore
  it('AS-476 a negative word in another sentence of the copy, or a denial after the name, drops it', () => {
    const name = 'Neumonía adquirida en la comunidad';
    for (const text of [
      'Sospecha de neumonía adquirida en la comunidad. Radiografía normal, no hay neumonía.',
      'Sospecha de neumonía adquirida en la comunidad. Se descartó con la radiografía.',
      'Sospecha de neumonía adquirida en la comunidad. Ya no se piensa en eso, radiografía limpia.',
      'Descartado: neumonía adquirida en la comunidad.',
      'Se descarta, por clínica, neumonía adquirida en la comunidad.',
      'Neumonía adquirida en la comunidad descartada por radiografía normal.',
    ]) {
      expect(propose(text, name), text).toEqual([]);
    }
    expect(propose('Neumonía adquirida en la comunidad.', name)).toHaveLength(1); // prettier-ignore
  });
});

describe('lo que la regla no respalda se propone en ámbar, lo descartado se ve (AS-495, D-293)', () => {
  const named = (problem: string, quote: string, ruledOut: boolean | null = null) => ({ problem, quote, codes: [], ruledOut }); // prettier-ignore
  const reading = (text: string, problems: ReturnType<typeof named>[]) =>
    backedProblems({ named: problems, cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore

  it('AS-495 a problem the rule did not back is in ámbar with why: a state said with «no», a copy of two sentences, one word', () => {
    const cases: [string, string, string, string][] = [
      ['Impresión diagnóstica: hipertensión arterial no controlada.', 'Hipertensión arterial', 'hipertensión arterial no controlada', 'negation'],
      ['Amigdalitis aguda no complicada.', 'Amigdalitis aguda', 'Amigdalitis aguda no complicada', 'negation'],
      ['Dolor de garganta de dos días. Faringitis aguda.', 'Faringitis aguda', 'Dolor de garganta de dos días. Faringitis aguda.', 'copied-with-more'],
      ['Diagnóstico: faringitis.', 'Faringitis', 'faringitis', 'short-quote'],
    ]; // prettier-ignore
    for (const [text, problem, quote, doubt] of cases) {
      const result = reading(text, [named(problem, quote)]);
      expect(result.kept, text).toEqual([]);
      expect(result.withdrawn, text).toEqual([]);
      expect(result.doubtful[0], text).toMatchObject({ problem, doubt, section: 'planTratamiento' }); // prettier-ignore
    }
  });

  it('AS-495 what the note rules out or denies in its clause is seen as ruled out; a sure one stays sure', () => {
    for (const [text, problem, quote] of [
      ['Se descarta neumonía.', 'Neumonía', 'neumonía'],
      [
        'Neumonía descartada por la radiografía.',
        'Neumonía',
        'Neumonía descartada por la radiografía',
      ],
      ['Se descarta, por clínica, neumonía.', 'Neumonía', 'neumonía'],
    ] as const) {
      const result = reading(text, [named(problem, quote)]);
      expect(result.kept, text).toEqual([]);
      expect(result.doubtful, text).toEqual([]);
      expect(result.withdrawn[0], text).toMatchObject({ problem, quote: text, withdrawn: true }); // prettier-ignore
    }
    // The model says it was ruled out: seen as such, though the rule would believe it.
    const said = reading('No es apendicitis, es una gastroenteritis aguda.', [named('Apendicitis', 'No es apendicitis', true)]); // prettier-ignore
    expect(said.withdrawn).toHaveLength(1);
    // Control.
    const sure = reading('Impresión diagnóstica: faringitis aguda.', [named('Faringitis aguda', 'faringitis aguda')]); // prettier-ignore
    expect([sure.kept.length, sure.doubtful.length, sure.withdrawn.length, sure.dropped]).toEqual([1, 0, 0, 0]); // prettier-ignore
  });
});

describe('revisión clínica del 24-10-2026 (AS-495, G1)', () => {
  const named = (problem: string, quote: string) => ({ problem, quote, codes: [], ruledOut: null }); // prettier-ignore
  const reading = (text: string, problem: string, quote = text) =>
    backedProblems({ named: [named(problem, quote)], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore

  it('AS-495 G1 excluded, «no se trata de», «no es», negative: ruled out, never registrable', () => {
    for (const [text, problem, quote] of [
      ['No se trata de una neumonía.', 'Neumonía', 'neumonía'],
      [
        'Se excluye neumonía por la radiografía.',
        'Neumonía',
        'neumonía por la radiografía',
      ],
      ['VIH negativo.', 'VIH', 'VIH negativo'],
      [
        'Prueba de dengue negativa, cuadro viral inespecífico.',
        'Dengue',
        'Prueba de dengue negativa',
      ],
    ] as const) {
      expect(reading(text, problem, quote).withdrawn, text).toHaveLength(1);
    }
  });

  it('AS-495 G1 doubted («probable», «dudo», «a descartar») is ámbar with its own reason, never sure', () => {
    for (const [text, problem, quote] of [
      ['Neumonía poco probable.', 'Neumonía', 'Neumonía poco probable'],
      ['Dudo que sea neumonía.', 'Neumonía', 'neumonía'],
      ['Descartar dengue con NS1.', 'Dengue', 'dengue con NS1'],
      [
        'Impresión diagnóstica: probable faringitis aguda.',
        'Faringitis aguda',
        'probable faringitis aguda',
      ],
    ] as const) {
      const result = reading(text, problem, quote);
      expect(result.kept, text).toEqual([]);
      expect(result.doubtful[0], text).toMatchObject({ doubt: 'doubted' });
    }
  });
});

describe('validación tras la revisión clínica (AS-495, 24-10-2026)', () => {
  it('AS-495 ruling out another thing in the sentence does not rule out the problem named (L11)', () => {
    const text = 'Se descarta uso de amoxicilina por antecedente de alergia a la penicilina.'; // prettier-ignore
    const result = backedProblems({ named: [{ problem: 'Alergia a la penicilina', quote: 'antecedente de alergia a la penicilina', codes: [], ruledOut: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
    expect(result.withdrawn).toEqual([]);
  });
});

describe('segunda ronda de la revisión clínica (AS-495, G-d)', () => {
  const reading = (text: string, problem: string, quote: string) =>
    backedProblems({ named: [{ problem, quote, codes: [], ruledOut: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore

  it('AS-495 G-d a ruling-out of another thing, across a comma or a «por», does not rule out the problem', () => {
    for (const [text, problem, quote] of [
      [
        'No tiene fiebre, se diagnostica faringitis aguda.',
        'Faringitis aguda',
        'se diagnostica faringitis aguda',
      ],
      [
        'No presenta disnea, impresiona bronquitis aguda.',
        'Bronquitis aguda',
        'impresiona bronquitis aguda',
      ],
      [
        'Descartamos amoxicilina por alergia a la penicilina.',
        'Alergia a la penicilina',
        'alergia a la penicilina',
      ],
      [
        'Se excluye amoxicilina por alergia a la penicilina.',
        'Alergia a la penicilina',
        'alergia a la penicilina',
      ],
      [
        'Hipertensión arterial, no tiene adherencia al tratamiento.',
        'Hipertensión arterial',
        'Hipertensión arterial',
      ],
      [
        'Dengue sin signos de alarma, NS1 positivo.',
        'Dengue sin signos de alarma',
        'Dengue sin signos de alarma',
      ],
    ] as const) {
      expect(reading(text, problem, quote).withdrawn, text).toEqual([]);
    }
    // Control: ruled out where it is named.
    expect(reading('No se trata de una neumonía.', 'Neumonía', 'neumonía').withdrawn).toHaveLength(1); // prettier-ignore
    expect(reading('Niega diabetes.', 'Diabetes', 'diabetes').withdrawn).toHaveLength(1); // prettier-ignore
  });
});

describe('tercera ronda de la revisión clínica (AS-495, C2)', () => {
  it('AS-495 C2 «Se descarta por clínica la neumonía» rules it out; the cause after «por» still does not', () => {
    const reading = (text: string, problem: string, quote: string) =>
      backedProblems({ named: [{ problem, quote, codes: [], ruledOut: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }); // prettier-ignore
    expect(reading('Se descarta por clínica la neumonía.', 'Neumonía', 'la neumonía').withdrawn).toHaveLength(1); // prettier-ignore
    expect(reading('Descartamos amoxicilina por alergia a la penicilina.', 'Alergia a la penicilina', 'alergia a la penicilina').withdrawn).toEqual([]); // prettier-ignore
  });
});

describe('cuarta ronda de la revisión clínica (AS-495)', () => {
  it('AS-495 K3 a ruling-out with a long cause before the name still rules it out', () => {
    const text = 'Se descarta por la clínica y rayos X la neumonía.';
    expect(backedProblems({ named: [{ problem: 'Neumonía', quote: 'la neumonía', codes: [], ruledOut: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], restore: (t) => t }).withdrawn).toHaveLength(1); // prettier-ignore
  });
});
