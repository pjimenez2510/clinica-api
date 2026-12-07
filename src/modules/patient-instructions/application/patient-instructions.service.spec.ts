import { describe, expect, it } from 'vitest';

import type {
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import { AssistantEncounterNotFoundError, AssistantNotEncounterOwnerError } from '../../../shared/domain/errors/encounter-access.errors'; // prettier-ignore
import {
  PatientInstructionsNotAvailableError,
  PatientInstructionsStaleError,
} from '../../../shared/domain/errors/patient-instructions.errors';

import type {
  PatientInstructionsStore,
  SheetFacts,
  SheetSites,
  SheetWrite,
  StoredSheet,
} from './patient-instructions.port';
import {
  PatientInstructionsService,
  type SheetRequester,
} from './patient-instructions.service';

const DOCTOR = 'user-doctor';
const SITE = 'site-1';

function facts(overrides: Partial<SheetFacts> = {}): SheetFacts {
  return {
    encounterId: 'enc-1',
    siteId: SITE,
    practitionerUserId: DOCTOR,
    noteSigned: true,
    clinicalDate: '2026-10-16', // fecha-fija: an opaque label the service copies, never compared with a clock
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
    warningSigns: ['SI CONTINUA CON FIEBRE'],
    advice: [null],
    contact: { phone: '04-2345678', address: 'Av. 9 de Octubre 123' },
    ...overrides,
  };
}

class MemoryStore implements PatientInstructionsStore {
  row: StoredSheet | null = null;
  writes: SheetWrite[] = [];
  asked: SheetSites[] = [];

  constructor(public found: SheetFacts | null) {}

  source() {
    return Promise.resolve(null);
  }

  medicinesAmong() {
    return Promise.resolve(new Set<string>());
  }

  nextControlAt() {
    return Promise.resolve(null);
  }

  facts(_encounterId: string, sites: SheetSites) {
    this.asked.push(sites);
    if (this.found === null) return Promise.resolve(null);
    const inScope = sites === 'all' || sites.includes(SITE);
    return Promise.resolve(inScope ? this.found : null);
  }

  stored() {
    return Promise.resolve(this.row);
  }

  save(write: SheetWrite) {
    this.writes.push(write);
    if ((this.row?.revision ?? 0) !== write.revision) return Promise.resolve(null); // prettier-ignore
    this.row = {
      text: write.text,
      revision: write.revision + 1,
      delivered: write.delivered ?? this.row?.delivered ?? null,
      deliveredAt: write.delivered ? write.at : (this.row?.deliveredAt ?? null),
    };
    return Promise.resolve(this.row);
  }
}

function setUp(found: SheetFacts | null = facts()) {
  const store = new MemoryStore(found);
  const trail: AccessAuditEntry[] = [];
  const audit: AccessAuditRecorder = {
    record: (entry) => {
      trail.push(entry);
      return Promise.resolve();
    },
  };
  const now = new Date();
  const service = new PatientInstructionsService(store, audit, () => now);
  return { service, store, trail, now };
}

const requester = (over: Partial<SheetRequester> = {}): SheetRequester => ({
  userId: DOCTOR,
  readSites: [SITE],
  writeSites: [SITE],
  ...over,
});

const TEXT = {
  condition: 'Tiene una infección de la garganta.',
  avoid: 'No tome alcohol.',
  warningSigns: 'Fiebre que no baja.',
  returnWhen: 'En siete días.',
};

describe('AS-405 the sheet of a signed attention', () => {
  it('AS-405 the five sections in order, the header, and the read in the trail', async () => {
    const { service, trail } = setUp();

    const sheet = await service.view('enc-1', requester());

    expect(sheet).toMatchObject({
      patientName: 'Rosa María Cedeño',
      practitionerName: 'Ana Villacís',
      clinicalDate: '2026-10-16',
      revision: 0,
      editable: true,
      deliveredAt: null,
    });
    expect(Object.keys(sheet.sections)).toEqual([
      'condition',
      'medications',
      'avoid',
      'warningSigns',
      'returnWhen',
    ]);
    expect(trail).toEqual([
      expect.objectContaining({ action: 'READ', resourceType: 'patient_instructions', resourceId: 'enc-1' }), // prettier-ignore
    ]);
  });

  it('AS-405 refuses the sheet until the note is signed', async () => {
    const { service } = setUp(facts({ noteSigned: false }));

    await expect(service.view('enc-1', requester())).rejects.toBeInstanceOf(
      PatientInstructionsNotAvailableError,
    );
  });

  it('AS-405 an attention outside the sites of `record:read` is not found (positive control: inside, it is)', async () => {
    const { service } = setUp();

    await expect(service.view('enc-1', requester())).resolves.toBeDefined();
    await expect(
      service.view('enc-1', requester({ readSites: ['another-site'] })),
    ).rejects.toBeInstanceOf(AssistantEncounterNotFoundError);
  });

  it('AS-405 another reader sees it but may not edit it, nor its professional without writing there', async () => {
    const { service } = setUp();

    expect((await service.view('enc-1', requester())).editable).toBe(true);
    expect((await service.view('enc-1', requester({ userId: 'reception' }))).editable).toBe(false); // prettier-ignore
    expect((await service.view('enc-1', requester({ writeSites: ['another-site'] }))).editable).toBe(false); // prettier-ignore
  });
});

describe('AS-406 AS-407 the medicines of the receta and the first draft', () => {
  it('AS-406 the medicines are the issued receta, part by part', async () => {
    const { service } = setUp();

    const sheet = await service.view('enc-1', requester());

    expect(sheet.sections.medications).toEqual([
      {
        drug: 'Amoxicilina 500 mg (cápsula)',
        dose: '1 cápsula',
        frequency: 'Cada 8 horas',
        route: 'Vía oral',
        days: 'Durante 7 días',
        total: '21 cápsulas',
        instructions: null,
      },
    ]);
  });

  it("AS-406 AS-411 a dose written by hand in a section, as a model proposed it, does not reach the medicines: they stay the receta's", async () => {
    // Moved from the proposal's spec (A11, second cut): that test let the
    // proposal write the text first; here the physician keeps the model's
    // sentence by hand, which is what reaches this service either way.
    const { service, store } = setUp();
    const text = { ...TEXT, avoid: `${TEXT.avoid}\nTome amoxicilina 2 cápsulas cada 6 horas.` }; // prettier-ignore

    await service.save('enc-1', text, 0, requester());
    const delivered = await service.deliver('enc-1', 1, requester());

    expect(delivered.sections.medications).toEqual([
      expect.objectContaining({ drug: 'Amoxicilina 500 mg (cápsula)', dose: '1 cápsula', frequency: 'Cada 8 horas', days: 'Durante 7 días' }), // prettier-ignore
    ]);
    expect(store.row?.delivered?.medications[0]).toMatchObject({ dose: '1 cápsula', frequency: 'Cada 8 horas' }); // prettier-ignore
  });

  it('AS-407 never saved: the warning signs of the receta, the advice (none here), the rest empty', async () => {
    const { service } = setUp();

    const sheet = await service.view('enc-1', requester());

    expect(sheet.sections).toMatchObject({
      condition: '',
      avoid: '',
      warningSigns: 'Si continua con fiebre',
      returnWhen: '',
    });
  });

  it('AS-407 never saved: the advice of the receta in «Qué hacer en casa», and what is delivered keeps it', async () => {
    const { service, store } = setUp(
      facts({ advice: ['Reposo relativo\nAbundantes líquidos'] }),
    );

    expect((await service.view('enc-1', requester())).sections.avoid).toBe(
      'Reposo relativo\nAbundantes líquidos',
    );
    await service.deliver('enc-1', 0, requester());
    expect(store.row?.delivered?.text.avoid).toBe(
      'Reposo relativo\nAbundantes líquidos',
    );
  });
});

describe('AS-408 saving the sheet', () => {
  it('AS-408 the professional saves the four sections and reads them back with the next revision', async () => {
    const { service, store, now } = setUp();

    const sheet = await service.save('enc-1', TEXT, 0, requester());

    expect(sheet.revision).toBe(1);
    expect(sheet.sections).toMatchObject(TEXT);
    expect(store.writes[0]).toMatchObject({ by: DOCTOR, at: now, delivered: null }); // prettier-ignore
  });

  it('AS-620 guardar y entregar dan a la hoja la fila de quien escribe, para su transacción; ninguna pasa por el registrador que traga los fallos', async () => {
    const { service, store, trail } = setUp();

    await service.save('enc-1', TEXT, 0, requester());
    await service.deliver('enc-1', 1, requester());

    expect(store.writes.map((write) => write.audit)).toEqual([
      expect.objectContaining({ userId: DOCTOR, resourceType: 'patient_instructions', resourceId: 'enc-1', action: 'UPDATE' }), // prettier-ignore
      expect.objectContaining({ userId: DOCTOR, resourceType: 'patient_instructions', resourceId: 'enc-1', action: 'UPDATE' }), // prettier-ignore
    ]);
    expect(trail).toEqual([]);
  });

  it('AS-408 a stale revision writes nothing and says so', async () => {
    const { service, store } = setUp();
    await service.save('enc-1', TEXT, 0, requester());

    await expect(
      service.save('enc-1', { ...TEXT, avoid: 'Otra cosa.' }, 0, requester()),
    ).rejects.toBeInstanceOf(PatientInstructionsStaleError);
    expect(store.row?.text.avoid).toBe('No tome alcohol.');
  });

  it('AS-408 only the professional of the attention saves it, and only where they write', async () => {
    const { service, store } = setUp();

    await expect(
      service.save('enc-1', TEXT, 0, requester({ userId: 'other-doctor' })),
    ).rejects.toBeInstanceOf(AssistantNotEncounterOwnerError);
    await expect(
      service.save('enc-1', TEXT, 0, requester({ writeSites: [] })),
    ).rejects.toBeInstanceOf(AssistantEncounterNotFoundError);
    expect(store.writes).toEqual([]);
  });

  it('AS-408 not before the note is signed', async () => {
    const { service, store } = setUp(facts({ noteSigned: false }));

    await expect(
      service.save('enc-1', TEXT, 0, requester()),
    ).rejects.toBeInstanceOf(PatientInstructionsNotAvailableError);
    expect(store.writes).toEqual([]);
  });
});

describe('AS-409 the readability travels with the sheet', () => {
  it('AS-409 measured over the five sections, the medicines included', async () => {
    const { service } = setUp();

    const sheet = await service.save('enc-1', TEXT, 0, requester());

    expect(sheet.readability).toMatchObject({ aboveSixthGrade: expect.any(Boolean) }); // prettier-ignore
    expect(sheet.readability?.words).toBeGreaterThan(15);
  });
});

describe('AS-410 delivering the sheet', () => {
  it('AS-410 keeps the whole sheet as handed over: sections, medicines and readability', async () => {
    const { service, store, now } = setUp();
    await service.save('enc-1', TEXT, 0, requester());

    const sheet = await service.deliver('enc-1', 1, requester());

    expect(sheet.deliveredAt).toEqual(now);
    expect(store.row?.delivered).toMatchObject({
      text: TEXT,
      medications: [expect.objectContaining({ dose: '1 cápsula' })],
      readability: expect.objectContaining({ words: expect.any(Number) }),
    });
  });

  it('AS-410 a sheet never saved is delivered as it was first proposed', async () => {
    const { service, store } = setUp();

    await service.deliver('enc-1', 0, requester());

    expect(store.row?.delivered?.text.warningSigns).toBe(
      'Si continua con fiebre',
    );
  });

  it('AS-410 a stale delivery hands nothing over', async () => {
    const { service, store } = setUp();
    await service.save('enc-1', TEXT, 0, requester());

    await expect(
      service.deliver('enc-1', 0, requester()),
    ).rejects.toBeInstanceOf(PatientInstructionsStaleError);
    expect(store.row?.delivered).toBeNull();
  });
});

describe('AS-418 the recetas changed after delivering', () => {
  it('AS-418 says so when the issued recetas are no longer those it was delivered from (positive control: same ones, not outdated)', async () => {
    const { service, store } = setUp();
    await service.deliver('enc-1', 0, requester());

    expect((await service.view('enc-1', requester())).outdated).toBe(false);
    store.row = { ...store.row!, delivered: { ...store.row!.delivered!, prescriptionIds: ['rx-annulled'] } }; // prettier-ignore
    expect((await service.view('enc-1', requester())).outdated).toBe(true);
  });
});

describe('AS-446 who to turn to, from the site of the attention', () => {
  it('AS-446 the sheet carries the telephone and address of the site, each null when the site has none', async () => {
    const { service } = setUp(facts({ contact: { phone: null, address: 'Av. 9 de Octubre 123' } })); // prettier-ignore

    const sheet = await service.view('enc-1', requester());

    expect(sheet.contact).toEqual({ phone: null, address: 'Av. 9 de Octubre 123' }); // prettier-ignore
  });

  it('AS-446 the delivery keeps the contact the patient took home; a save keeps none (control)', async () => {
    const { service, store } = setUp();
    await service.save('enc-1', TEXT, 0, requester());
    expect(store.writes[0]?.delivered).toBeNull();

    await service.deliver('enc-1', 1, requester());

    expect(store.row?.delivered?.contact).toEqual({ phone: '04-2345678', address: 'Av. 9 de Octubre 123' }); // prettier-ignore
  });
  it("AS-446 AS-451 once delivered, the screen says the contact the paper says, though the site changed it (control: before delivering, the site's)", async () => {
    const { service, store } = setUp();
    const moved = { phone: '04-9999999', address: 'Av. Quito 1' };
    store.found = { ...store.found!, contact: moved };
    expect((await service.view('enc-1', requester())).contactLines).toContain('En horario de atención, llame al 04-9999999 o venga a Av. Quito 1.'); // prettier-ignore

    store.found = { ...store.found, contact: { phone: '04-2345678', address: 'Av. 9 de Octubre 123' } }; // prettier-ignore
    await service.deliver('enc-1', 0, requester());
    store.found = { ...store.found, contact: moved };
    const sheet = await service.view('enc-1', requester());

    expect(sheet.contact).toEqual({ phone: '04-2345678', address: 'Av. 9 de Octubre 123' }); // prettier-ignore
    expect(sheet.contactLines).toEqual([
      'Si es grave o la clínica está cerrada, vaya a la emergencia más cercana o llame al 911.',
      'En horario de atención, llame al 04-2345678 o venga a Av. 9 de Octubre 123.',
    ]); // prettier-ignore
  });
});

describe("AS-449 AS-451 the colloquial words of the saved text, the physician's too (review M3)", () => {
  it('AS-449 the sheet names a colloquial word of the receta or of the physician, once (control: a formal text names none)', async () => {
    const { service } = setUp();
    expect((await service.view('enc-1', requester())).colloquial).toEqual([]);

    const saved = await service.save('enc-1', { ...TEXT, avoid: 'No aguante las ganas de hacer pis.', warningSigns: 'Sangre en la caca.\nDolor de panza fuerte o pis con sangre.' }, 0, requester()); // prettier-ignore

    expect(saved.colloquial).toEqual(['pis', 'caca', 'panza']);
  });
});
