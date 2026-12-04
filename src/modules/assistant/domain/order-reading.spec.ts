import { describe, expect, it } from 'vitest';

import {
  backedExams,
  blockOf,
  offeredCandidates,
  ofTheSpecimenSaid,
  spanIn,
  spokenIn,
  type ReadExam,
} from './order-reading';
import { decisionOf, type SuggestionView } from './suggestion';

/**
 * AS-103, AS-104, AS-105, AS-109. The rules of «Proponer exámenes» that need
 * no model, no database and no clock. Every note and conversation here is
 * invented.
 */
const CATALOGUE = [
  { serviceId: 's-bh', code: 'LAB-BH', name: 'Biometría hemática completa', category: 'LABORATORY' as const }, // prettier-ignore
  { serviceId: 's-glu', code: 'LAB-GLUCOSA-AYUNAS', name: 'Glucosa en ayunas', category: 'LABORATORY' as const }, // prettier-ignore
  { serviceId: 's-emo', code: 'LAB-EMO', name: 'Elemental y microscópico de orina (EMO)', category: 'LABORATORY' as const }, // prettier-ignore
  { serviceId: 's-rx', code: 'IMG-RX-TORAX', name: 'Radiografía de tórax', category: 'IMAGING' as const }, // prettier-ignore
  { serviceId: 's-eco', code: 'IMG-ECO-ABDOMINAL', name: 'Ecografía abdominal', category: 'IMAGING' as const }, // prettier-ignore
  { serviceId: 's-ura', code: 'LAB-UROCULTIVO', name: 'Urocultivo', category: 'LABORATORY' as const }, // prettier-ignore
];

const plan = (text: string) => [{ key: 'plan', text }];
const read = (quote: string, candidates: number[] = [1]): ReadExam => ({
  requested: 'examen',
  quote,
  candidates,
});

