import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AccessAuditRecorder } from '../../../shared/audit/access-audit.port';
import type { CodingContextReader } from '../../../shared/clinical/coding-context.port';
import {
  AssistantNotEncounterOwnerError,
  AssistantNotConfiguredError,
} from '../domain/assistant.errors';
import { PatientInstructionsNotAvailableError } from '../../../shared/domain/errors/patient-instructions.errors';
import { appointmentLine } from '../domain/sheet-control';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';

import type { LlmClient } from '../../../shared/language-model/llm-client.port';
import { PatientInstructionsProposalService } from './patient-instructions-proposal.service';
import type {
  PatientInstructionsStore,
  SheetFacts,
  SheetSource,
  SheetWrite,
  StoredSheet,
} from './patient-instructions.port';
import { PatientInstructionsService } from './patient-instructions.service';
import type { Pseudonymizer } from '../../../shared/language-model/pseudonymizer.port';
import { withStrictTrail } from './export-trail.fixtures';

const DOCTOR = 'user-doctor';

const SOURCE: SheetSource = {
  plan: 'Faringitis aguda. Amoxicilina por siete días. Abundantes líquidos. Control en una semana.', // prettier-ignore
  diagnoses: ['Faringitis aguda, no especificada'],
  warningSigns: ['Si continua con fiebre o no puede tragar'],
  advice: ['Tomar abundante líquido'],
};

const FACTS: SheetFacts = {
  encounterId: 'enc-1',
  siteId: 'site-1',
  practitionerUserId: DOCTOR,
  noteSigned: true,
  clinicalDate: '2026-10-16', // fecha-fija: an opaque label, never compared with a clock
  patientName: 'Rosa María Cedeño',
  practitionerName: 'Ana Villacís',
  lines: [
    {
      genericName: 'Amoxicilina',
      concentration: '500 mg',
      presentation: 'Cápsula',
      doseText: '1 cápsula',
      frequencyText: 'Cada 8 horas',
      routeCode: 'ORAL',
      durationDays: 7,
      quantity: 21,
      instructions: null,
    },
  ],
  prescriptionIds: ['rx-1'],
  warningSigns: SOURCE.warningSigns,
  advice: SOURCE.advice,
  contact: { phone: null, address: null },
};

/** What a model answers, ANOTHER dose of the same medicine among it. */
const ANSWER = {
  condition: [{ text: 'Tiene una infección de la garganta.', quote: 'Faringitis aguda' }], // prettier-ignore
  avoid: [
    { text: 'Tome amoxicilina 2 cápsulas cada 6 horas.', quote: 'Amoxicilina por siete días' }, // prettier-ignore
    { text: 'Tome mucho líquido.', quote: 'Abundantes líquidos' },
  ],
  warningSigns: [{ text: 'Vuelva si la fiebre sigue.', quote: 'Si continua con fiebre' }], // prettier-ignore
  returnWhen: [{ text: 'Vuelva en una semana.', quote: 'Control en una semana' }], // prettier-ignore
};

class Store implements PatientInstructionsStore {
  row: StoredSheet | null = null;
  /** AS-574. The booked control appointment, and the instant it was asked from. */
  control: Date | null = null;
  controlAsked: Date[] = [];
  plan = SOURCE.plan;
  nextControlAt(_: string, after: Date) {
    this.controlAsked.push(after);
    return Promise.resolve(this.control);
  }
  facts() {
    return Promise.resolve(FACTS);
  }
  source() {
    return Promise.resolve(this.signed ? { ...SOURCE, plan: this.plan } : null);
  }
  medicinesAmong(words: readonly string[]) {
    return Promise.resolve(new Set(words.filter((w) => w === 'ibuprofeno')));
  }
  stored() {
    return Promise.resolve(this.row);
  }
  save(write: SheetWrite) {
    this.row = { text: write.text, revision: write.revision + 1, delivered: write.delivered, deliveredAt: write.delivered ? write.at : null }; // prettier-ignore
    return Promise.resolve(this.row);
  }
  constructor(private readonly signed = true) {}
}

const context = {
  encounter: () =>
    Promise.resolve({ id: 'enc-1', patientId: 'p-1', siteId: 'site-1', practitionerUserId: DOCTOR, status: 'DISCHARGED', clinicalDate: '2026-10-16' }), // prettier-ignore
  people: () => Promise.resolve({ patient: [], staff: [] }),
} as unknown as CodingContextReader;

