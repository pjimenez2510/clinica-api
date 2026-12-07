import { describe, expect, it, vi } from 'vitest';

import { PseudonymizerFailedError } from '../domain/assistant.errors';
import { unshiftDates } from '../../../shared/language-model/date-restore';
import { failedBarrier } from '../domain/patient-instructions-reading';

import type { LlmClient } from '../../../shared/language-model/llm-client.port';
import type { SheetSource } from '../../../shared/clinical/patient-sheet.port';
import type { Pseudonymizer } from '../../../shared/language-model/pseudonymizer.port';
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

  it('AS-558 AS-412 the dates come back moved back: the quote is found in the source, and the text says the day written', async () => {
    const said = 'Control el 05/11/2026 en ayunas'; // fecha-fija: dato del texto, no se compara con el reloj
    const moved = (text: string) => unshiftDates(text, -30);
    const source = { ...SOURCE, plan: `${said}.` };
    const pseudonymize = vi.fn().mockResolvedValue({ cleared: moved(`<fuente>\n## Plan\n${said}.\n</fuente>`), replacements: [], dateShiftDays: 30 }); // prettier-ignore
    const generate = vi.fn().mockResolvedValue({
      value: { condition: [], avoid: [], warningSigns: [], returnWhen: [{ text: moved('Vuelva el 05/11/2026 en ayunas.'), quote: moved(said) }] }, // prettier-ignore
      runId: 'run-1',
    });

    const read = await readPatientSheet({ pseudonymizer: { pseudonymize }, llm: { generate } }, { ...input, source }); // prettier-ignore

    const [sentence] = read.proposed.returnWhen;
    expect(sentence).toEqual({
      text: 'Vuelva el 05/11/2026 en ayunas.',
      quote: said,
    }); // fecha-fija: dato del texto
    expect(failedBarrier(sentence!, read.text, new Set())).toBeNull();
  });

  it('AS-447 asks with pi-3, and one signal bounds the pseudonymizer and the model', async () => {
    const pseudonymizer = clearing('[PERSONA_1] debe beber abundante agua.');
    const llm = answering();
    const signal = new AbortController().signal;

    await readPatientSheet({ pseudonymizer: pseudonymizer.port, llm: llm.port }, { ...input, signal }); // prettier-ignore

    expect(pseudonymizer.pseudonymize.mock.calls[0]![1]).toBe(signal);
    expect(llm.generate.mock.calls[0]![0]).toMatchObject({ promptVersion: 'pi-5', signal }); // prettier-ignore
  });
});
