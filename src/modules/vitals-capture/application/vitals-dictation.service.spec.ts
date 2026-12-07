import { describe, expect, it, vi } from 'vitest';

import type {
  CodingContextReader,
  CodingEncounter,
  CodingEncounterStatus,
} from '../../../shared/clinical/coding-context.port';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
} from '../../../shared/domain/errors/encounter-access.errors';

import type { DictationAssistant } from './dictation-assistant';
import {
  MAX_DICTATIONS_IN_FLIGHT,
  MAX_DICTATION_SECONDS,
  VitalsDictationService,
} from './vitals-dictation.service';
import {
  DictationNotHeardError,
  DictationUnavailableError,
} from '../domain/vitals-capture.errors';

const ENCOUNTER_ID = '01900000-0000-7000-8000-000000000001';
const RECORDING = Buffer.from('a recording');

function encounter(status: CodingEncounterStatus = 'OPEN'): CodingEncounter {
  return {
    id: ENCOUNTER_ID,
    patientId: 'p-1',
    siteId: 'site-1',
    practitionerUserId: 'a-doctor',
    status,
    clinicalDate: 'irrelevant',
  };
}

function service(
  found: CodingEncounter | null,
  heard: { text: string; seconds: number } = { text: '', seconds: 0 },
) {
  const reader = { encounter: vi.fn(() => Promise.resolve(found)) };
  const transcriber = { transcribe: vi.fn(() => Promise.resolve(heard)) };
  return {
    reader,
    transcriber,
    service: new VitalsDictationService(
      reader as unknown as CodingContextReader,
      transcriber,
      // AS-457. Without the assistant, the rules read, as always.
      { read: () => Promise.resolve(null) } as unknown as DictationAssistant,
    ),
  };
}

describe('AS-180 AS-185 AS-186 AS-196 VitalsDictationService', () => {
  it('AS-180 reads what clinica-ai heard into a proposal and asks for the attention within the sites given', async () => {
    const {
      service: dictation,
      reader,
      transcriber,
    } = service(encounter(), {
      text: 'Presión 120 sobre 80, pulso 72, frecuencia respiratoria trescientos',
      seconds: 5.2,
    });

    await expect(
      dictation.dictate(ENCOUNTER_ID, RECORDING, { sites: ['site-1'] }),
    ).resolves.toEqual({
      heard:
        'Presión 120 sobre 80, pulso 72, frecuencia respiratoria trescientos',
      signs: { systolicBp: 120, diastolicBp: 80, heartRate: 72 },
      unclear: ['respiratoryRate'],
    });
    expect(reader.encounter).toHaveBeenCalledWith(ENCOUNTER_ID, ['site-1']);
    expect(transcriber.transcribe).toHaveBeenCalledWith(RECORDING, undefined);
  });

  it('AS-185 an attention that does not exist or is out of the sites is not found, and nothing is transcribed', async () => {
    const { service: dictation, transcriber } = service(null);

    await expect(
      dictation.dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' }),
    ).rejects.toBeInstanceOf(AssistantEncounterNotFoundError);
    expect(transcriber.transcribe).not.toHaveBeenCalled();
  });

  it.each([
    'DISCHARGED',
    'COMPLETED',
    'DISCONTINUED',
    'ENTERED_IN_ERROR',
  ] as const)(
    'AS-185 a %s attention takes no dictation, and nothing is transcribed',
    async (status) => {
      const { service: dictation, transcriber } = service(encounter(status));

      await expect(
        dictation.dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' }),
      ).rejects.toBeInstanceOf(AssistantEncounterClosedError);
      expect(transcriber.transcribe).not.toHaveBeenCalled();
    },
  );

  it('AS-185 an attention on hold still takes a dictation (the control of the closed ones)', async () => {
    const { service: dictation } = service(encounter('ON_HOLD'), {
      text: 'pulso 70',
      seconds: 2,
    });

    await expect(
      dictation.dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' }),
    ).resolves.toMatchObject({ signs: { heartRate: 70 } });
  });

  it('AS-186 a recording where no voice was heard says how long it was', async () => {
    const { service: dictation } = service(encounter(), {
      text: '   ',
      seconds: 4.4,
    });

    const error = await dictation
      .dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DictationNotHeardError);
    expect((error as DictationNotHeardError).heard).toEqual({
      kind: 'silent',
      seconds: 4.4,
    });
  });

  it('AS-186 lets no more dictations reach the recogniser at once than its limit, and frees the place after', async () => {
    const { service: dictation, transcriber } = service(encounter());
    const answers: ((heard: { text: string; seconds: number }) => void)[] = [];
    transcriber.transcribe.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );

    const running = Array.from({ length: MAX_DICTATIONS_IN_FLIGHT }, () =>
      dictation.dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const extra = await dictation
      .dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' })
      .catch((caught: unknown) => caught);

    expect(extra).toBeInstanceOf(DictationUnavailableError);
    expect((extra as DictationUnavailableError).reason).toBe('busy');
    answers.forEach((answer) => answer({ text: 'pulso 70', seconds: 2 }));
    await Promise.all(running);
    // Control: once they are done, a new one goes through.
    transcriber.transcribe.mockResolvedValue({ text: 'pulso 70', seconds: 2 });
    await expect(
      dictation.dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' }),
    ).resolves.toMatchObject({ signs: { heartRate: 70 } });
  });

  it('AS-186 hands the screen\u2019s abort on to the transcriber', async () => {
    const { service: dictation, transcriber } = service(encounter(), { text: 'pulso 70', seconds: 2 }); // prettier-ignore
    const gone = new AbortController();

    await dictation.dictate(ENCOUNTER_ID, RECORDING, { sites: 'all' }, gone.signal); // prettier-ignore

    expect(transcriber.transcribe).toHaveBeenCalledWith(RECORDING, gone.signal);
  });

  it('AS-196 tells the screen how long a dictation may last, for a live attention in scope', async () => {
    await expect(
      service(encounter()).service.limits(ENCOUNTER_ID, { sites: 'all' }),
    ).resolves.toEqual({ maxSeconds: MAX_DICTATION_SECONDS });
    await expect(
      service(null).service.limits(ENCOUNTER_ID, { sites: 'all' }),
    ).rejects.toBeInstanceOf(AssistantEncounterNotFoundError);
    expect(MAX_DICTATION_SECONDS).toBe(120);
  });
});