const pseudonymizer: Pseudonymizer = {
  pseudonymize: (input) =>
    Promise.resolve({ cleared: input.text, replacements: [] } as never),
};

const audit = withStrictTrail<AccessAuditRecorder>({ record: () => Promise.resolve() }); // prettier-ignore

function llmAnswering(value: unknown): LlmClient {
  return {
    generate: () =>
      Promise.resolve({ value, provider: 'gemini', model: 'm', requestId: 'r', runId: 'run-1' }), // prettier-ignore
  } as unknown as LlmClient;
}

/** AS-574. The app's clock, as the module injects it. */
const NOW = new Date();
const clock = () => NOW;

const requester = { userId: DOCTOR, readSites: 'all' as const, writeSites: 'all' as const }; // prettier-ignore

describe('AS-411 the proposal of the sheet', () => {
  it('AS-411 AS-413 AS-452 proposes the four prose sections from the source, drops the sentence with a dose its quote does not say, and gives back the receta sign it left out', async () => {
    const service = new PatientInstructionsProposalService(context, new Store(), pseudonymizer, llmAnswering(ANSWER), audit, clock); // prettier-ignore

    const proposal = await service.propose('enc-1', requester);

    expect(proposal).toEqual({
      text: {
        condition: 'Tiene una infección de la garganta.',
        avoid: 'Tome mucho líquido.',
        // «no puede tragar» was left out: the receta's line comes back as
        // written, in place of the sign proposed from it.
        warningSigns: 'Si continua con fiebre o no puede tragar',
        returnWhen: 'Vuelva en una semana.',
      },
      dropped: 1,
      repeated: 0,
      beyond: 0,
      addedSigns: 1,
      colloquial: [],
    });
  });

  it('AS-406 AS-411 even saved and delivered after a model said another dose, the sheet says the dose of the receta', async () => {
    const store = new Store();
    const proposal = await new PatientInstructionsProposalService(context, store, pseudonymizer, llmAnswering(ANSWER), audit, clock).propose('enc-1', requester); // prettier-ignore
    const sheets = new PatientInstructionsService(
      store,
      audit,
      () => new Date(),
    );

    // The physician keeps the model's sentence anyway, by hand.
    const text = { ...proposal.text, avoid: `${proposal.text.avoid}\nTome amoxicilina 2 cápsulas cada 6 horas.` }; // prettier-ignore
    await sheets.save('enc-1', text, 0, requester);
    const delivered = await sheets.deliver('enc-1', 1, requester);

    expect(delivered.sections.medications).toEqual([
      expect.objectContaining({ drug: 'Amoxicilina 500 mg (cápsula)', dose: '1 cápsula', frequency: 'Cada 8 horas', days: 'Durante 7 días' }), // prettier-ignore
    ]);
    expect(store.row?.delivered?.medications[0]).toMatchObject({ dose: '1 cápsula', frequency: 'Cada 8 horas' }); // prettier-ignore
  });

  it('AS-411 only for the professional of the attention, and only once the note is signed', async () => {
    const other = new PatientInstructionsProposalService(context, new Store(), pseudonymizer, llmAnswering(ANSWER), audit, clock); // prettier-ignore
    await expect(other.propose('enc-1', { ...requester, userId: 'someone' })).rejects.toBeInstanceOf(AssistantNotEncounterOwnerError); // prettier-ignore

    const unsigned = new PatientInstructionsProposalService(context, new Store(false), pseudonymizer, llmAnswering(ANSWER), audit, clock); // prettier-ignore
    await expect(unsigned.propose('enc-1', requester)).rejects.toBeInstanceOf(PatientInstructionsNotAvailableError); // prettier-ignore
  });

  it('AS-415 a provider that fails answers its error and the saved sheet does not change', async () => {
    const store = new Store();
    store.row = { text: { condition: 'Lo escrito.', avoid: '', warningSigns: '', returnWhen: '' }, revision: 1, delivered: null, deliveredAt: null }; // prettier-ignore
    const failing = { generate: () => Promise.reject(new AssistantNotConfiguredError()) } as unknown as LlmClient; // prettier-ignore
    const service = new PatientInstructionsProposalService(context, store, pseudonymizer, failing, audit, clock); // prettier-ignore

    await expect(service.propose('enc-1', requester)).rejects.toBeInstanceOf(AssistantNotConfiguredError); // prettier-ignore
    expect(store.row.text.condition).toBe('Lo escrito.');
  });

  it('AS-621 a trail that refuses the EXPORT row answers ASSISTANT_EXPORT_NOT_RECORDED and nothing reaches the pseudonymizer nor the model', async () => {
    const refusing = { record: () => Promise.resolve(), recordOrRefuse: () => Promise.reject(new Error('refused')) }; // prettier-ignore
    const generate = vi.fn().mockResolvedValue({ value: ANSWER, provider: 'gemini', model: 'm', requestId: 'r', runId: 'run-1' }); // prettier-ignore
    const pseudonymize = vi.fn((input: Parameters<typeof pseudonymizer.pseudonymize>[0]) => pseudonymizer.pseudonymize(input)); // prettier-ignore
    const service = new PatientInstructionsProposalService(context, new Store(), { pseudonymize }, { generate }, refusing, clock); // prettier-ignore

    await expect(service.propose('enc-1', requester)).rejects.toMatchObject({ code: 'ASSISTANT_EXPORT_NOT_RECORDED' }); // prettier-ignore
    expect(pseudonymize).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });
});

