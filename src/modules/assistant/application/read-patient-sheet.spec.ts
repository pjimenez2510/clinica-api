import { describe, expect, it, vi } from 'vitest';

import { PseudonymizerFailedError } from '../domain/assistant.errors';

import type { LlmClient } from './llm-client.port';
import type { SheetSource } from './patient-instructions.port';
import type { Pseudonymizer } from './pseudonymizer.port';
import { readPatientSheet } from './read-patient-sheet';

const SOURCE: SheetSource = {
  plan: 'María debe beber abundante agua.',
  diagnoses: ['Infección urinaria'],
  warningSigns: ['Fiebre alta'],
  advice: [],
};

const clearing = (cleared: string) => {
  const pseudonymize = vi.fn().mockResolvedValue({
    cleared,
    replacements: [{ placeholder: '[PERSONA_1]', original: 'María', kind: 'PERSON' }], // prettier-ignore
    dateShiftDays: 0,
  });
  return { pseudonymize, port: { pseudonymize } as Pseudonymizer };
};

const answering = () => {
  const generate = vi.fn().mockResolvedValue({
    value: {
      condition: [{ text: '[PERSONA_1] tiene una infección.', quote: '[PERSONA_1] debe beber abundante agua' }], // prettier-ignore
      avoid: [],
      warningSigns: [],
      returnWhen: [],
    },
    runId: 'run-1',
  });
  return { generate, port: { generate } as unknown as LlmClient };
};

const input = { source: SOURCE, subject: 'p-1', names: ['María'], staff: [] };

describe('AS-411 AS-025 one reading of the sheet', () => {
  it('AS-025 an identifier left in the cleared text fails closed and the model is never asked (control: without it, it is)', async () => {
    const llm = answering();
    await expect(readPatientSheet({ pseudonymizer: clearing('Cédula 1710034065. [PERSONA_1] debe beber abundante agua.').port, llm: llm.port }, input)).rejects.toBeInstanceOf(PseudonymizerFailedError); // prettier-ignore
    expect(llm.generate).not.toHaveBeenCalled();

    await readPatientSheet({ pseudonymizer: clearing('[PERSONA_1] debe beber abundante agua.').port, llm: llm.port }, input); // prettier-ignore
    expect(llm.generate).toHaveBeenCalledTimes(1);
  });

  it('AS-411 the placeholders come back in the text AND in the quote, so the quote is found in the source (AS-412)', async () => {
    const read = await readPatientSheet({ pseudonymizer: clearing('[PERSONA_1] debe beber abundante agua.').port, llm: answering().port }, input); // prettier-ignore

    expect(read.proposed.condition).toEqual([{ text: 'María tiene una infección.', quote: 'María debe beber abundante agua' }]); // prettier-ignore
    expect(read.text).toContain('María debe beber abundante agua.');
  });

  it('AS-447 asks with pi-3, and one signal bounds the pseudonymizer and the model', async () => {
    const pseudonymizer = clearing('[PERSONA_1] debe beber abundante agua.');
    const llm = answering();
    const signal = new AbortController().signal;

    await readPatientSheet({ pseudonymizer: pseudonymizer.port, llm: llm.port }, { ...input, signal }); // prettier-ignore

    expect(pseudonymizer.pseudonymize.mock.calls[0]![1]).toBe(signal);
    expect(llm.generate.mock.calls[0]![0]).toMatchObject({ promptVersion: 'pi-3', signal }); // prettier-ignore
  });
});
