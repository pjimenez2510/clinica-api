import { PinoLogger } from 'nestjs-pino';
import { RECORDED_AND_CONFIRMED } from '../../../shared/clinical/allergy-verification.fixtures';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  AnnulledDocument,
  AnnulledDocumentArchiver,
} from '../../../shared/documents/annulled-document.port';
import { RecordChangedError } from '../../../shared/domain/errors/record-changed.error';
import type {
  AccessAuditEntry,
  AccessAuditRecorder,
  WriteAudit,
} from '../../../shared/audit/access-audit.port';
import type {
  ActiveAllergy,
  SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../../shared/domain/clinic-time';
import { PrescriptionDraftOfAnotherPrescriberError } from '../domain/prescription.errors';
import { PrescriptionService } from './prescription.service';
import type { AllergyAbsenceReader } from '../../../shared/clinical/allergy-absence.port';
import type { StandingAllergyAbsence } from '../../../shared/clinical/allergy-history';
import type {
  AuditedPrescriptionQuery,
  CancelPlan,
  DiscardPlan,
  DraftDiscardQuery,
  DraftRestore,
  DraftRewrite,
  IssuePlan,
  IssueSnapshot,
  NewPrescription,
  PrescribingEncounter,
  PrescriberIdentity,
  PrescriptionCorrection,
  PrescriptionRecordSource,
  PrescriptionRepository,
  PrescriptionView,
} from '../domain/prescription.repository';
import type { PrescriptionStatus } from '../domain/prescription';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * The prescription's use cases, against an in-memory port.
 *
 * WHAT A DOUBLE CAN PROVE HERE is exactly the list of things that are NOT
 * database guarantees: the ORDER of the refusals, which act leaves a row in the
 * access trail and which deliberately does not, that the prescriber is the
 * session and never an identifier in the request, and that an alert informs
 * while composing and interrupts while issuing.
 *
 * ⚠️ WHAT IS DELIBERATELY NOT HERE: the two `CHECK`s, the frozen DCI, the
 * catalogue of the concept and the chart scope across a merge. All four are
 * PostgreSQL's, and a double returning what we asked it for would prove none of
 * them — they are exercised in `test/integration/prescription-issue.spec.ts`
 * against a real database.
 */

const SITE = 'site-1';
const ENCOUNTER = 'encounter-1';
const PRESCRIPTION = 'prescription-1';
const USER = 'user-1';
const PRACTITIONER = 'practitioner-1';
const AMOXICILLIN = 'concept-amoxicillin';

const requester: ScopedRequester = {
  userId: USER,
  sites: [SITE],
  ip: '10.0.0.9',
  userAgent: 'vitest',
};

const anEncounter = (
  overrides: Partial<PrescribingEncounter> = {},
): PrescribingEncounter => ({
  id: ENCOUNTER,
  siteId: SITE,
  patientId: 'patient-1',
  status: 'OPEN',
  startedAt: new Date('2026-09-14T14:00:00Z'),
  ...overrides,
});

const aPrescriber = (
  overrides: Partial<PrescriberIdentity> = {},
): PrescriberIdentity => ({
  practitionerId: PRACTITIONER,
  givenName: 'Ana',
  familyName: 'Villacís',
  acessRegistration: 'ACESS-11223',
  acessExpiresOn: new Date('2030-01-01T00:00:00Z'),
  ...overrides,
});

const aPrescription = (
  overrides: Partial<PrescriptionView> = {},
): PrescriptionView => ({
  id: PRESCRIPTION,
  encounterId: ENCOUNTER,
  prescriberId: PRACTITIONER,
  status: 'DRAFT',
  revision: 1,
  issuedAt: null,
  verificationCode: null,
  sequenceNumber: null,
  warningSigns: 'Fiebre mayor de 39 °C o dificultad para respirar',
  nonPharmacologicalAdvice: 'Abundantes líquidos y reposo relativo',
  createdAt: new Date('2026-09-14T14:05:00Z'),
  discardedAt: null,
  discardReason: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  items: [
    {
      id: 'item-1',
      line: 1,
      conceptId: AMOXICILLIN,
      genericName: 'Amoxicilina',
      presentation: 'Cápsula',
      concentration: '500 mg',
      routeCode: 'ORAL',
      quantity: 20,
      doseText: '1 cápsula',
      frequencyText: 'Cada 8 horas',
      durationDays: 7,
      continuousUse: false,
      instructions: null,
      offFormulary: false,
      offFormularyJustification: null,
      dosageFormCode: 'CAPSULE',
      doseAmount: 1,
      doseUnitCode: 'CAPSULE',
      frequencyCode: 'EVERY_8_HOURS',
    },
  ],
  ...overrides,
});

const aSnapshot = (overrides: Partial<IssueSnapshot> = {}): IssueSnapshot => ({
  status: 'DRAFT',
  revision: 1,
  warningSigns: 'Fiebre mayor de 39 °C o dificultad para respirar',
  nonPharmacologicalAdvice: 'Abundantes líquidos y reposo relativo',
  items: aPrescription().items.map((item) => ({
    line: item.line,
    genericName: item.genericName,
    presentation: item.presentation,
    concentration: item.concentration,
    routeCode: item.routeCode,
    quantity: item.quantity,
    doseText: item.doseText,
    frequencyText: item.frequencyText,
    durationDays: item.durationDays,
    continuousUse: item.continuousUse,
    frequencyCode: item.frequencyCode,
    conceptId: item.conceptId,
    offFormularyJustification: item.offFormularyJustification,
  })),
  allergies: [],
  allergiesOnReceta: [],
  substanceKeys: new Map(),
  cityOfPrescription: 'Quito',
  diagnosisCount: 1,
  prescriber: {
    acessRegistration: 'ACESS-11223',
    acessExpiresOn: new Date('2030-01-01T00:00:00Z'),
    contactPhone: '0991234567',
  },
  ...overrides,
});

class FakeRepository implements PrescriptionRepository {
  encounter: PrescribingEncounter | null = anEncounter();
  prescriber: PrescriberIdentity | null = aPrescriber();
  snapshot: IssueSnapshot = aSnapshot();
  document: PrescriptionRecordSource | null = null;
  created: NewPrescription | undefined;
  discarded: DiscardPlan | undefined;
  restored: DraftRestore | undefined;
  cancelled: CancelPlan | undefined;
  corrected: PrescriptionCorrection | undefined;
  listed = 0;
  /**
   * EN-319. The trail stamps each write handed over, with the id the adapter
   * would fill in: the row goes in the write's transaction, not to the
   * recorder.
   */
  stamps: WriteAudit[] = [];

  private stamp(audit: WriteAudit, writtenId: string): void {
    this.stamps.push({ ...audit, resourceId: audit.resourceId ?? writtenId });
  }

  findEncounterForPrescribing(): Promise<PrescribingEncounter | null> {
    return Promise.resolve(this.encounter);
  }

  findPrescriberByUser(): Promise<PrescriberIdentity | null> {
    return Promise.resolve(this.prescriber);
  }

  create(prescription: NewPrescription): Promise<PrescriptionView> {
    this.created = prescription;
    this.stamp(prescription.audit, aPrescription().id);
    return Promise.resolve(aPrescription());
  }

  rewritten: DraftRewrite | undefined;
  issuePlan: IssuePlan | undefined;

  presentationsOf(): Promise<{ form: string; concentration: string }[]> {
    return Promise.resolve([]);
  }

  /** PR-114. What the CNMB says each concept is; empty unless a test sets it. */
  keys = new Map<string, readonly string[]>();

  substanceKeysOf(): Promise<ReadonlyMap<string, readonly string[]>> {
    return Promise.resolve(this.keys);
  }

  rewriteDraft(rewrite: DraftRewrite): Promise<PrescriptionView> {
    this.rewritten = rewrite;
    this.stamp(rewrite.audit, rewrite.prescriptionId);
    return Promise.resolve(aPrescription());
  }

  findById(): Promise<PrescriptionView | null> {
    return Promise.resolve(aPrescription());
  }

  listOfEncounter(): Promise<PrescriptionView[]> {
    this.listed += 1;
    return Promise.resolve([aPrescription()]);
  }

  issue(
    query: AuditedPrescriptionQuery,
    decide: (snapshot: IssueSnapshot) => IssuePlan,
  ): Promise<PrescriptionView> {
    const plan = decide(this.snapshot);
    this.issuePlan = plan;
    this.stamp(query.audit, query.prescriptionId);
    return Promise.resolve(
      aPrescription({
        status: 'ACTIVE',
        issuedAt: plan.issuedAt,
        verificationCode: plan.verificationCode,
      }),
    );
  }

  cancel(
    query: AuditedPrescriptionQuery,
    plan: CancelPlan,
    decide: (status: PrescriptionStatus) => void,
  ): Promise<PrescriptionView> {
    decide(this.snapshot.status);
    this.cancelled = plan;
    this.stamp(query.audit, query.prescriptionId);
    return Promise.resolve(
      aPrescription({
        status: 'CANCELLED',
        cancelledAt: plan.cancelledAt,
        cancelledBy: { id: plan.cancelledById, name: 'Ana Villacís' },
        cancelReason: plan.cancelReason,
      }),
    );
  }

  correct(
    request: PrescriptionCorrection,
  ): Promise<{ cancelled: PrescriptionView; draft: PrescriptionView }> {
    this.corrected = request;
    this.stamp(request.audit.annulment, request.prescriptionId);
    this.stamp(request.audit.draft, 'prescription-2');
    return Promise.resolve({
      cancelled: aPrescription({
        status: 'CANCELLED',
        cancelReason: request.cancel.cancelReason,
      }),
      draft: aPrescription({ id: 'prescription-2' }),
    });
  }

  /** PR-107. Whose draft it is: by default, the session's professional. */
  draftPrescriberId = PRACTITIONER;

  discard(
    query: DraftDiscardQuery,
    plan: DiscardPlan,
    decide: (status: PrescriptionStatus) => void,
  ): Promise<PrescriptionView> {
    decide(this.snapshot.status);
    if (query.prescriberId !== this.draftPrescriberId) {
      return Promise.reject(new PrescriptionDraftOfAnotherPrescriberError());
    }
    this.discarded = plan;
    this.stamp(query.audit, query.prescriptionId);
    return Promise.resolve(
      aPrescription({
        status: 'DISCARDED',
        discardedAt: plan.discardedAt,
        discardReason: plan.discardReason,
      }),
    );
  }

  restore(request: DraftRestore): Promise<PrescriptionView> {
    this.restored = request;
    this.stamp(request.audit, request.prescriptionId);
    return Promise.resolve(aPrescription());
  }

  documentOf(): Promise<PrescriptionRecordSource | null> {
    return Promise.resolve(this.document);
  }
}

/**
 * PR-062. The shared reader, as a double.
 *
 * ⚠️ IT IS A PORT OF `shared/` AND NOT OF THIS MODULE, which is why it arrives
 * as its own constructor argument: «las alergias activas de una ficha» is one
 * statement for the whole system, and what a double can show here is only that
 * the service ASKS it — that the answer resolves the merge link is proved
 * against a real database in `test/integration/prescription-issue.spec.ts`.
 */
class FakeAllergyReader implements SurvivingChartAllergyReader {
  allergies: ActiveAllergy[] = [];

  activeForSurvivorOf(): Promise<readonly ActiveAllergy[]> {
    return Promise.resolve(this.allergies);
  }
}

/** PR-117. The chart's standing «sin alergias conocidas», as asked. */
class FakeAbsenceReader implements AllergyAbsenceReader {
  standing: StandingAllergyAbsence | null = null;
  askedFor: string[] = [];

  standingAbsenceFor(chartId: string): Promise<StandingAllergyAbsence | null> {
    this.askedFor.push(chartId);
    return Promise.resolve(this.standing);
  }
}

const anAllergy = (
  substanceConceptId: string | null,
  overrides: Partial<ActiveAllergy> = {},
): ActiveAllergy => ({
  id: 'allergy-1',
  patientId: 'patient-1',
  substanceConceptId,
  substanceText: 'Amoxicilina',
  reaction: null,
  criticality: 'HIGH',
  recordedAt: new Date('2026-01-01T00:00:00Z'),
  ...RECORDED_AND_CONFIRMED,
  ...overrides,
});

describe('el servicio de recetas', () => {
  let repository: FakeRepository;
  let allergyReader: FakeAllergyReader;
  let absenceReader: FakeAbsenceReader;
  let entries: AccessAuditEntry[];
  let service: PrescriptionService;
  /** DOC-109. What the documents port was asked to archive. */
  let archived: AnnulledDocument[];
  /** DOC-109. What the port answers about the PDF; `true` unless a test moves it. */
  let archiveAnswer: boolean | null;

  beforeEach(() => {
    repository = new FakeRepository();
    allergyReader = new FakeAllergyReader();
    absenceReader = new FakeAbsenceReader();
    entries = [];
    const audit: AccessAuditRecorder = {
      record: (entry) => {
        entries.push(entry);
        return Promise.resolve();
      },
    };
    const logger = { setContext: vi.fn(), info: vi.fn() } as unknown as PinoLogger; // prettier-ignore
    archived = [];
    archiveAnswer = true;
    const documents: AnnulledDocumentArchiver = {
      archiveAnnulled: (document) => {
        archived.push(document);
        return Promise.resolve(archiveAnswer);
      },
    };
    service = new PrescriptionService(repository, allergyReader, audit, logger, documents, absenceReader); // prettier-ignore
  });

  const composeRequest = {
    encounterId: ENCOUNTER,
    items: [
      {
        conceptId: AMOXICILLIN,
        genericName: null,
        dosageForm: 'CAPSULE' as const,
        concentration: '500 mg',
        routeCode: 'ORAL',
        quantity: 20,
        doseAmount: 1,
        doseUnit: 'CAPSULE' as const,
        frequency: 'EVERY_8_HOURS' as const,
        frequencyText: null,
        durationDays: 7,
        instructions: null,
        offFormularyJustification: null,
      },
    ],
  };

  it('PR-101 PR-102 compone los textos de la línea desde los códigos, y guarda los códigos', async () => {
    await service.compose(composeRequest, requester);

    expect(repository.created?.items[0]).toMatchObject({
      presentation: 'Cápsula',
      doseText: '1 cápsula',
      frequencyText: 'Cada 8 horas',
      dosageFormCode: 'CAPSULE',
      doseAmount: 1,
      doseUnitCode: 'CAPSULE',
      frequencyCode: 'EVERY_8_HOURS',
    });
  });

  it('PR-100 reescribe el borrador como acto del prescriptor de la sesión, con las alertas y la bitácora', async () => {
    const rewritten = await service.rewrite(
      {
        prescriptionId: 'prescription-1',
        revision: 1,
        items: composeRequest.items,
      },
      requester,
    );

    expect(repository.rewritten).toMatchObject({
      prescriptionId: 'prescription-1',
      prescriberId: aPrescriber().practitionerId,
    });
    expect(repository.rewritten?.items[0]?.doseText).toBe('1 cápsula');
    expect(rewritten.allergyAlerts).toEqual([]);
    // EN-319. El sello va al repositorio, que lo escribe en su transacción.
    expect(repository.rewritten?.audit).toMatchObject({ userId: USER, resourceType: 'prescription', action: 'UPDATE' }); // prettier-ignore
    expect(entries).toEqual([]);
  });

  it('PR-100 sin ficha profesional no reescribe nada', async () => {
    repository.prescriber = null;

    await expect(
      service.rewrite({ prescriptionId: 'prescription-1', revision: 1, items: composeRequest.items }, requester), // prettier-ignore
    ).rejects.toMatchObject({ code: 'PRESCRIBER_PROFILE_REQUIRED' });
    expect(repository.rewritten).toBeUndefined();
  });

  it('PR-001 rechaza componer sobre una atención que no existe o es de otra sede', async () => {
    repository.encounter = null;

    await expect(
      service.compose(composeRequest, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_ENCOUNTER_NOT_FOUND' });
  });

  it('PR-002 rechaza componer sobre una atención que ya no admite contenido clínico', async () => {
    repository.encounter = anEncounter({ status: 'COMPLETED' });

    await expect(
      service.compose(composeRequest, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_ENCOUNTER_NOT_OPEN' });
  });

  it('PR-002 admite componer sobre una atención suspendida, que sigue viva', async () => {
    repository.encounter = anEncounter({ status: 'ON_HOLD' });

    await expect(
      service.compose(composeRequest, requester),
    ).resolves.toBeDefined();
  });

  it('PR-004 rechaza componer a una cuenta sin ficha profesional', async () => {
    repository.prescriber = null;

    await expect(
      service.compose(composeRequest, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIBER_PROFILE_REQUIRED' });
  });

  it('PR-004 toma el prescriptor de la sesión y nunca de la petición', async () => {
    await service.compose(composeRequest, requester);

    expect(repository.created?.prescriberId).toBe(PRACTITIONER);
  });

  it('PR-067 informa de la alergia al componer, sin impedir nada', async () => {
    allergyReader.allergies = [anAllergy(AMOXICILLIN)];

    const composed = await service.compose(composeRequest, requester);

    expect(composed.prescription.status).toBe('DRAFT');
    expect(composed.allergyAlerts).toEqual([
      { line: 1, allergyId: 'allergy-1', match: 'EXACT' },
    ]);
  });

  it('PR-114 informa al componer de la alergia registrada contra otra edición del CNMB', async () => {
    // La línea receta la amoxicilina de la edición nueva; la alergia apunta
    // a la de la anterior: ids distintos, mismo código.
    allergyReader.allergies = [anAllergy('concept-amoxicillin-previous')];
    repository.keys = new Map([
      [AMOXICILLIN, ['J01CA04', 'AMOXICILINA']],
      ['concept-amoxicillin-previous', ['AMOXICILINA']],
    ]);

    const composed = await service.compose(composeRequest, requester);

    expect(composed.allergyAlerts).toEqual([
      { line: 1, allergyId: 'allergy-1', match: 'EXACT' },
    ]);
  });

  it('PR-114 interrumpe la emisión con la alergia de otra edición, con las claves leídas en la transacción', async () => {
    repository.snapshot = aSnapshot({
      allergies: [
        {
          id: 'allergy-1',
          substanceConceptId: 'concept-amoxicillin-previous',
          substanceText: 'Amoxicilina',
        },
      ],
      substanceKeys: new Map([
        [AMOXICILLIN, ['J01CA04', 'AMOXICILINA']],
        ['concept-amoxicillin-previous', ['AMOXICILINA']],
      ]),
    });

    // The refusal names the allergy by its id, so the screen can offer to
    // refute it even when its concept is not the line's (PR-112).
    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'ALLERGY_CONTRAINDICATION',
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'items.0.conceptId' }),
        expect.objectContaining({ field: 'allergies.allergy-1' }),
      ]),
    });
  });

  it('PR-065 PR-067 informa al componer de la misma clase ATC, y la EMISIÓN no se interrumpe por ella', async () => {
    const PENICILLIN_G = 'concept-bencilpenicilina';
    allergyReader.allergies = [anAllergy(PENICILLIN_G)];
    repository.keys = new Map([
      [AMOXICILLIN, ['J01CA04', 'dci:amoxicilina']],
      [PENICILLIN_G, ['J01CE01', 'dci:bencilpenicilina']],
    ]);

    const composed = await service.compose(composeRequest, requester);

    expect(composed.allergyAlerts).toEqual([
      { line: 1, allergyId: 'allergy-1', match: 'CLASS' },
    ]);

    // Same chart, same keys, read in the issue's transaction: issued.
    repository.snapshot = aSnapshot({
      allergies: [
        {
          id: 'allergy-1',
          substanceConceptId: PENICILLIN_G,
          substanceText: 'Bencilpenicilina',
        },
      ],
      substanceKeys: repository.keys,
    });
    const issued = await service.issue(PRESCRIPTION, 1, requester);
    expect(issued.status).toBe('ACTIVE');
  });

  it('PR-060 interrumpe la EMISIÓN de esa misma receta', async () => {
    // Las dos mitades de PR-067: informar y interrumpir son dos cosas, y sólo
    // la segunda ocurre cuando el documento va a existir.
    repository.snapshot = aSnapshot({
      allergies: [
        {
          id: 'allergy-1',
          substanceConceptId: AMOXICILLIN,
          substanceText: 'Amoxicilina',
        },
      ],
    });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'ALLERGY_CONTRAINDICATION',
    });
  });

  it('PR-063 no interrumpe con una alergia refutada, que el puerto ya no devuelve', async () => {
    repository.snapshot = aSnapshot({ allergies: [] });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).resolves.toMatchObject({
      status: 'ACTIVE',
    });
  });

  it('PR-005 rechaza emitir lo que ya no es un borrador, diciendo en qué estado está', async () => {
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_NOT_EDITABLE',
      params: { status: 'ACTIVE' },
    });
  });

  it('PR-121 rechaza emitir sobre una revisión que ya no es la vigente, sin tomar número', async () => {
    repository.snapshot = aSnapshot({ revision: 3 });

    await expect(
      service.issue(PRESCRIPTION, 2, requester),
    ).rejects.toBeInstanceOf(RecordChangedError);
    // Control positivo: con la revisión vigente, emite.
    await expect(
      service.issue(PRESCRIPTION, 3, requester),
    ).resolves.toMatchObject({
      status: 'ACTIVE',
    });
  });

  it('PR-121 la corrección del borrador lleva al adaptador la revisión que se leyó', async () => {
    await service.rewrite(
      {
        prescriptionId: 'prescription-1',
        revision: 7,
        items: composeRequest.items,
      },
      requester,
    );

    expect(repository.rewritten).toMatchObject({ revision: 7 });
  });

  it('PR-034 rechaza emitir sin registro ACESS, que es lo que va impreso', async () => {
    // El art. 5.d.ii imprime el número en el documento.
    repository.snapshot = aSnapshot({
      prescriber: {
        acessRegistration: null,
        acessExpiresOn: null,
        contactPhone: '0991234567',
      },
    });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIBER_NOT_LICENSED',
    });
  });

  it('PR-034 rechaza emitir con el número de registro ACESS en blanco', async () => {
    repository.snapshot = aSnapshot({
      prescriber: {
        acessRegistration: '  ',
        acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000),
        contactPhone: '0991234567',
      },
    });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIBER_NOT_LICENSED' });
  });

  it('PR-034 rechaza emitir sin fecha de caducidad del registro ACESS (ST-002)', async () => {
    // A registration with no date can never be shown to be in force.
    repository.snapshot = aSnapshot({
      prescriber: {
        acessRegistration: 'ACESS-11223',
        acessExpiresOn: null,
        contactPhone: '0991234567',
      },
    });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIBER_NOT_LICENSED' });
  });

  it('PR-034 rechaza emitir con el registro ACESS vencido ayer', async () => {
    // Yesterday IN ECUADOR, which is what the service judges against: from
    // 19:00 in Guayaquil the UTC date is already tomorrow, and «the UTC day
    // before» is today — a registration still in force.
    const yesterday = new Date(
      `${addDays(clinicalDateOf(new Date()), -1)}T00:00:00.000Z`,
    );
    repository.snapshot = aSnapshot({
      prescriber: {
        acessRegistration: 'ACESS-11223',
        acessExpiresOn: yesterday,
        contactPhone: '0991234567',
      },
    });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIBER_NOT_LICENSED',
    });
  });

  it('PR-034 admite emitir el mismo día en que caduca, también a las 23:30 de Ecuador', async () => {
    // The registration is in force THROUGH its expiry date. At 23:30 in
    // Guayaquil the UTC date is already tomorrow, so this is the hour at which
    // judging against the UTC date would withdraw a licence still in force —
    // and the hour is fixed here, derived from today, not left to whenever the
    // suite happens to run.
    const today = clinicalDateOf(new Date());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(atWallClock(today, WallClockTime.of(23, 30)));
    try {
      repository.snapshot = aSnapshot({
        prescriber: {
          acessRegistration: 'ACESS-11223',
          acessExpiresOn: new Date(`${today}T00:00:00.000Z`),
          contactPhone: '0991234567',
        },
      });

      await expect(
        service.issue(PRESCRIPTION, 1, requester),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('PR-021 rechaza emitir cuando la sede no tiene ciudad que imprimir', async () => {
    repository.snapshot = aSnapshot({ cityOfPrescription: null });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_ESTABLISHMENT_INCOMPLETE',
    });
  });

  it('PR-095 rechaza emitir sin diagnóstico en la atención, nombrando el campo (art. 5.b.iii)', async () => {
    repository.snapshot = aSnapshot({ diagnosisCount: 0 });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_DIAGNOSIS_REQUIRED',
      fieldErrors: [expect.objectContaining({ field: 'diagnosis' })],
    });

    // Control positivo: con un diagnóstico, emite.
    repository.snapshot = aSnapshot({ diagnosisCount: 1 });
    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).resolves.toBeDefined();
  });

  it('PR-032 rechaza emitir con una línea incompleta, antes de mirar la alergia', async () => {
    /**
     * EL ORDEN ES EL REQUISITO. A un médico con el formulario a medias hay que
     * decirle qué casilla falta, no advertirle de una alergia en una línea que
     * todavía no ha terminado de escribir.
     */
    repository.snapshot = aSnapshot({
      items: [{ ...aSnapshot().items[0]!, concentration: null }],
      allergies: [
        {
          id: 'allergy-1',
          substanceConceptId: AMOXICILLIN,
          substanceText: 'Amoxicilina',
        },
      ],
    });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_ITEM_INCOMPLETE',
    });
  });

  it('PR-040 rechaza emitir cuando el prescriptor no tiene teléfono de contacto permanente', async () => {
    // Lo que el paciente tiene que hacer a las tres de la mañana ante un signo
    // de alarma es llamar a alguien: sin número no hay receta que emitir.
    repository.snapshot = aSnapshot({
      prescriber: { ...aSnapshot().prescriber, contactPhone: null },
    });

    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIBER_CONTACT_REQUIRED',
    });

    // Control positivo: el mismo prescriptor con su teléfono emite.
    repository.snapshot = aSnapshot();
    await expect(
      service.issue(PRESCRIPTION, 1, requester),
    ).resolves.toMatchObject({
      status: 'ACTIVE',
    });
  });

  it('PR-038 PR-039 rechaza emitir sin signos de alarma ni recomendaciones, nombrando los dos campos', async () => {
    repository.snapshot = aSnapshot({
      warningSigns: null,
      nonPharmacologicalAdvice: '',
    });

    const refusal = await service
      .issue(PRESCRIPTION, 1, requester)
      .catch((error: unknown) => error);

    expect(refusal).toMatchObject({ code: 'PRESCRIPTION_ITEM_INCOMPLETE' });
    expect(
      (refusal as { fieldErrors: { field: string }[] }).fieldErrors.map(
        (fieldError) => fieldError.field,
      ),
    ).toEqual(['warningSigns', 'nonPharmacologicalAdvice']);
  });

  it('PR-020 emite con un código de verificación, y nunca con uno secuencial', async () => {
    const issued = await service.issue(PRESCRIPTION, 1, requester);

    expect(issued.status).toBe('ACTIVE');
    expect(issued.issuedAt).not.toBeNull();
    // Aleatorio y de 16 caracteres: un código secuencial impreso en un papel
    // que sale del edificio deja enumerar los demás a quien tenga uno.
    expect(issued.verificationCode).toMatch(/^[0-9A-F]{16}$/);
  });

  it('PR-055 emite sin depender del archivo de documentos: con el archivo caído, la receta sale igual', async () => {
    /**
     * Art. 14 asks the establishment for paper pads in case the system fails,
     * and no software can keep them. What is ours is not to add a failure of
     * our own: issuing reads and writes the prescription and its trail, and
     * the PDF is composed when somebody asks for it. With the archive unable
     * to file anything, the prescription is still issued and nothing was
     * asked of it.
     */
    const failing: AnnulledDocumentArchiver = {
      // What the port answers when it could not file the PDF (DOC-109).
      archiveAnnulled: () => Promise.resolve(false),
    };
    const archiveCalls = vi.spyOn(failing, 'archiveAnnulled');
    const offline = new PrescriptionService(repository, allergyReader, { record: () => Promise.resolve() }, { setContext: vi.fn(), info: vi.fn() } as unknown as PinoLogger, failing, absenceReader); // prettier-ignore

    const issued = await offline.issue(PRESCRIPTION, 1, requester);

    expect(issued.status).toBe('ACTIVE');
    expect(archiveCalls).not.toHaveBeenCalled();

    // Control positivo: el mismo archivo caído SÍ se usa, y se nota, al anular.
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });
    const cancelled = await offline.cancel(PRESCRIPTION, 'Pérdida', requester);
    expect(archiveCalls).toHaveBeenCalledTimes(1);
    expect(cancelled.documentArchived).toBe(false);
  });

  it('PR-010 anula una receta EMITIDA sin borrar nada', async () => {
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });

    const cancelled = await service.cancel(PRESCRIPTION, 'Pérdida', requester);

    expect(cancelled.status).toBe('CANCELLED');
  });

  it('PR-108 anula guardando quién (la sesión), cuándo (el reloj de la app) y el motivo', async () => {
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });
    const before = Date.now();

    const cancelled = await service.cancel(PRESCRIPTION, 'Robo o hurto', requester); // prettier-ignore

    // `cancelled_by_id` apunta a `app_user`: la CUENTA que anuló, nunca un id
    // que mande el llamador (PR-004).
    expect(repository.cancelled).toMatchObject({
      cancelledById: USER,
      cancelReason: 'Robo o hurto',
    });
    expect(repository.cancelled?.cancelledAt.getTime()).toBeGreaterThanOrEqual(before); // prettier-ignore
    expect(cancelled.cancelReason).toBe('Robo o hurto');
    expect(cancelled.cancelledBy?.id).toBe(USER);
  });

  it('PR-109 corrige como acto del prescriptor de la sesión: anula con el motivo y abre el borrador, con dos filas de bitácora', async () => {
    const corrected = await service.correct(PRESCRIPTION, 'Error de prescripción', requester); // prettier-ignore

    expect(repository.corrected).toMatchObject({
      prescriptionId: PRESCRIPTION,
      // PR-100. El borrador nuevo es de quien corrige, y sólo su prescriptor
      // corrige: el adaptador lo compara con la fila bloqueada.
      prescriberId: PRACTITIONER,
      sites: [SITE],
      cancel: { cancelledById: USER, cancelReason: 'Error de prescripción' },
    });
    expect(repository.corrected?.cancel.cancelledAt).toBeInstanceOf(Date);
    expect(corrected.cancelled.status).toBe('CANCELLED');
    expect(corrected.draft.status).toBe('DRAFT');
    // La anulación y el borrador nuevo son dos hechos de la bitácora, y los
    // dos van en la transacción de la corrección (EN-319).
    expect(repository.corrected?.audit).toMatchObject({
      annulment: {
        userId: USER,
        resourceType: 'prescription',
        action: 'UPDATE',
      },
      draft: { userId: USER, resourceType: 'prescription', action: 'CREATE' },
    });
    expect(repository.stamps.map((stamp) => [stamp.action, stamp.resourceId])).toEqual([
      ['UPDATE', PRESCRIPTION],
      ['CREATE', 'prescription-2'],
    ]); // prettier-ignore
    expect(entries).toEqual([]);
  });

  it('DOC-109 PR-108 PR-109 al anular o corregir pide archivar el PDF con la marca, a nombre de la sesión', async () => {
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });
    await service.cancel(PRESCRIPTION, 'Pérdida', requester);
    await service.correct(PRESCRIPTION, 'Error de prescripción', requester);

    expect(archived).toEqual([
      { kind: 'PRESCRIPTION', subjectId: PRESCRIPTION, userId: USER, cause: 'ANNULMENT' }, // prettier-ignore
      { kind: 'PRESCRIPTION', subjectId: PRESCRIPTION, userId: USER, cause: 'CORRECTION' }, // prettier-ignore
    ]);
  });

  it('DOC-109 PR-108 PR-109 la respuesta dice si el PDF con la marca quedó archivado', async () => {
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });

    // Control positivo: archivado.
    await expect(service.cancel(PRESCRIPTION, 'Pérdida', requester)).resolves.toMatchObject({ documentArchived: true }); // prettier-ignore
    // Había PDF y no se pudo archivar: la pantalla tiene que avisar.
    archiveAnswer = false;
    await expect(service.cancel(PRESCRIPTION, 'Pérdida', requester)).resolves.toMatchObject({ documentArchived: false }); // prettier-ignore
    await expect(service.correct(PRESCRIPTION, 'Error de prescripción', requester)).resolves.toMatchObject({ documentArchived: false }); // prettier-ignore
    // No había PDF que sustituir.
    archiveAnswer = null;
    await expect(service.correct(PRESCRIPTION, 'Error de prescripción', requester)).resolves.toMatchObject({ documentArchived: null }); // prettier-ignore
  });

  it('PR-109 una cuenta sin ficha profesional no corrige nada', async () => {
    repository.prescriber = null;

    await expect(
      service.correct(PRESCRIPTION, 'Error de prescripción', requester),
    ).rejects.toMatchObject({ code: 'PRESCRIBER_PROFILE_REQUIRED' });
    expect(repository.corrected).toBeUndefined();
    expect(entries).toEqual([]);
    // DOC-109. Nada se anuló: no hay PDF que archivar.
    expect(archived).toEqual([]);
  });

  it('PR-010 rechaza anular un borrador, porque no hay acto legal que anular', async () => {
    /**
     * Y no es una elección de diseño: `prescription_issued_coherence` obliga a
     * que todo estado distinto de `DRAFT` y `DISCARDED` lleve instante de
     * emisión, y una receta que nunca se emitió no tiene ninguno que dar. El
     * art. 70 describe el mismo acto —la receta EMITIDA que se pierde o se
     * altera—, así que la base y la norma coinciden. La salida de un borrador
     * equivocado es DESCARTARLO (PR-011), que es otro acto.
     */
    await expect(
      service.cancel(PRESCRIPTION, 'Pérdida', requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_NOT_EDITABLE',
      params: { status: 'DRAFT' },
    });
  });

  it('PR-011 PR-107 descarta un borrador guardando quién y cuándo, y el motivo sólo si se escribió', async () => {
    // D-126: un borrador nunca salió de la consulta, así que no se pregunta
    // nada. Quién y cuándo los pone el sistema; el motivo, si lo hay, se guarda.
    const silent = await service.discard(PRESCRIPTION, null, requester);

    expect(silent.status).toBe('DISCARDED');
    expect(repository.discarded).toMatchObject({
      // Nunca la cédula y nunca el profesional: `discarded_by_id` apunta a
      // `app_user`, que es la cuenta que hizo el acto (REQ-110).
      discardedById: requester.userId,
      discardReason: null,
    });
    expect(repository.discarded?.discardedAt).toBeInstanceOf(Date);

    const explained = await service.discard(
      PRESCRIPTION,
      'Se tecleó en la atención equivocada',
      requester,
    );
    expect(explained.discardReason).toBe('Se tecleó en la atención equivocada');
  });

  it('PR-107 descartar es acto del prescriptor: el borrador de otro no se descarta, y sin ficha profesional tampoco', async () => {
    repository.draftPrescriberId = 'practitioner-2';
    await expect(
      service.discard(PRESCRIPTION, null, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_DRAFT_OF_ANOTHER_PRESCRIBER' }); // prettier-ignore
    expect(repository.discarded).toBeUndefined();
    expect(entries).toEqual([]);

    repository.draftPrescriberId = PRACTITIONER;
    repository.prescriber = null;
    await expect(
      service.discard(PRESCRIPTION, null, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIBER_PROFILE_REQUIRED' });
    expect(repository.discarded).toBeUndefined();

    // Control positivo: su prescriptor sí.
    repository.prescriber = aPrescriber();
    await service.discard(PRESCRIPTION, null, requester);
    expect(repository.discarded).toBeDefined();
  });

  it('PR-107 restaura el borrador como acto de su prescriptor, con fila de bitácora', async () => {
    const restored = await service.restore(PRESCRIPTION, requester);

    expect(restored.status).toBe('DRAFT');
    // El prescriptor es la sesión, nunca un identificador del cuerpo (PR-004).
    expect(repository.restored).toEqual({
      prescriptionId: PRESCRIPTION,
      prescriberId: PRACTITIONER,
      sites: [SITE],
      audit: expect.objectContaining({
        userId: USER,
        resourceType: 'prescription',
        action: 'UPDATE',
      }),
    });
    // EN-319. La fila va en la transacción del repositorio, no al registrador.
    expect(repository.stamps).toEqual([
      expect.objectContaining({ resourceId: PRESCRIPTION, action: 'UPDATE' }),
    ]);
    expect(entries).toEqual([]);
  });

  it('PR-107 una cuenta sin ficha profesional no restaura nada', async () => {
    repository.prescriber = null;

    await expect(
      service.restore(PRESCRIPTION, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIBER_PROFILE_REQUIRED' });
    expect(repository.restored).toBeUndefined();
  });

  it('PR-011 rechaza descartar una receta ya emitida, que se anula', async () => {
    // Anular pesa —hay papel en la mano de alguien y una farmacia puede haber
    // dispensado— y descartar es limpieza. Compartir un estado dejaría «esta
    // receta se anuló» sin poder decir cuál de las dos cosas pasó.
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });

    await expect(
      service.discard(PRESCRIPTION, 'Me equivoqué', requester),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_NOT_EDITABLE',
      params: { status: 'ACTIVE' },
    });
    expect(repository.discarded).toBeUndefined();
  });

  it('PR-093 EN-319 deja una fila de bitácora al componer, al emitir, al descartar y al anular, en la transacción de cada escritura', async () => {
    await service.compose(composeRequest, requester);
    await service.issue(PRESCRIPTION, 1, requester);
    await service.discard(PRESCRIPTION, null, requester);
    repository.snapshot = aSnapshot({ status: 'ACTIVE' });
    await service.cancel(PRESCRIPTION, 'Pérdida', requester);

    expect(repository.stamps.map((stamp) => stamp.action)).toEqual([
      'CREATE',
      'UPDATE',
      'UPDATE',
      'UPDATE',
    ]);
    expect(
      repository.stamps.every(
        (stamp) =>
          stamp.resourceType === 'prescription' && stamp.userId === USER,
      ),
    ).toBe(true);
    // EN-319. Ninguna de esas escrituras pasa por el registrador, que traga
    // los fallos.
    expect(entries).toEqual([]);
  });

  it('PR-100 el listado dice qué prescriptor es quien pregunta, o ninguno', async () => {
    expect(
      (await service.listOfEncounter(ENCOUNTER, requester)).callerPrescriberId,
    ).toBe(aPrescriber().practitionerId);
    repository.prescriber = null;
    expect((await service.listOfEncounter(ENCOUNTER, requester)).callerPrescriberId).toBeNull(); // prettier-ignore
  });

  it('PR-092 NO deja fila de bitácora al listar las recetas de una atención', async () => {
    await service.listOfEncounter(ENCOUNTER, requester);

    expect(repository.listed).toBe(1);
    expect(entries).toEqual([]);
  });

  it('PR-092 deja UNA fila de bitácora al leer el documento', async () => {
    repository.document = {
      prescription: aPrescription({ status: 'ACTIVE', issuedAt: new Date() }),
      chartId: 'patient-1',
      allergiesAtIssue: null,
      site: { id: SITE, name: 'Sede', mspUnicode: 'U1', city: 'Quito' },
      patient: {
        familyName: 'Guamán',
        secondFamilyName: null,
        givenName: 'María',
        secondGivenName: null,
        ageYears: 34,
        ageMonths: 2,
        ageDays: 1,
      },
      diagnoses: [],
      prescriber: {
        givenName: 'Ana',
        familyName: 'Villacís',
        acessRegistration: 'ACESS-11223',
        contactPhone: '0991234567',
      },
    };

    await service.document(PRESCRIPTION, requester);

    expect(entries).toHaveLength(1);
    expect(entries[0]?.action).toBe('READ');
  });

  it('PR-117 el documento dice la afirmación en pie de la ficha, y con una alergia no la dice', async () => {
    repository.document = {
      prescription: aPrescription({ status: 'ACTIVE', issuedAt: new Date() }),
      chartId: 'patient-1',
      allergiesAtIssue: null,
      site: { id: SITE, name: 'Sede', mspUnicode: 'U1', city: 'Quito' },
      patient: {
        familyName: 'Guamán',
        secondFamilyName: null,
        givenName: 'María',
        secondGivenName: null,
        ageYears: 34,
        ageMonths: 2,
        ageDays: 1,
      },
      diagnoses: [],
      prescriber: {
        givenName: 'Ana',
        familyName: 'Villacís',
        acessRegistration: 'ACESS-11223',
        contactPhone: '0991234567',
      },
    };
    const assertedAt = new Date();
    absenceReader.standing = { assertedByName: 'Ana Villacís', assertedAt };

    const asserted = await service.document(PRESCRIPTION, requester);
    expect(absenceReader.askedFor).toEqual(['patient-1']);
    expect(asserted.allergyHistory).toBe(
      `Sin alergias conocidas (Ana Villacís, ${clinicalDateOf(assertedAt).split('-').reverse().join('/')})`,
    );

    // Control: nothing standing → ask the patient; an allergy → the allergy.
    absenceReader.standing = null;
    expect((await service.document(PRESCRIPTION, requester)).allergyHistory).toBe('No registradas: pregunte al paciente'); // prettier-ignore
    absenceReader.standing = { assertedByName: 'Ana Villacís', assertedAt };
    allergyReader.allergies = [anAllergy(null, { substanceText: 'Látex' })];
    expect((await service.document(PRESCRIPTION, requester)).allergyHistory).toBe('Látex'); // prettier-ignore
  });

  it('PR-137 una receta emitida dice las alergias que guardó al emitirse, no las de la ficha de hoy', async () => {
    const assertedAt = new Date();
    repository.document = {
      prescription: aPrescription({ status: 'ACTIVE', issuedAt: new Date() }),
      chartId: 'patient-1',
      allergiesAtIssue: {
        allergies: [{ substanceText: 'Sulfas', unconfirmed: true }],
        noKnownAllergies: null,
      },
      site: { id: SITE, name: 'Sede', mspUnicode: 'U1', city: 'Quito' },
      patient: {
        familyName: 'Guamán',
        secondFamilyName: null,
        givenName: 'María',
        secondGivenName: null,
        ageYears: 34,
        ageMonths: 2,
        ageDays: 1,
      },
      diagnoses: [],
      prescriber: {
        givenName: 'Ana',
        familyName: 'Villacís',
        acessRegistration: 'ACESS-11223',
        contactPhone: '0991234567',
      },
    };
    // Today the chart says otherwise: Sulfas confirmed, and Penicilina.
    allergyReader.allergies = [
      anAllergy(null, { substanceText: 'Sulfas' }),
      anAllergy(null, { substanceText: 'Penicilina' }),
    ];

    const issued = await service.document(PRESCRIPTION, requester);
    expect(issued.allergyHistory).toBe('Sulfas (sin confirmar)');
    expect(issued.allergies).toEqual(['Sulfas']);

    // The kept «sin alergias conocidas», with who and when.
    repository.document = {
      ...repository.document,
      allergiesAtIssue: {
        allergies: [],
        noKnownAllergies: { assertedByName: 'Ana Villacís', assertedAt },
      },
    };
    expect(
      (await service.document(PRESCRIPTION, requester)).allergyHistory,
    ).toBe(
      `Sin alergias conocidas (Ana Villacís, ${clinicalDateOf(assertedAt).split('-').reverse().join('/')})`,
    );

    // Control: without the copy (a draft, or issued before PR-136), the chart.
    repository.document = { ...repository.document, allergiesAtIssue: null };
    expect((await service.document(PRESCRIPTION, requester)).allergyHistory).toBe('Sulfas, Penicilina'); // prettier-ignore
  });

  it('PR-136 al emitir guarda las alergias leídas con la emisión, y sobre una ficha vacía la afirmación en pie', async () => {
    const assertedAt = new Date();
    absenceReader.standing = { assertedByName: 'Ana Villacís', assertedAt, unconfirmed: true }; // prettier-ignore
    repository.snapshot = {
      ...aSnapshot(),
      allergiesOnReceta: [{ substanceText: 'Sulfas', unconfirmed: true }],
    };
    await service.issue(PRESCRIPTION, 1, requester);
    expect(repository.issuePlan?.allergiesAtIssue).toEqual({
      allergies: [{ substanceText: 'Sulfas', unconfirmed: true }],
      noKnownAllergies: null,
    });

    repository.snapshot = aSnapshot();
    await service.issue(PRESCRIPTION, 1, requester);
    expect(absenceReader.askedFor).toContain('patient-1');
    expect(repository.issuePlan?.allergiesAtIssue).toEqual({
      allergies: [],
      noKnownAllergies: {
        assertedByName: 'Ana Villacís',
        assertedAt,
        unconfirmed: true,
      },
    });
  });

  it('PR-006 responde 404 de dominio cuando el documento es de otra sede', async () => {
    repository.document = null;

    await expect(
      service.document(PRESCRIPTION, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_NOT_FOUND' });
    // Y no deja rastro: un 404 no es una divulgación.
    expect(entries).toEqual([]);
  });

  it('PR-001 rechaza listar las recetas de una atención fuera del alcance', async () => {
    repository.encounter = null;

    await expect(
      service.listOfEncounter(ENCOUNTER, requester),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_ENCOUNTER_NOT_FOUND' });
  });
});
