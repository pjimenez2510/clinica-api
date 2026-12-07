import { describe, expect, it } from 'vitest';

import {
  backedChart,
  type ChartAnswer,
  withUnheardDoubt,
} from './chart-background';
import {
  conversationOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';

/**
 * D-425: the question, a stretch the pass did not hear, then the answer.
 * «No, a nada más» is already in ámbar by the rule (`unbacked`, AS-497);
 * «No, a nada.» the rule backs: that is the one the stretch must undo.
 */
const LINES: TranscriptLine[] = [
  { startMs: 0, endMs: 3_000, text: '¿Es alérgico a algún medicamento?' },
  { startMs: 12_000, endMs: 14_000, text: 'No, a nada.' },
  { startMs: 15_000, endMs: 17_000, text: '¿Es diabético?' },
  { startMs: 17_500, endMs: 18_000, text: 'No.' },
  { startMs: 19_000, endMs: 21_000, text: 'Tengo asma desde niño.' },
];
const HOLE = [{ startMs: 3_000, endMs: 12_000 }];
const same = (text: string) => text;
const answer: ChartAnswer = {
  noKnownAllergies: { source: 'L2' },
  allergies: [],
  history: [
    { kind: 'PERSONAL', description: 'Diabetes mellitus', relative: null, source: 'L3' }, // prettier-ignore
    { kind: 'PERSONAL', description: 'Asma', relative: null, source: 'L5' },
  ],
};
const backed = () =>
  backedChart({
    answer,
    markers: conversationOf(LINES).markers,
    restore: same,
  });

describe('a stretch not heard: denials in ámbar (AS-664, D-425 B)', () => {
  it('AS-664 control: without a stretch not heard, «sin alergias» the rule backs is sure and nothing changes', () => {
    const before = backed();
    expect(before.kept.map((each) => each.text)).toEqual(['Sin alergias conocidas', 'Asma']); // prettier-ignore
    expect(withUnheardDoubt(before, [])).toEqual(before);
  });

  it('AS-664 with a stretch not heard, «sin alergias» goes to ámbar with `unheard`, still registrable with confirmation', () => {
    const after = withUnheardDoubt(backed(), HOLE);
    expect(after.kept.map((each) => each.text)).toEqual(['Asma']);
    expect(after.doubtful).toEqual([
      expect.objectContaining({ kind: 'chart-no-allergy', text: 'Sin alergias conocidas', doubt: 'unheard' }), // prettier-ignore
    ]);
    expect(after.doubtful[0]).not.toHaveProperty('registrable');
  });

  it('AS-664 what is denied carries `unheard` and stays denied; a doubt it had stays', () => {
    const before = backed();
    expect(before.withdrawn.map((each) => each.text)).toEqual(['Diabetes mellitus']); // prettier-ignore
    const after = withUnheardDoubt(before, HOLE);
    expect(after.withdrawn).toEqual([
      expect.objectContaining({ text: 'Diabetes mellitus', withdrawn: true, doubt: 'unheard' }), // prettier-ignore
    ]);

    const unbacked = withUnheardDoubt(
      { kept: [], withdrawn: [], dropped: 0, doubtful: [{ kind: 'chart-no-allergy', text: 'Sin alergias conocidas', fromMs: 0, toMs: 1, doubt: 'unbacked', registrable: false }] }, // prettier-ignore
      HOLE,
    );
    expect(unbacked.doubtful[0]).toMatchObject({ doubt: 'unbacked', registrable: false }); // prettier-ignore
  });

  it('AS-664 an allergy or a history entry the rule backs is not touched by a stretch not heard', () => {
    const after = withUnheardDoubt(backed(), HOLE);
    expect(after.kept).toEqual([expect.not.objectContaining({ doubt: expect.anything() })]); // prettier-ignore
  });
});