describe('AS-447 to AS-449 the wording of the sheet (D-290)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AS-447 asks with pi-3, which asks for things to do at home, respectful words, one idea a line and the sign without its generic verb', async () => {
    const generate = vi.fn().mockResolvedValue({ value: ANSWER, provider: 'gemini', model: 'm', requestId: 'r', runId: 'run-1' }); // prettier-ignore
    const service = new PatientInstructionsProposalService(context, new Store(), pseudonymizer, { generate }, audit, clock); // prettier-ignore

    await service.propose('enc-1', requester);

    const asked = generate.mock.calls[0]![0] as { promptVersion: string; system: string }; // prettier-ignore
    expect(asked.promptVersion).toBe('pi-5');
    expect(asked.system).toMatch(/"avoid": qué hacer en casa/);
    expect(asked.system).toMatch(/sin coloquialismos/);
    expect(asked.system).toMatch(/Una idea por línea/);
    expect(asked.system).toMatch(/sin el verbo/);
    expect(asked.system).toMatch(/emergencias, hospital, de inmediato, 911/);
    // Clinical review G1, I1: no sign left out nor merged.
    expect(asked.system).toMatch(
      /no dejes fuera ninguno de la fuente y no unas signos/,
    );
    // The barriers' rules stay (AS-412 to AS-414).
    expect(asked.system).toMatch(/COPIADO LITERALMENTE/);
    expect(asked.system).toMatch(/No nombres ningún medicamento/);
  });

  it('AS-448 AS-449 a repeat is counted apart, a colloquial word is named, and the log says how many without the words', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined); // prettier-ignore
    const answer = {
      ...ANSWER,
      avoid: [
        { text: 'Tome mucho líquido.', quote: 'Abundantes líquidos' },
        { text: 'Tome mucho líquido', quote: 'Tomar abundante líquido' },
        { text: 'No aguante las ganas de hacer pis.', quote: 'Abundantes líquidos' }, // prettier-ignore
      ],
    };
    const service = new PatientInstructionsProposalService(context, new Store(), pseudonymizer, llmAnswering(answer), audit, clock); // prettier-ignore

    const proposal = await service.propose('enc-1', requester);

    expect(proposal.repeated).toBe(1);
    expect(proposal.colloquial).toEqual(['pis']);
    expect(proposal.text.avoid).toBe('Tome mucho líquido.\nNo aguante las ganas de hacer pis.'); // prettier-ignore
    const logged = log.mock.calls.map(([entry]) => entry as Record<string, unknown>); // prettier-ignore
    expect(logged).toContainEqual({ event: 'assistant.patient_instructions.proposed', dropped: 0, repeated: 1, beyond: 0, addedSigns: 1, colloquial: 1, control: 'none' }); // prettier-ignore
    expect(JSON.stringify(logged)).not.toMatch(/pis|líquido/);
  });
});