describe('the sentence that asks for an exam (AS-103)', () => {
  it('AS-103 keeps an exam whose sentence the note writes, with the note’s own sentence and its section', () => {
    const note = plan('Se solicita biometría hemática y glucosa en ayunas. Control en una semana.'); // prettier-ignore
    const backed = backedExams({
      read: [read('biometría hemática y glucosa en ayunas', [1, 2])],
      cleared: note[0]!.text,
      sections: note,
      transcript: [],
      restore: (text) => text,
    });

    expect(backed.dropped).toBe(0);
    expect(backed.kept).toEqual([
      {
        requested: 'examen',
        quote: 'Se solicita biometría hemática y glucosa en ayunas.',
        candidates: [1, 2],
        origin: { kind: 'note', section: 'plan' },
        named: null, // «examen» is not in the sentence: no title
      },
    ]);
  });

  it('AS-103 an exam the note only mentions —a result it brings, one done before, one not needed— backs nothing; the same exam asked for does', () => {
    const cases = [
      [
        'Trae biometría hemática del mes pasado, normal.',
        'biometría hemática del mes pasado',
      ],
      [
        'Resultado de glucosa en ayunas de 110 mg/dL.',
        'glucosa en ayunas de 110',
      ],
      [
        'Ecografía abdominal previa sin hallazgos.',
        'Ecografía abdominal previa sin hallazgos',
      ],
      [
        'Ya tiene radiografía de tórax de ayer.',
        'radiografía de tórax de ayer',
      ],
      ['No requiere radiografía de tórax.', 'radiografía de tórax'],
      [
        'Urocultivo realizado la semana pasada: negativo.',
        'Urocultivo realizado la semana pasada',
      ],
    ] as const;
    for (const [text, quote] of cases) {
      const note = plan(text);
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: note, transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toEqual([]);
      // AS-492. Not lost: seen in ámbar (or as not asked for), with its sentence.
      expect(backed.dropped, text).toBe(0);
      expect([...backed.doubtful, ...backed.withdrawn].map((each) => each.quote), text).toEqual([text]); // prettier-ignore
    }
    // Positive control: asked for, the same words back a line.
    const asked = 'Se pide radiografía de tórax de control.';
    const backed = backedExams({ read: [read('radiografía de tórax de control')], cleared: asked, sections: plan(asked), transcript: [], restore: (t) => t }); // prettier-ignore
    expect(backed.kept).toHaveLength(1);
  });

  it('AS-103 what denies the exam AFTER the quoted words, or anywhere as a condition or a later visit, backs nothing (review G1)', () => {
    const cases = [
      ['Biometría hemática previa normal.', 'Biometría hemática'],
      ['Ecografía abdominal previa sin hallazgos.', 'Ecografía abdominal'],
      ['Glucosa en ayunas reportada en 110 mg/dL.', 'Glucosa en ayunas'],
      ['Biometría hemática: no requiere por ahora.', 'Biometría hemática'],
      [
        'Se le explicó que la radiografía de tórax no es necesaria.',
        'radiografía de tórax',
      ],
      [
        'Si no mejora en 48 horas, radiografía de tórax.',
        'radiografía de tórax',
      ],
      [
        'Si persiste la fiebre, solicitar biometría hemática.',
        'solicitar biometría hemática',
      ],
      ['Perfil lipídico en el próximo control.', 'Perfil lipídico'],
      ['Ecografía abdominal anterior sin cambios.', 'Ecografía abdominal'],
    ] as const;
    for (const [text, quote] of cases) {
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toEqual([]);
    }
  });

  it('AS-465 an exam asked today to be done before the next visit is kept; one left for the next visit is not', () => {
    const asked = [
      ['Se solicita examen de sangre TSH de control para realizarse unos días antes de la próxima cita.', 'examen de sangre TSH'], // prettier-ignore
      ['Glucosa en ayunas, hacerla antes del próximo control.', 'Glucosa en ayunas'], // prettier-ignore
    ] as const;
    for (const [text, quote] of asked) {
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toHaveLength(1);
    }
    // Control: the next visit itself, as before (review G1).
    for (const [text, quote] of [
      ['TSH en la próxima cita.', 'TSH en la próxima cita'],
      ['Perfil lipídico en el próximo control.', 'Perfil lipídico'],
    ] as const) {
      // prettier-ignore
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toEqual([]);
    }
  });

  it('AS-465 «antes de la próxima cita» is today only when the sentence asks for it; a maybe for later is not (revisión clínica)', () => {
    const later = [
      [
        'Antes de la próxima cita veremos si pedimos TSH.',
        'veremos si pedimos TSH',
      ],
      [
        'Antes del próximo control se valorará TSH según evolución.',
        'se valorará TSH',
      ],
      [
        'TSH antes de la próxima cita solo si reaparece el cansancio.',
        'TSH antes de la próxima cita',
      ],
    ] as const;
    for (const [text, quote] of later) {
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toEqual([]);
    }
    // Control: asked today, to be done before the visit.
    const asked = 'Se solicita TSH para hacerse antes de la próxima cita.';
    expect(backedExams({ read: [read('Se solicita TSH')], cleared: asked, sections: plan(asked), transcript: [], restore: (t) => t }).kept).toHaveLength(1); // prettier-ignore
  });

  it('AS-465 a sentence that asks for the exam today keeps it, whatever it leaves for later (segunda revisión)', () => {
    const asked = [
      [
        'Se solicita urocultivo, se valorará con el resultado.',
        'Se solicita urocultivo',
      ],
      [
        'Se solicita biometría hemática y PCR, según resultados se decide antibiótico.',
        'Se solicita biometría hemática y PCR',
      ],
      [
        'Se solicita radiografía de tórax hoy y veremos si requiere hospitalización.',
        'Se solicita radiografía de tórax hoy',
      ],
    ] as const;
    for (const [text, quote] of asked) {
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toHaveLength(1);
    }
  });

  it('AS-465 a maybe for later is judged in the clause of each exam: the one asked passes, the one left for later does not (tercera revisión)', () => {
    const cases = [
      [
        'Se solicita biometría hemática; se valorará tomografía según evolución.',
        'se valorará tomografía',
      ],
      [
        'Se solicita biometría hemática, veremos si hace falta tomografía.',
        'veremos si hace falta tomografía',
      ],
    ] as const;
    for (const [text, later] of cases) {
      const backed = backedExams({ read: [read('Se solicita biometría hemática'), read(later)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(
        backed.kept.map((each) => each.quote),
        text,
      ).toHaveLength(1);
      // AS-492. The one left for later is seen in ámbar, not dropped.
      expect(backed.dropped, text).toBe(0);
      expect(backed.doubtful.map((each) => each.doubt), text).toEqual(['later']); // prettier-ignore
    }
  });

  it('AS-465 a maybe for later anywhere in the sentence drops the exam whose own clause does not ask for it (cuarta revisión)', () => {
    const later = [
      [
        'Tomografía de tórax, se valorará según evolución.',
        'Tomografía de tórax',
      ],
      [
        'Tomografía, si reaparece el dolor.',
        'Tomografía, si reaparece el dolor',
      ],
      ['Se valorará, con la evolución, una tomografía.', 'una tomografía'],
    ] as const;
    for (const [text, quote] of later) {
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toEqual([]);
    }
    // Control: the clause that asks for it today.
    const asked = 'Se solicita urocultivo, se valorará con el resultado.';
    expect(backedExams({ read: [read('Se solicita urocultivo')], cleared: asked, sections: plan(asked), transcript: [], restore: (t) => t }).kept).toHaveLength(1); // prettier-ignore
  });

  it('AS-103 a request that only shares a word with a denial is kept: «ya que tiene», and the clause after a result (review 3)', () => {
    const asked = [
      [
        'Se solicita biometría hemática ya que tiene fiebre.',
        'biometría hemática',
      ],
      [
        'Trae EMO normal, se solicita urocultivo con antibiograma.',
        'urocultivo con antibiograma',
      ],
      ['Glucosa en ayunas y control con resultados.', 'Glucosa en ayunas'],
    ] as const;
    for (const [text, quote] of asked) {
      const backed = backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }); // prettier-ignore
      expect(backed.kept, text).toHaveLength(1);
    }
  });

  it('AS-103 a quote of the whole sentence is judged by the clause of the words that name the exam (measured 12-10-2026)', () => {
    const text = 'Trae EMO normal, se solicita urocultivo con antibiograma.';
    const run = (requested: string) =>
      backedExams({ read: [{ requested, quote: text.slice(0, -1), candidates: [1] }], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }).kept; // prettier-ignore
    expect(run('urocultivo con antibiograma')).toHaveLength(1);
    expect(run('EMO')).toEqual([]);
  });

  it('AS-103 a sentence that is not in the note, or is too short to mean anything, backs nothing', () => {
    const text = 'Se solicita biometría hemática.';
    const run = (quote: string) =>
      backedExams({ read: [read(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }).kept; // prettier-ignore
    expect(run('se solicita hemograma')).toEqual([]);
    expect(run('biometría')).toEqual([]);
    expect(run('solicita biometría hemática')).toHaveLength(1);
  });

  it('AS-103 a sentence of the conversation carries the stretch it was said in, across two segments', () => {
    const transcript = [
      { startMs: 0, endMs: 4_000, text: 'Buenos días, cuénteme qué le pasa.' },
      { startMs: 4_000, endMs: 9_500, text: 'Le voy a pedir una ecografía' },
      {
        startMs: 9_500,
        endMs: 12_000,
        text: 'abdominal para ver la vesícula.',
      },
    ];
    const cleared = transcript.map((each) => each.text).join('\n');
    const backed = backedExams({
      read: [read('pedir una ecografía abdominal', [5])],
      cleared,
      sections: [],
      transcript,
      restore: (t) => t,
    });

    expect(backed.kept).toEqual([
      {
        requested: 'examen',
        quote: 'Le voy a pedir una ecografía abdominal para ver la vesícula.',
        candidates: [5],
        origin: { kind: 'transcript', fromMs: 4_000, toMs: 12_000 },
        named: null,
      },
    ]);
  });

  it('AS-103 the note is searched before the conversation, and the placeholders the model kept are put back', () => {
    const text = 'Biometría hemática a [PERSONA_1] mañana.';
    const backed = backedExams({
      read: [read('Biometría hemática a [PERSONA_1]')],
      cleared: text,
      sections: plan('Biometría hemática a Rosa mañana.'),
      transcript: [
        { startMs: 0, endMs: 1_000, text: 'Biometría hemática a Rosa' },
      ],
      restore: (t) => t.replace('[PERSONA_1]', 'Rosa'),
    });
    expect(backed.kept[0]?.origin).toEqual({ kind: 'note', section: 'plan' });
    expect(backed.kept[0]?.quote).toBe('Biometría hemática a Rosa mañana.');
  });
});

describe('an exam quoted with more than its sentence, and asked «previo a la cita» (AS-476, AS-477)', () => {
  const tsh = (quote: string): ReadExam => ({
    requested: 'TSH',
    quote,
    candidates: [1],
  });
  const kept = (text: string, quote: string) =>
    backedExams({ read: [tsh(quote)], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }).kept; // prettier-ignore

  it('AS-476 (ronda 4) a copy of several sentences backs no exam, as on main', () => {
    const text = 'Control en tres meses. Se solicita TSH de control.';
    expect(kept(text, text)).toEqual([]);
  });

  it('AS-477 an exam asked today to be done «previo a la cita» is kept; one done before is not', () => {
    // The plan of the test consultation of 22-10-2026.
    const text = 'Tratamiento continuo sin suspender. Se solicita examen de sangre TSH de control previo a la cita.'; // prettier-ignore
    expect(kept(text, 'Se solicita examen de sangre TSH de control previo a la cita.')).toHaveLength(1); // prettier-ignore
    expect(kept(text, text)).toEqual([]); // ronda 4: two sentences, as on main
    expect(kept('TSH de control, realizarla previo al próximo control.', 'TSH de control')).toHaveLength(1); // prettier-ignore
    // Controls: a past exam, and one left for the visit itself.
    expect(kept('TSH previa normal.', 'TSH previa normal')).toEqual([]);
    expect(kept('Trae TSH previa a la consulta, normal.', 'TSH previa a la consulta')).toEqual([]); // prettier-ignore
    expect(kept('TSH en la próxima cita.', 'TSH en la próxima cita')).toEqual([]); // prettier-ignore
  });
});

describe('ronda 2: an exam the copy cancels (AS-476, AS-103)', () => {
  it('AS-476 a sentence of the copy that cancels the exam, or says it is done, drops it', () => {
    for (const text of [
      'Se solicita TSH. Mejor cancelamos la TSH, la trajo la semana pasada.',
      'Se solicita TSH. Ya se la hizo el lunes.',
      'Se solicita TSH. Mejor no la pedimos.',
      'Se solicita biometría hemática. La biometría hemática ya la trae de ayer, no hace falta.',
    ]) {
      const requested = text.includes('biometría')
        ? 'biometría hemática'
        : 'TSH';
      expect(backedExams({ read: [{ requested, quote: text, candidates: [1] }], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }).kept, text).toEqual([]); // prettier-ignore
    }
  });
});

describe('ronda 3: an exam called off in other words (AS-476)', () => {
  it('AS-476 any negative or «ya…» word in another sentence of the copy drops the exam', () => {
    for (const second of [
      'Mejor la dejamos para después.',
      'Ya tiene una de ayer.',
      'No es necesaria por ahora.',
      'Ya se la hicieron.',
      'Olvidemos eso.',
    ]) {
      const text = `Se solicita biometría hemática. ${second}`;
      expect(backedExams({ read: [{ requested: 'biometría hemática', quote: text, candidates: [1] }], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }).kept, text).toEqual([]); // prettier-ignore
    }
  });
});

describe('ronda final: «previo a la cita» only for the exam asked in its own clause (AS-477, G3)', () => {
  const ask = (text: string, requested: string, quote = requested) =>
    backedExams({ read: [{ requested, quote, candidates: [1] }], cleared: text, sections: plan(text), transcript: [], restore: (t) => t }).kept; // prettier-ignore
  it('AS-477 a past exam «previo a la cita» beside one asked, or in a clause with a negation or a result, is not asked', () => {
    expect(ask('Se solicita TSH y no se repite la glucosa previa a la cita.', 'glucosa', 'la glucosa previa a la cita')).toEqual([]); // prettier-ignore
    expect(ask('Solicito perfil lipídico, la TSH previa a la consulta salió alta.', 'TSH', 'la TSH previa a la consulta')).toEqual([]); // prettier-ignore
    expect(ask('Solicito glucosa, el hemograma previo a la cita estaba normal.', 'hemograma', 'el hemograma previo a la cita')).toEqual([]); // prettier-ignore
    // Controls: asked in its own clause, and the exam asked beside the result.
    expect(ask('Se solicita examen de sangre TSH de control previo a la cita.', 'TSH', 'examen de sangre TSH')).toHaveLength(1); // prettier-ignore
    expect(ask('Glucosa en ayunas, hacerla antes del próximo control.', 'Glucosa en ayunas')).toHaveLength(1); // prettier-ignore
    expect(ask('Solicito perfil lipídico, la TSH previa a la consulta salió alta.', 'perfil lipídico')).toHaveLength(1); // prettier-ignore
  });
});

describe('the candidates offered (AS-104)', () => {
  it('AS-104 keeps only the numbers it was offered, once each, at most five, in the model’s order', () => {
    expect(offeredCandidates([4, 9, 0, 4, 1, -2, 2.5], CATALOGUE).map((each) => each.code)).toEqual(['IMG-RX-TORAX', 'LAB-BH']); // prettier-ignore
    expect(offeredCandidates([1, 2, 3, 4, 5, 6], CATALOGUE)).toHaveLength(5);
    expect(offeredCandidates([], CATALOGUE)).toEqual([]);
  });
});

describe('why a candidate cannot be accepted now (AS-105, AS-106)', () => {
  it('AS-106 an exam already on a live order of the attention says so; another one does not', () => {
    const ordered = new Set(['LAB-BH']);
    expect(blockOf(CATALOGUE[0]!, ordered)).toBe('in-order');
    expect(blockOf(CATALOGUE[1]!, ordered)).toBeNull();
  });
});

describe('the distance of an accepted exam (AS-109, AS-022)', () => {
  const suggestion: SuggestionView = {
    id: 'p1',
    encounterId: 'e1',
    aiRunId: 'r1',
    kind: 'order-item',
    proposal: { codes: ['LAB-BH', 'LAB-GLUCOSA-AYUNAS'], quote: 'x' },
    sources: [],
    status: 'PROPOSED',
    distance: null,
    record: null,
    proposedAt: new Date(0),
    decidedBy: null,
    decidedAt: null,
  };

  it('AS-109 choosing any of the candidates is «tal cual» (0) and keeps which one; an exam that was not proposed is «con cambios» (1)', () => {
    expect(decisionOf(suggestion, { outcome: 'accept', recordId: 'o1', saved: 'LAB-GLUCOSA-AYUNAS' })).toEqual({ status: 'ACCEPTED', distance: 0, record: { kind: 'service_order', id: 'o1' }, acceptedCode: 'LAB-GLUCOSA-AYUNAS' }); // prettier-ignore
    expect(decisionOf(suggestion, { outcome: 'accept', recordId: 'o1', saved: 'LAB-EMO' }).distance).toBe(1); // prettier-ignore
  });
});

describe('the words that name each exam (AS-115)', () => {
  it('AS-115 cuts the physician’s own words out of the sentence shown, without case or accents, as whole words', () => {
    const text =
      'Se solicita  biometría hemática, GLUCOSA en ayunas y radiografía de tórax.';
    const span = (words: string) => {
      const at = spanIn(text, words);
      return at && text.replace(/\s+/g, ' ').slice(at.start, at.start + at.length); // prettier-ignore
    };
    expect(span('glucosa en ayunas')).toBe('GLUCOSA en ayunas');
    expect(span('Biometria Hematica')).toBe('biometría hemática');
    // Not there, part of a word, or too short to mean anything: no title.
    expect(span('hemograma')).toBeNull();
    expect(span('ayun')).toBeNull();
    expect(span('de')).toBeNull();
  });

  it('AS-115 a line said aloud keeps where it was named in its stretch, and no word of it', () => {
    const transcript = [{ startMs: 0, endMs: 5_000, text: 'Le voy a pedir una ecografía abdominal.' }]; // prettier-ignore
    const backed = backedExams({
      read: [{ requested: 'ecografía abdominal', quote: 'pedir una ecografía abdominal', candidates: [5] }], // prettier-ignore
      cleared: transcript[0]!.text,
      sections: [],
      transcript,
      restore: (t) => t,
    });
    expect(backed.kept[0]!.named).toEqual({ start: 19, length: 19 });
  });
});

describe('lo que la barrera quitaba se propone en ámbar, lo no pedido se ve (AS-492, D-293)', () => {
  const exam = (requested: string, quote: string, mentionedOnly: boolean | null = null) => ({ requested, quote, candidates: [1], mentionedOnly }); // prettier-ignore
  const reading = (text: string, exams: ReturnType<typeof exam>[]) =>
    backedExams({ read: exams, cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore

  it('AS-492 a past exam, one for later or on a condition, and one after a negation are proposed in ámbar with their reason', () => {
    const cases: [string, string, string][] = [
      ['Biometría hemática previa normal.', 'Biometría hemática', 'previous'],
      ['Trae EMO normal de hace dos semanas.', 'EMO normal', 'previous'],
      ['Se solicita TSH previo a la cita porque está cansada.', 'TSH', 'previous'],
      ['Tomografía de tórax, se valorará según evolución.', 'Tomografía de tórax', 'later'],
      ['Si persiste la fiebre, radiografía de tórax.', 'radiografía de tórax', 'later'],
      ['Ecografía abdominal en el próximo control.', 'Ecografía abdominal', 'later'],
    ]; // prettier-ignore
    // The model copied only what follows the negation: «sin» governs it.
    cases.push(['Sin fiebre, solicito biometría hemática.', 'biometría hemática', 'negation']); // prettier-ignore
    for (const [text, requested, doubt] of cases) {
      const quote = doubt === 'negation' ? 'solicito biometría hemática' : text;
      const result = reading(text, [exam(requested, quote)]);
      expect(result.kept, text).toEqual([]);
      expect(result.withdrawn, text).toEqual([]);
      expect(result.doubtful[0], text).toMatchObject({ doubt, quote: text, origin: { kind: 'note', section: 'planTratamiento' } }); // prettier-ignore
    }
  });

  it('AS-492 a copy of two sentences is in ámbar by the sentence that names the exam; one the model marks as only mentioned too', () => {
    const copied = reading('Dolor lumbar de tres días. Se solicita EMO.', [exam('EMO', 'Dolor lumbar de tres días. Se solicita EMO.')]); // prettier-ignore
    expect(copied.doubtful[0]).toMatchObject({ doubt: 'copied-with-more', quote: 'Se solicita EMO.' }); // prettier-ignore
    const mentioned = reading('Se solicita EMO de control.', [exam('EMO', 'Se solicita EMO de control.', true)]); // prettier-ignore
    expect(mentioned.kept).toEqual([]);
    expect(mentioned.doubtful[0]).toMatchObject({ doubt: 'mentioned' });
  });

  it('AS-492 one the sentence says is not asked for is seen as not ordered; a control asked for today stays sure', () => {
    for (const text of [
      'No requiere radiografía de tórax.',
      'No se solicita EMO por ahora.',
      'Sin necesidad de ecografía abdominal.',
    ]) {
      const requested = /radiografía de tórax|EMO|ecografía abdominal/.exec(
        text,
      )![0];
      const result = reading(text, [exam(requested, text)]);
      expect(result.kept, text).toEqual([]);
      expect(result.doubtful, text).toEqual([]);
      expect(result.withdrawn[0], text).toMatchObject({ quote: text, withdrawn: true }); // prettier-ignore
    }
    const control = reading('Se solicita TSH de control.', [exam('TSH', 'Se solicita TSH de control.')]); // prettier-ignore
    expect(control.kept).toHaveLength(1);
    expect([control.doubtful.length, control.withdrawn.length, control.dropped]).toEqual([0, 0, 0]); // prettier-ignore
  });
});

describe('revisión clínica del 24-10-2026 (AS-492, G2)', () => {
  const exam = (requested: string, quote: string) => ({ requested, quote, candidates: [1], mentionedOnly: null }); // prettier-ignore
  const reading = (text: string, requested: string, quote = text) =>
    backedExams({ read: [exam(requested, quote)], cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore

  it('AS-492 G2 an exam cancelled, not to be asked or taken back in its clause is not ordered', () => {
    for (const text of [
      'No vamos a pedir radiografía de tórax por el embarazo.',
      'Radiografía de tórax no, está embarazada.',
      'Se suspende la radiografía de tórax.',
      'Cancelar la radiografía de tórax.',
      'Evitar radiografía de tórax por el embarazo.',
      'No pido radiografía de tórax.',
      'Mejor no pedir radiografía de tórax.',
      'Descartamos pedir radiografía de tórax.',
    ]) {
      const result = reading(text, 'radiografía de tórax');
      expect(result.kept, text).toEqual([]);
      expect(result.withdrawn, text).toHaveLength(1);
    }
  });

  it('AS-492 G2 the next sentence that may take it back makes it ámbar «Se dijo después»; a control stays sure', () => {
    const text = 'Se solicita radiografía de tórax. Mejor no, está embarazada.';
    const result = reading(text, 'radiografía de tórax', 'Se solicita radiografía de tórax.'); // prettier-ignore
    expect(result.kept).toEqual([]);
    expect(result.doubtful[0]).toMatchObject({ doubt: 'said-after', after: 'Mejor no, está embarazada.' }); // prettier-ignore
    const control = 'Se solicita radiografía de tórax. Acudir en ayunas.';
    expect(reading(control, 'radiografía de tórax', 'Se solicita radiografía de tórax.').kept).toHaveLength(1); // prettier-ignore
  });
});

describe('validación tras la revisión clínica (AS-492, 24-10-2026)', () => {
  it('AS-492 advice said after an exam («Evitar cargar peso», «Acudir en ayunas») leaves it sure (L90)', () => {
    for (const after of [
      'Aplicar compresas tibias y evitar cargar peso.',
      'Acudir en ayunas para el examen.',
      'Control con los resultados.',
    ]) {
      // prettier-ignore
      const text = `Se solicita radiografía de columna lumbosacra. ${after}`;
      const result = backedExams({ read: [{ requested: 'radiografía de columna lumbosacra', quote: 'Se solicita radiografía de columna lumbosacra.', candidates: [1], mentionedOnly: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore
      expect(result.kept, after).toHaveLength(1);
    }
  });
});

describe('pedir para descartar (AS-492)', () => {
  it('AS-492 an exam asked «para descartar» something is asked for today', () => {
    const text =
      'Vamos a sacar una radiografía del tobillo para descartar fractura.';
    const result = backedExams({ read: [{ requested: 'radiografía del tobillo', quote: text, candidates: [1], mentionedOnly: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore
    expect(result.kept).toHaveLength(1);
  });
});

describe('segunda ronda de la revisión clínica (AS-492, G-c, G-e)', () => {
  const reading = (text: string) =>
    backedExams({ read: [{ requested: 'radiografía de tórax', quote: 'Se solicita radiografía de tórax.', candidates: [1], mentionedOnly: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore

  it('AS-492 G-c an exam taken back without its whole name, or replaced, is never sure', () => {
    for (const second of [
      'Cancela la radiografía.',
      'Omitir la radiografía.',
      'Quita la placa.',
      'Bórrala.',
      'Eso no, ya se la hizo la semana pasada.',
      'Se cambia por resonancia magnética de cráneo.',
      'Pensándolo bien, solo la biometría.',
    ]) {
      // prettier-ignore
      expect(reading(`Se solicita radiografía de tórax. ${second}`).kept, second).toEqual([]); // prettier-ignore
    }
  });

  it('AS-492 G-e what is said of the patient after it leaves it sure', () => {
    for (const second of [
      'Paciente no alérgica a medicamentos.',
      'Embarazo de 10 semanas.',
      'No consumir alimentos grasos.',
    ]) {
      // prettier-ignore
      expect(reading(`Se solicita radiografía de tórax. ${second}`).kept, second).toHaveLength(1); // prettier-ignore
    }
  });
});

describe('tercera ronda de la revisión clínica (AS-492, G4)', () => {
  it('AS-492 G4 an exam taken back two sentences later is never sure; one not named later stays', () => {
    const run = (text: string) =>
      backedExams({ read: [{ requested: 'Biometría hemática', quote: 'Biometría hemática.', candidates: [1], mentionedOnly: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore
    expect(run('Biometría hemática. Paracetamol 500 mg. Cancela la biometría.').kept).toEqual([]); // prettier-ignore
    expect(run('Biometría hemática. Paracetamol 500 mg. Suspender ibuprofeno.').kept).toHaveLength(1); // prettier-ignore
  });
});

describe('revalidación tras la tercera ronda (AS-492)', () => {
  it('AS-492 a control with the results, or on a condition, after the exam leaves it sure (L16)', () => {
    const text = 'Se solicita examen coproparasitario. Control con resultados de coproparasitario o si persiste sin mejoría del apetito.'; // prettier-ignore
    const result = backedExams({ read: [{ requested: 'coproparasitario', quote: 'Se solicita examen coproparasitario.', candidates: [1], mentionedOnly: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore
    expect(result.kept).toHaveLength(1);
  });
});

describe('cuarta ronda de la revisión clínica (AS-492)', () => {
  it('AS-492 «Sí, cancela…» and a cancel on a condition never leave the exam green', () => {
    for (const second of [
      'Sí, cancela la biometría.',
      'Si persiste fiebre, la biometría se suspende.',
      'Si no mejora, cancelamos la biometría.',
    ]) {
      // prettier-ignore
      const text = `Se solicita biometría hemática. ${second}`;
      const result = backedExams({ read: [{ requested: 'biometría hemática', quote: 'Se solicita biometría hemática.', candidates: [1], mentionedOnly: null }], cleared: text, sections: [{ key: 'planTratamiento', text }], transcript: [], restore: (t) => t }); // prettier-ignore
      expect(result.kept, second).toEqual([]);
    }
  });
});

describe('the specimen said (AS-104, consulta del 26-10-2026)', () => {
  const serum = { name: 'Creatinina sérica' };
  const urine = { name: 'Depuración de creatinina en orina de 24 horas' };

  it('AS-104 «exámenes de sangre: creatinina» offers the serum one, not the urine one', () => {
    expect(ofTheSpecimenSaid([serum, urine], 'Se solicitan exámenes de sangre: creatinina, electrolitos y perfil lipídico en ayunas.')).toEqual([serum]); // prettier-ignore
  });

  it('AS-104 with no specimen said, or urine said too, every candidate stays', () => {
    expect(ofTheSpecimenSaid([serum, urine], 'Se solicita creatinina.')).toEqual([serum, urine]); // prettier-ignore
    expect(ofTheSpecimenSaid([serum, urine], 'Exámenes de sangre y orina: creatinina.')).toEqual([serum, urine]); // prettier-ignore
    expect(ofTheSpecimenSaid([urine], 'Exámenes de sangre: creatinina.')).toEqual([urine]); // prettier-ignore
  });
});

describe('AS-650 lo dicho en una cita, tras C6', () => {
  it('AS-650 se lee aunque C6 deje la línea un poco fuera de la cita', () => {
    const afterC6 = [
      { startMs: 0, endMs: 5_490, text: 'Buenos días, don Luis.' },
      { startMs: 5_490, endMs: 15_970, text: 'Me hicieron una glucosa la semana pasada.' }, // prettier-ignore
    ];
    // Control: la línea cabe entera en la cita original.
    expect(spokenIn({ fromMs: 5_470, toMs: 17_150 }, afterC6)).toBe('Me hicieron una glucosa la semana pasada.'); // prettier-ignore
    // C6 corrió el fin: con «línea entera dentro» desaparecía sin aviso.
    expect(spokenIn({ fromMs: 5_470, toMs: 15_900 }, afterC6)).toBe('Me hicieron una glucosa la semana pasada.'); // prettier-ignore
    expect(spokenIn({ fromMs: 20_000, toMs: 21_000 }, afterC6)).toBe('');
  });
});
