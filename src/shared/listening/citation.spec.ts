import { describe, expect, it } from 'vitest';

import { citedLine, overlapping, transcriptVersion } from './citation';

/** The turns of `consulta-2` before and after C6 moved their edges (investigacion/escucha-de-raiz.md §2.1). */
const BEFORE = [
  {
    startMs: 0,
    endMs: 5_470,
    speaker: 'PROFESSIONAL',
    text: 'Buenos días, don Luis.',
  },
  {
    startMs: 5_470,
    endMs: 17_150,
    speaker: 'PATIENT',
    text: 'Vengo por la presión, en casa me sale 150, 155.',
  },
  {
    startMs: 17_150,
    endMs: 37_560,
    speaker: 'PROFESSIONAL',
    text: '¿Qué medicamentos está tomando?',
  },
  {
    startMs: 37_560,
    endMs: 45_000,
    speaker: 'PATIENT',
    text: 'Losartán de 50 todas las mañanas.',
  },
];
const AFTER_C6 = [
  {
    startMs: 0,
    endMs: 5_490,
    speaker: 'PROFESSIONAL',
    text: 'Buenos días, don Luis.',
  },
  {
    startMs: 5_490,
    endMs: 15_970,
    speaker: 'PATIENT',
    text: 'Vengo por la presión, en casa me sale 150, 155.',
  },
  {
    startMs: 15_970,
    endMs: 38_440,
    speaker: 'PROFESSIONAL',
    text: '¿Qué medicamentos está tomando?',
  },
  {
    startMs: 38_440,
    endMs: 44_800,
    speaker: 'PATIENT',
    text: 'Losartán de 50 todas las mañanas.',
  },
];

describe('AS-650 — una cita se resuelve por la línea que más se solapa', () => {
  it('AS-650: la cita 5 470–17 150 sigue en la frase del paciente cuando C6 la deja en 5 490–15 970', () => {
    const cite = { fromMs: 5_470, toMs: 17_150 };
    expect(citedLine(cite, BEFORE)?.startMs).toBe(5_470);
    expect(citedLine(cite, AFTER_C6)?.startMs).toBe(5_490);
  });

  it('AS-650: «Losartán» citado en 37 560–45 000 abre la respuesta, no la pregunta, con el borde corrido 880 ms', () => {
    const line = citedLine({ fromMs: 37_560, toMs: 45_000 }, AFTER_C6);
    expect(line?.text).toBe('Losartán de 50 todas las mañanas.');
  });

  it('AS-650: a igual solape, la primera; sin solape, ninguna', () => {
    const lines = [
      { startMs: 0, endMs: 1_000 },
      { startMs: 1_000, endMs: 2_000 },
    ];
    expect(citedLine({ fromMs: 500, toMs: 1_500 }, lines)?.startMs).toBe(0);
    expect(citedLine({ fromMs: 2_000, toMs: 3_000 }, lines)).toBeNull();
    expect(citedLine({ fromMs: 0, toMs: 1_000 }, [])).toBeNull();
  });

  it('AS-650: lo que se lee de una cita es su línea y las que caen en ella más de la mitad, aunque no quepan enteras', () => {
    // Control: con la regla anterior («línea entera dentro») no quedaba ninguna.
    const moved = { fromMs: 5_470, toMs: 15_900 };
    expect(AFTER_C6.filter((line) => line.startMs >= moved.fromMs && line.endMs <= moved.toMs)).toEqual([]); // prettier-ignore
    // Los 20 ms de «Buenos días» que roza no se leen como parte de la cita.
    expect(overlapping(moved, AFTER_C6).map((line) => line.startMs)).toEqual([5_490]); // prettier-ignore
    // Una cita de dos líneas sigue leyendo las dos tras correrse los bordes.
    expect(overlapping({ fromMs: 5_470, toMs: 37_560 }, AFTER_C6).map((line) => line.startMs)).toEqual([5_490, 15_970]); // prettier-ignore
  });

  it('AS-650: un roce de borde (fin igual al inicio) no es solape', () => {
    expect(overlapping({ fromMs: 5_490, toMs: 15_970 }, AFTER_C6).map((line) => line.startMs)).toEqual([5_490]); // prettier-ignore
  });
});

describe('AS-649 — la versión de la transcripción', () => {
  it('AS-649: la misma transcripción da la misma versión, en hexadecimal de 64', () => {
    const version = transcriptVersion(BEFORE);
    expect(version).toMatch(/^[0-9a-f]{64}$/);
    expect(transcriptVersion(BEFORE.map((line) => ({ ...line })))).toBe(
      version,
    );
  });

  it('AS-649: un borde movido, una voz cambiada o una palabra corregida dan otra, aunque el fin no cambie', () => {
    const version = transcriptVersion(BEFORE);
    const edge = BEFORE.map((line, i) => (i === 1 ? { ...line, endMs: 17_100 } : line)); // prettier-ignore
    const voice = BEFORE.map((line, i) => (i === 3 ? { ...line, speaker: 'PROFESSIONAL' } : line)); // prettier-ignore
    const word = BEFORE.map((line, i) => (i === 3 ? { ...line, text: 'Losartán de 100 todas las mañanas.' } : line)); // prettier-ignore
    for (const other of [edge, voice, word]) {
      expect(other.at(-1)?.endMs).toBe(BEFORE.at(-1)?.endMs);
      expect(transcriptVersion(other)).not.toBe(version);
    }
  });

  it('AS-649: sin voz no es lo mismo que una voz', () => {
    const none = BEFORE.map((line) => ({ ...line, speaker: null }));
    expect(transcriptVersion(none)).not.toBe(transcriptVersion(BEFORE));
  });
});

describe('AS-650 a cite of one instant', () => {
  const lines = [
    { startMs: 0, endMs: 1_000 },
    { startMs: 1_000, endMs: 2_000 },
  ];

  it('AS-650 is the line that holds it; an instant between lines, none', () => {
    expect(citedLine({ fromMs: 1_500, toMs: 1_500 }, lines)).toBe(lines[1]);
    expect(citedLine({ fromMs: 1_000, toMs: 1_000 }, lines)).toBe(lines[1]);
    expect(citedLine({ fromMs: 2_500, toMs: 2_500 }, lines)).toBeNull();
    expect(overlapping({ fromMs: 500, toMs: 500 }, lines)).toEqual([lines[0]]);
  });
});
