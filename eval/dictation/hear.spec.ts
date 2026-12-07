import { describe, expect, it } from 'vitest';

import { hearAll, RATES, VOICES } from './hear.ts';
import { DictationUnavailableError } from '../../src/modules/vitals-capture/domain/vitals-capture.errors';

const oneCase = [{ id: 'D01', text: 'Pulso ochenta.' }] as never;
const say = () => ({ bytes: Buffer.alloc(0), mimeType: 'audio/wav' }) as never;

describe('hearAll', () => {
  it('a clip clinica-ai could not be reached for is heard again, not the whole run lost', async () => {
    let calls = 0;
    const transcriber = {
      transcribe: async () => {
        calls += 1;
        if (calls === 1) throw new DictationUnavailableError('unreachable');
        return { text: 'Pulso ochenta.', seconds: 1 };
      },
    };
    const heard = await hearAll(oneCase, transcriber as never, say, undefined, 0); // prettier-ignore
    expect(heard).toHaveLength(VOICES.length * RATES.length);
    expect(heard.every((each) => each.text === 'Pulso ochenta.')).toBe(true);
  });

  it('control: still unreachable after the retries, it fails', async () => {
    const transcriber = { transcribe: async () => { throw new DictationUnavailableError('unreachable'); } }; // prettier-ignore
    await expect(hearAll(oneCase, transcriber as never, say, undefined, 0)).rejects.toThrow(); // prettier-ignore
  });
});