describe('AS-574 the control date of the sheet is the system’s (D-324 b)', () => {
  const DAY_MS = 24 * 60 * 60_000;
  /** «DD/MM/AAAA» of the clinical day `days` from the clock. */
  const printedIn = (days: number) => clinicalDateOf(new Date(NOW.getTime() + days * DAY_MS)).split('-').reverse().join('/'); // prettier-ignore
  afterEach(() => vi.restoreAllMocks());

  it('AS-574 «Cuándo volver» starts with the next appointment, asked from the app’s clock', async () => {
    const store = new Store();
    store.control = new Date(NOW.getTime() + 12 * DAY_MS);
    const service = new PatientInstructionsProposalService(context, store, pseudonymizer, llmAnswering(ANSWER), audit, clock); // prettier-ignore

    const proposal = await service.propose('enc-1', requester);

    expect(store.controlAsked).toEqual([NOW]);
    // The model's span stays under the appointment: whether it goes when
    // they disagree is D-334 §2, pending the author.
    expect(proposal.text.returnWhen).toBe(`${appointmentLine(store.control)}\nVuelva en una semana.`); // prettier-ignore
  });

  it('AS-574 without an appointment, the Plan’s sentence with its date as written; the model’s with a month is dropped', async () => {
    const store = new Store();
    const day = printedIn(15);
    store.plan = `Faringitis aguda. Abundantes líquidos. Control el ${day} en ayunas.`; // prettier-ignore
    const answer = { ...ANSWER, returnWhen: [{ text: 'Regrese en noviembre.', quote: `Control el ${day} en ayunas` }] }; // prettier-ignore
    const service = new PatientInstructionsProposalService(context, store, pseudonymizer, llmAnswering(answer), audit, clock); // prettier-ignore

    const proposal = await service.propose('enc-1', requester);

    expect(proposal.text.returnWhen).toBe(`Control el ${day} en ayunas.`);
    expect(proposal.dropped).toBe(2);
  });

  it('AS-574 AS-414 a Plan line naming a medicine of the CNMB is not copied (clinical review I1)', async () => {
    const store = new Store();
    store.plan = `Control el ${printedIn(15)}; mientras tanto ibuprofeno 400 mg cada 8 horas.`; // prettier-ignore
    const service = new PatientInstructionsProposalService(context, store, pseudonymizer, llmAnswering(ANSWER), audit, clock); // prettier-ignore

    const proposal = await service.propose('enc-1', requester);

    expect(proposal.text.returnWhen).not.toMatch(/ibuprofeno/);
  });

  it('AS-574 with neither, no line of date: the model’s span alone (control)', async () => {
    const service = new PatientInstructionsProposalService(context, new Store(), pseudonymizer, llmAnswering(ANSWER), audit, clock); // prettier-ignore

    const proposal = await service.propose('enc-1', requester);

    expect(proposal.text.returnWhen).toBe('Vuelva en una semana.');
  });

  it('AS-574 the appointment is read only after the model answered, and the log says where the date came from', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined); // prettier-ignore
    const store = new Store();
    store.control = new Date(NOW.getTime() + 9 * DAY_MS);
    const askedBefore: number[] = [];
    const generate = vi.fn().mockImplementation(() => {
      askedBefore.push(store.controlAsked.length);
      return Promise.resolve({ value: ANSWER, provider: 'gemini', model: 'm', requestId: 'r', runId: 'run-1' }); // prettier-ignore
    });
    const service = new PatientInstructionsProposalService(context, store, pseudonymizer, { generate }, audit, clock); // prettier-ignore

    await service.propose('enc-1', requester);

    // Nothing of the appointment was known when the model was called.
    expect(askedBefore).toEqual([0]);
    expect(store.controlAsked).toHaveLength(1);
    const asked = generate.mock.calls[0]![0] as { system: string };
    expect(asked.system).toMatch(/"returnWhen": cuándo volver a control, sin fecha/); // prettier-ignore
    expect(asked.system).toMatch(/En ninguna sección escribas fechas/);
    const logged = log.mock.calls.map(([entry]) => entry as Record<string, unknown>); // prettier-ignore
    expect(logged).toContainEqual(expect.objectContaining({ event: 'assistant.patient_instructions.proposed', control: 'appointment' })); // prettier-ignore
  });
});
