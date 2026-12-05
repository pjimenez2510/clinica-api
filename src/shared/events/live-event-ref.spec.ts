import { describe, expect, it } from 'vitest';

import {
  LIVE_REF_PATTERN,
  LIVE_REF_ROTATION_MS,
  LiveEventRefs,
  keyOfRef,
} from './live-event-ref';

const ENCOUNTER_A = '01990000-0000-7000-8000-0000000000e1';
const ENCOUNTER_B = '01990000-0000-7000-8000-0000000000e2';

function refsAt(start: number) {
  let now = start;
  const refs = new LiveEventRefs(() => now);
  return {
    refs,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('la referencia opaca del aviso encounter', () => {
  it('AU-097: es estable con la misma clave, distinta por atención, y no contiene el identificador', () => {
    const { refs } = refsAt(1_000);
    const a = refs.refOf(ENCOUNTER_A);

    expect(a).toMatch(LIVE_REF_PATTERN);
    expect(refs.refOf(ENCOUNTER_A)).toBe(a);
    expect(refs.refOf(ENCOUNTER_B)).not.toBe(a);
    for (const piece of ENCOUNTER_A.split('-')) {
      expect(a).not.toContain(piece);
    }
  });

  it('AU-097: dos instancias (dos arranques) no comparten clave', () => {
    const one = refsAt(1_000).refs.refOf(ENCOUNTER_A);
    const two = refsAt(1_000).refs.refOf(ENCOUNTER_A);

    expect(keyOfRef(one)).not.toBe(keyOfRef(two));
    expect(one).not.toBe(two);
  });

  it('AU-097: la clave no dura más de 24 h, ni sobrevive a un reloj que vuelve atrás', () => {
    const { refs, advance } = refsAt(10 * LIVE_REF_ROTATION_MS);
    const first = refs.refOf(ENCOUNTER_A);

    advance(LIVE_REF_ROTATION_MS - 1);
    expect(refs.refOf(ENCOUNTER_A)).toBe(first);

    advance(1);
    const second = refs.refOf(ENCOUNTER_A);
    expect(keyOfRef(second)).not.toBe(keyOfRef(first));

    advance(-1);
    expect(keyOfRef(refs.refOf(ENCOUNTER_A))).not.toBe(keyOfRef(second));
  });
});
