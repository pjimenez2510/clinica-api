import { PinoLogger } from 'nestjs-pino';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { ConsultationRepricer } from '../../../shared/billing/consultation-repricer.port';
import type { ProcedureChargeSync } from '../../../shared/billing/procedure-charge-sync.port';

import type {
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  DiagnosisCorrectionRequiresSignatureError,
  EncounterAlreadyClosedError,
  EncounterNotFoundError,
  PractitionerNotLicensedError,
  ProcedureCorrectionRequiresSignatureError,
  ProcedureRetractionReasonRequiredError,
} from '../domain/encounter.errors';
import type {
  ClinicalCodingRepository,
  DiagnosisEdit,
  DiagnosisRestoration,
  DiagnosisRetraction,
  DiagnosisVersionView,
  DiagnosisView,
  EncounterCodingCorrection,
  EncounterCodingView,
  NewDiagnosis,
  PrimaryChange,
  NewProcedure,
  RecordedProcedureView,
  RetractedDiagnosisView,
  ProcedureEdit,
  ProcedureRestoration,
  ProcedureRetraction,
  ProcedureVersionView,
  RetractedProcedureView,
} from '../domain/clinical-coding.repository';
import type { RefusalView } from '../domain/procedure-consent';
import type {
  EncounterQuery,
  EncounterRepository,
  EncounterView,
  PractitionerIdentity,
} from '../domain/encounter.repository';
import {
  ClinicalCodingService,
  type CodingRequester,
} from './clinical-coding.service';

/**
 * Block K's use cases, against an in-memory port.
 *
 * WHAT A DOUBLE CAN PROVE HERE is exactly the list of things that are NOT
 * database guarantees: the order of the refusals, that a discharged attention
 * takes no new diagnosis, what leaves a row in the access trail, that the
 * per-diagnosis occurrence is never derived from the attention's own visit
 * sequence, and that no amount ever crosses this boundary.
 *
 * ⚠️ WHAT IS DELIBERATELY NOT HERE: the frozen snapshot (EN-041), the validity
 * of the concept on the day of care (EN-042) and the single principal
 * diagnosis (EN-043). All three are PostgreSQL's, and a double returning what
 * we asked it for would prove none of them — they are exercised in
 * `test/integration/encounter-diagnoses.spec.ts` against a real database.
 */

const SITE = 'site-1';
const OTHER_SITE = 'site-2';
const ENCOUNTER = 'encounter-1';
const USER = 'user-1';
const CONCEPT = 'concept-1';

const requester: CodingRequester = {
  userId: USER,
  sites: [SITE],
  // EN-212, D-117.13. Signs the history where it writes it, like a doctor.
  signSites: [SITE],
  ip: '10.0.0.9',
  userAgent: 'vitest',
};

const anEncounter = (
  overrides: Partial<EncounterView> = {},
): EncounterView => ({
  id: ENCOUNTER,
  siteId: SITE,
  practitionerId: 'practitioner-1',
  patientId: 'patient-1',
  agendaEntryId: null,
  startedAt: new Date('2026-09-14T14:00:00Z'),
  endedAt: null,
  status: 'OPEN',
  careModality: 'MORBIDITY',
  careSetting: 'INTRAMURAL',
  carePlace: 1,
  medicoDelBarrio: false,
  visitSequence: 'SUBSEQUENT',
  ageYears: 36,
  ageMonths: 2,
  ageDays: 4,
  siteAltitudeMeters: 2850,
  dischargeCondition: null,
  closedById: null,
  closedAt: null,
  closedBySubstituteReason: null,
  annulment: null,
  interruption: null,
  hold: null,
  ...overrides,
});

/**
 * Only the two methods this service uses. The rest of `EncounterRepository`
 * would be dead weight in this file, so it is stubbed by assertion rather than
 * implemented — a double that implements more than the subject calls is a
 * double that hides which dependency the subject actually has.
 */
class FakeEncounters {
  stored: EncounterView = anEncounter();
  identity: PractitionerIdentity | null = {
    practitionerId: 'practitioner-1',
    acessRegistration: 'ACESS-1001',
    acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000),
  };

  findPractitionerByUser(): Promise<PractitionerIdentity | null> {
    return Promise.resolve(this.identity);
  }

  findById(query: EncounterQuery): Promise<EncounterView | null> {
    const inScope =
      query.sites === 'all' || query.sites.includes(this.stored.siteId);
    return Promise.resolve(
      query.encounterId === this.stored.id && inScope ? this.stored : null,
    );
  }
}

class FakeCoding implements ClinicalCodingRepository {
  written: NewDiagnosis[] = [];
  performed: NewProcedure[] = [];
  diagnoses: DiagnosisView[] = [];
  procedures: RecordedProcedureView[] = [];

  addDiagnosis(diagnosis: NewDiagnosis): Promise<DiagnosisView> {
    this.written.push(diagnosis);
    const view: DiagnosisView = {
      id: `diagnosis-${String(this.written.length)}`,
      encounterId: diagnosis.encounterId,
      conceptId: diagnosis.conceptId,
      cie10Code: 'J020',
      cie10Display: 'Faringitis estreptocócica',
      certainty: diagnosis.certainty,
      occurrence: diagnosis.occurrence,
      rank: diagnosis.rank ?? 1,
      careModality: 'MORBIDITY',
      notifiable: diagnosis.notifiable ?? false,
      mayBePrincipal: true,
      note: diagnosis.note ?? null,
      recordedAt: new Date('2026-09-14T14:20:00Z'),
      editedAt: null,
    };
    this.diagnoses.push(view);
    return Promise.resolve(view);
  }

  diagnosesOf(): Promise<DiagnosisView[]> {
    return Promise.resolve(this.diagnoses);
  }

  addProcedure(procedure: NewProcedure): Promise<RecordedProcedureView> {
    this.performed.push(procedure);
    const view: RecordedProcedureView = {
      id: `procedure-${String(this.performed.length)}`,
      encounterId: procedure.encounterId,
      conceptId: procedure.conceptId,
      procedureCode: '23.09',
      procedureDisplay: 'Extracción dental',
      quantity: procedure.quantity,
      performedAt: procedure.performedAt ?? new Date('2026-09-14T14:30:00Z'),
      note: procedure.note ?? null,
      editedAt: null,
      consent: null,
      lateEntry: null,
    };
    this.procedures.push(view);
    return Promise.resolve(view);
  }

  proceduresOf(): Promise<RecordedProcedureView[]> {
    return Promise.resolve(this.procedures);
  }

  procedureEdits: ProcedureEdit[] = [];

  editProcedure(edit: ProcedureEdit): Promise<RecordedProcedureView> {
    this.procedureEdits.push(edit);
    return Promise.resolve({
      ...this.procedures[0]!,
      quantity: edit.quantity ?? this.procedures[0]!.quantity,
      editedAt: new Date('2026-09-14T14:40:00Z'), // fecha-fija: el doble sólo la devuelve
    });
  }

  procedureVersions(): Promise<ProcedureVersionView[]> {
    return Promise.resolve([]);
  }

  procedureRetractions: ProcedureRetraction[] = [];

  retractProcedure(retraction: ProcedureRetraction): Promise<void> {
    this.procedureRetractions.push(retraction);
    return Promise.resolve();
  }

  procedureRestorations: ProcedureRestoration[] = [];

  restoreProcedure(
    restoration: ProcedureRestoration,
  ): Promise<RecordedProcedureView> {
    this.procedureRestorations.push(restoration);
    return Promise.resolve({
      ...this.procedures[0]!,
      id: 'procedure-restored',
    });
  }

  retractedProceduresOf(): Promise<RetractedProcedureView[]> {
    return Promise.resolve([]);
  }

  refusalsOf(): Promise<RefusalView[]> {
    return Promise.resolve([]);
  }

  retracted: DiagnosisRetraction[] = [];

  retractDiagnosis(retraction: DiagnosisRetraction): Promise<void> {
    this.retracted.push(retraction);
    return Promise.resolve();
  }

  madePrimary: string[] = [];
  primaryChanges: PrimaryChange[] = [];

  makePrimary(change: PrimaryChange): Promise<DiagnosisView[]> {
    this.madePrimary.push(change.diagnosisId);
    this.primaryChanges.push(change);
    return Promise.resolve(this.diagnoses);
  }

  edits: DiagnosisEdit[] = [];

  editDiagnosis(edit: DiagnosisEdit): Promise<DiagnosisView> {
    this.edits.push(edit);
    return Promise.resolve(this.diagnoses[0]!);
  }

  diagnosisVersions(): Promise<DiagnosisVersionView[]> {
    return Promise.resolve([]);
  }

  certificateCodes: string[] = [];
  prescriptionCodes: string[] = [];

  codesPrintedOnPrescriptions(): Promise<string[]> {
    return Promise.resolve(this.prescriptionCodes);
  }

  orderCodes: string[] = [];

  codesPrintedOnOrders(): Promise<string[]> {
    return Promise.resolve(this.orderCodes);
  }

  restored: DiagnosisRestoration[] = [];

  restoreDiagnosis(restoration: DiagnosisRestoration): Promise<DiagnosisView> {
    this.restored.push(restoration);
    return Promise.resolve({ ...this.diagnoses[0]!, id: 'diagnosis-restored' });
  }

  codesPrintedOnCertificates(): Promise<string[]> {
    return Promise.resolve(this.certificateCodes);
  }

  retractedDiagnosesOf(): Promise<RetractedDiagnosisView[]> {
    return Promise.resolve([]);
  }

  corrections: EncounterCodingCorrection[] = [];

  correctEncounterCoding(
    correction: EncounterCodingCorrection,
  ): Promise<EncounterCodingView> {
    this.corrections.push(correction);
    return Promise.resolve({
      careModality: correction.careModality ?? 'MORBIDITY',
      visitSequence: correction.visitSequence ?? 'FIRST_TIME',
      carePlace: correction.carePlace ?? 1,
      medicoDelBarrio: correction.medicoDelBarrio ?? false,
    });
  }
}

describe('los casos de uso del bloque K', () => {
  let encounters: FakeEncounters;
  let coding: FakeCoding;
  let audit: AccessAuditRecorder & { entries: AccessAuditEntry[] };
  let service: ClinicalCodingService;
  let repricer: {
    repriceConsultation: Mock<ConsultationRepricer['repriceConsultation']>;
  };
  let charges: {
    procedureChanged: Mock<ProcedureChargeSync['procedureChanged']>;
  };

  beforeEach(() => {
    encounters = new FakeEncounters();
    coding = new FakeCoding();
    const entries: AccessAuditEntry[] = [];
    audit = {
      entries,
      record: (entry: AccessAuditEntry) => {
        entries.push(entry);
        return Promise.resolve();
      },
    };
    const logger = {
      setContext: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as unknown as PinoLogger;

    repricer = {
      repriceConsultation: vi
        .fn<ConsultationRepricer['repriceConsultation']>()
        .mockResolvedValue(undefined),
    };

    charges = {
      procedureChanged: vi
        .fn<ProcedureChargeSync['procedureChanged']>()
        .mockResolvedValue(undefined),
    };

    service = new ClinicalCodingService(
      coding,
      encounters as unknown as EncounterRepository,
      audit,
      logger,
      repricer,
      charges,
    );
  });

  const aDiagnosis = (overrides: Record<string, unknown> = {}) => ({
    encounterId: ENCOUNTER,
    conceptId: CONCEPT,
    certainty: 'DEFINITIVE' as const,
    occurrence: 'FIRST_TIME' as const,
    ...overrides,
  });

  it('EN-040 registra el diagnóstico contra el CONCEPTO y nunca contra un código tecleado', async () => {
    /**
     * No hay campo de código en la petición y no lo hay a propósito: un código
     * escrito a mano produce `E119`, `E11.9` y `E 11.9` como tres
     * enfermedades distintas, y el reporte del mes las cuenta por separado.
     */
    const diagnosis = await service.recordDiagnosis(aDiagnosis(), requester);

    expect(coding.written[0]?.conceptId).toBe(CONCEPT);
    expect(diagnosis.cie10Code).toBe('J020');
  });

  it('EN-045 no deriva primera-vez/subsecuente de la secuencia de la atención', async () => {
    /**
     * ⚠️ EL CASO QUE HACE FALSA LA DERIVACIÓN. La atención es SUBSEQUENT —el
     * paciente viene por su hipertensión— y hoy se le diagnostica diabetes,
     * que es de PRIMERA VEZ. Derivar una de otra deja la incidencia de
     * diabetes del mes en cero.
     */
    expect(encounters.stored.visitSequence).toBe('SUBSEQUENT');

    const diagnosis = await service.recordDiagnosis(
      aDiagnosis({ occurrence: 'FIRST_TIME' }),
      requester,
    );

    expect(diagnosis.occurrence).toBe('FIRST_TIME');
    expect(coding.written[0]?.occurrence).toBe('FIRST_TIME');
  });

  it('EN-044 guarda la condición del diagnóstico tal como llega', async () => {
    const diagnosis = await service.recordDiagnosis(
      aDiagnosis({ certainty: 'PRESUMPTIVE' }),
      requester,
    );
    expect(diagnosis.certainty).toBe('PRESUMPTIVE');
  });

  it('EN-049 traslada la marca de notificación obligatoria sin inventarla', async () => {
    /**
     * Es un apaño declarado: la lista del MSP tiene que ser propiedad del
     * CONCEPTO, y hoy no hay columna. Lo que este servicio no hace es
     * fingir que la deduce.
     */
    const marked = await service.recordDiagnosis(
      aDiagnosis({ notifiable: true }),
      requester,
    );
    expect(marked.notifiable).toBe(true);

    const unmarked = await service.recordDiagnosis(aDiagnosis(), requester);
    expect(unmarked.notifiable).toBe(false);
  });

  it('EN-047 admite más de tres diagnósticos en una atención', async () => {
    /**
     * El formulario tiene tres casillas y la historia clínica no tiene por qué
     * tenerlas: recortar el expediente a tres porque la hoja A3 tiene tres es
     * dejar de registrar lo que el paciente tiene. El recorte es de la
     * exportación.
     */
    for (const rank of [1, 2, 3, 4]) {
      await service.recordDiagnosis(aDiagnosis({ rank }), requester);
    }

    const { items } = await service.diagnosesOf(ENCOUNTER, requester);
    expect(items).toHaveLength(4);
  });

  it('EN-180 quita un diagnóstico como acto de quien lo quita, y un motivo en blanco no es motivo', async () => {
    await service.retractDiagnosis(
      { encounterId: ENCOUNTER, diagnosisId: 'diagnosis-1', reason: '   ' },
      requester,
    );

    expect(coding.retracted).toEqual([
      expect.objectContaining({
        diagnosisId: 'diagnosis-1',
        reason: null,
        retractedById: requester.userId,
        // EN-319. The row travels with the write, for its transaction.
        audit: expect.objectContaining({
          userId: USER,
          resourceType: 'encounter_diagnosis',
          action: 'UPDATE',
        }) as unknown,
      }),
    ]);
    expect(audit.entries).toEqual([]);
  });

  it.each(['DISCHARGED', 'COMPLETED'] as const)(
    'EN-188 quita un diagnóstico y cambia el principal de una atención con alta (%s)',
    async (status) => {
      encounters.stored = anEncounter({
        status,
        endedAt: new Date('2026-09-14T15:00:00Z'), // fecha-fija: la de la atención de prueba
        dischargeCondition: 'ALIVE',
      });

      await service.retractDiagnosis(
        {
          encounterId: ENCOUNTER,
          diagnosisId: 'diagnosis-1',
          reason: 'Código equivocado',
        },
        requester,
      );
      await service.makePrimary(ENCOUNTER, 'diagnosis-2', requester);

      expect(coding.retracted).toEqual([
        expect.objectContaining({ reason: 'Código equivocado' }),
      ]);
      expect(coding.madePrimary).toEqual(['diagnosis-2']);
    },
  );

  it.each(['DISCONTINUED', 'ENTERED_IN_ERROR'] as const)(
    'EN-180 no quita un diagnóstico de una atención %s',
    async (status) => {
      encounters.stored = anEncounter({
        status,
        endedAt: new Date('2026-09-14T15:00:00Z'), // fecha-fija: la de la atención de prueba
      });

      await expect(
        service.retractDiagnosis(
          { encounterId: ENCOUNTER, diagnosisId: 'diagnosis-1', reason: 'x' },
          requester,
        ),
      ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
      await expect(
        service.makePrimary(ENCOUNTER, 'diagnosis-1', requester),
      ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
      expect(coding.retracted).toHaveLength(0);
      expect(audit.entries).toHaveLength(0);
    },
  );

  it('EN-212 EN-319 edita como acto de quien edita, su fila de bitácora viaja con la escritura, y un motivo en blanco no es motivo', async () => {
    await service.recordDiagnosis(aDiagnosis(), requester);
    audit.entries.length = 0;

    await service.editDiagnosis(
      {
        encounterId: ENCOUNTER,
        diagnosisId: 'diagnosis-1',
        certainty: 'PRESUMPTIVE',
        reason: '   ',
      },
      requester,
    );

    expect(coding.edits).toEqual([
      expect.objectContaining({
        diagnosisId: 'diagnosis-1',
        certainty: 'PRESUMPTIVE',
        reason: null,
        editedById: USER,
        mayCorrectAfterDischarge: true,
        audit: expect.objectContaining({
          userId: USER,
          resourceType: 'encounter_diagnosis',
          action: 'UPDATE',
        }) as unknown,
      }),
    ]);
    expect(audit.entries).toEqual([]);
  });

  it('EN-212 D-117.13 tras el alta corrige sólo quien firma historia en la sede y con registro vigente; nada se escribe si no', async () => {
    encounters.stored = anEncounter({
      status: 'DISCHARGED',
      endedAt: new Date('2026-09-14T15:00:00Z'), // fecha-fija: la de la atención de prueba
      dischargeCondition: 'ALIVE',
    });
    const edit = {
      encounterId: ENCOUNTER,
      diagnosisId: 'diagnosis-1',
      certainty: 'PRESUMPTIVE' as const,
    };

    // Signs at another site only: not here.
    await expect(
      service.editDiagnosis(edit, { ...requester, signSites: [OTHER_SITE] }),
    ).rejects.toBeInstanceOf(DiagnosisCorrectionRequiresSignatureError);
    await expect(
      service.makePrimary(ENCOUNTER, 'diagnosis-1', {
        ...requester,
        signSites: [],
      }),
    ).rejects.toBeInstanceOf(DiagnosisCorrectionRequiresSignatureError);

    encounters.identity = {
      practitionerId: 'practitioner-1',
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    };
    await expect(service.editDiagnosis(edit, requester)).rejects.toBeInstanceOf(
      PractitionerNotLicensedError,
    );
    expect(coding.edits).toHaveLength(0);
    expect(audit.entries).toHaveLength(0);

    // Positive control: in force, and signing here.
    encounters.identity = { practitionerId: 'practitioner-1', acessRegistration: 'ACESS-1001', acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000) }; // prettier-ignore
    encounters.stored = { ...encounters.stored, status: 'OPEN' };
    await service.recordDiagnosis(aDiagnosis(), requester);
    encounters.stored = { ...encounters.stored, status: 'DISCHARGED' };
    await service.editDiagnosis(edit, { ...requester, signSites: 'all' });
    expect(coding.edits).toHaveLength(1);
  });

  it('EN-212 D-117.13 con la atención viva, la licencia vencida viaja al adaptador como «no corrige tras el alta», por si el alta llega antes del bloqueo', async () => {
    const edit = {
      encounterId: ENCOUNTER,
      diagnosisId: 'diagnosis-1',
      certainty: 'PRESUMPTIVE' as const,
    };
    await service.recordDiagnosis(aDiagnosis(), requester);
    encounters.identity = {
      practitionerId: 'practitioner-1',
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    };

    // Live: the edit goes through, and the adapter is told why it may not
    // once it finds the discharge under the lock.
    await service.editDiagnosis(edit, requester);
    expect(coding.edits[0]).toMatchObject({
      mayCorrectAfterDischarge: false,
      afterDischargeRefusal: 'NOT_LICENSED',
    });

    // Positive control: in force, it may.
    encounters.identity = { practitionerId: 'practitioner-1', acessRegistration: 'ACESS-1001', acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000) }; // prettier-ignore
    await service.editDiagnosis(edit, requester);
    expect(coding.edits[1]).toMatchObject({ mayCorrectAfterDischarge: true });
    expect(coding.edits[1]?.afterDischargeRefusal).toBeUndefined();

    // Signing elsewhere only.
    await service.editDiagnosis(edit, {
      ...requester,
      signSites: [OTHER_SITE],
    });
    expect(coding.edits[2]).toMatchObject({
      mayCorrectAfterDischarge: false,
      afterDischargeRefusal: 'NOT_SIGNER',
    });
  });

  it('EN-189 sirve con cada diagnóstico si un certificado emitido imprimió su código', async () => {
    await service.recordDiagnosis(aDiagnosis(), requester);
    coding.certificateCodes = ['J020'];

    const { items } = await service.diagnosesOf(ENCOUNTER, requester);
    expect(items.map((item) => item.printedOnCertificate)).toEqual([true]);

    coding.certificateCodes = ['A09'];
    const again = await service.diagnosesOf(ENCOUNTER, requester);
    expect(again.items.map((item) => item.printedOnCertificate)).toEqual([
      false,
    ]);
  });

  it('EN-214 sirve con cada diagnóstico si una receta emitida imprimió su código', async () => {
    await service.recordDiagnosis(aDiagnosis(), requester);
    coding.prescriptionCodes = ['J020'];

    const { items } = await service.diagnosesOf(ENCOUNTER, requester);
    expect(items.map((item) => item.printedOnPrescription)).toEqual([true]);
  });

  it('ORD-121 sirve con cada diagnóstico si una orden emitida imprimió su código', async () => {
    await service.recordDiagnosis(aDiagnosis(), requester);
    coding.orderCodes = ['J020'];

    const { items } = await service.diagnosesOf(ENCOUNTER, requester);
    expect(items.map((item) => item.printedOnOrder)).toEqual([true]);
  });

  it('EN-213 EN-319 «Deshacer» es un acto de quien deshace, sólo en la atención viva, y su fila de bitácora viaja con la escritura', async () => {
    await service.recordDiagnosis(aDiagnosis(), requester);
    audit.entries.length = 0;

    const back = await service.restoreDiagnosis(
      ENCOUNTER,
      'diagnosis-1',
      requester,
    );
    expect(back.id).toBe('diagnosis-restored');
    expect(coding.restored).toEqual([
      expect.objectContaining({
        retractionId: 'diagnosis-1',
        restoredById: USER,
        // The id is the new row's, which the adapter numbers.
        audit: expect.objectContaining({
          userId: USER,
          resourceType: 'encounter_diagnosis',
          action: 'CREATE',
        }) as unknown,
      }),
    ]);
    expect(audit.entries).toEqual([]);

    encounters.stored = anEncounter({
      status: 'DISCHARGED',
      endedAt: new Date('2026-09-14T15:00:00Z'), // fecha-fija: la de la atención de prueba
      dischargeCondition: 'ALIVE',
    });
    await expect(
      service.restoreDiagnosis(ENCOUNTER, 'diagnosis-1', requester),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
    expect(coding.restored).toHaveLength(1);
  });

  it('EN-215 tras el alta sólo registra un diagnóstico quien firma historia en la sede; interrumpida, nadie', async () => {
    /**
     * D-117.12: tras el alta el código correcto se añade, porque el RDACAA lee
     * los diagnósticos de la atención y no la nota. Es corregir la
     * codificación, así que D-117.13 pide `record:sign`.
     */
    encounters.stored = anEncounter({
      status: 'DISCHARGED',
      endedAt: new Date('2026-09-14T15:00:00Z'), // fecha-fija: la del doble
      dischargeCondition: 'ALIVE',
    });

    await expect(
      service.recordDiagnosis(aDiagnosis(), { ...requester, signSites: [] }),
    ).rejects.toBeInstanceOf(DiagnosisCorrectionRequiresSignatureError);
    expect(coding.written).toHaveLength(0);

    encounters.stored = anEncounter({ status: 'DISCONTINUED' });
    await expect(
      service.recordDiagnosis(aDiagnosis(), requester),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
    expect(coding.written).toHaveLength(0);
  });

  it('BI-203 corregir primera vez o subsecuente avisa a caja para re-tarifar la consulta; la modalidad sola no', async () => {
    await service.correctEncounterCoding(
      { encounterId: ENCOUNTER, careModality: 'PREVENTION' },
      requester,
    );
    expect(repricer.repriceConsultation).not.toHaveBeenCalled();

    await service.correctEncounterCoding(
      { encounterId: ENCOUNTER, visitSequence: 'FIRST_TIME' },
      requester,
    );
    expect(repricer.repriceConsultation).toHaveBeenCalledWith({
      encounterId: ENCOUNTER,
      siteId: encounters.stored.siteId,
      changedById: requester.userId,
    });
  });

  it('EN-121 responde «no existe» a un diagnóstico de una atención de otra sede', async () => {
    encounters.stored = anEncounter({ siteId: OTHER_SITE });

    await expect(
      service.recordDiagnosis(aDiagnosis(), requester),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);
  });

  it('EN-122 EN-319 deja constancia de quién registró, en la transacción del alta, y de quién leyó un diagnóstico', async () => {
    await service.recordDiagnosis(aDiagnosis(), requester);
    await service.diagnosesOf(ENCOUNTER, requester);

    expect(coding.written[0]?.audit).toEqual({
      userId: USER,
      resourceType: 'encounter_diagnosis',
      action: 'CREATE',
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    // The read stays on the recorder that fails open.
    expect(
      audit.entries.map((entry) => [entry.resourceType, entry.action]),
    ).toEqual([['encounter_diagnosis', 'READ']]);
  });

  it('EN-122 no deja constancia de una atención que no existe: nada se divulgó', async () => {
    await expect(
      service.diagnosesOf('encounter-desconocida', requester),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);
    expect(audit.entries).toEqual([]);
  });

  it('EN-124 no escribe el código CIE-10 en el registro de la aplicación', async () => {
    /**
     * El diagnóstico de una persona identificable en una línea de log es el
     * dato más sensible del sistema en un archivo que nadie trata como
     * clínico. Lo que sale es la sede y el hecho.
     */
    const logger = {
      setContext: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as unknown as PinoLogger;
    const watched = new ClinicalCodingService(
      coding,
      encounters as unknown as EncounterRepository,
      audit,
      logger,
      { repriceConsultation: vi.fn() },
      { procedureChanged: vi.fn() },
    );

    await watched.recordDiagnosis(aDiagnosis(), requester);

    const calls = (logger.info as unknown as { mock: { calls: unknown[][] } })
      .mock.calls;
    const [context] = calls[0] as [Record<string, unknown>, string];
    expect(context).toEqual({
      site_id: SITE,
      action: 'DIAGNOSIS_RECORDED',
    });
  });

  it('EN-050 registra el procedimiento con la cantidad de veces que se realizó', async () => {
    // El ejemplo del propio instructivo: dos exodoncias en la misma atención.
    const procedure = await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 2 },
      requester,
    );

    expect(procedure.quantity).toBe(2);
    expect(coding.performed[0]?.quantity).toBe(2);
  });

  it('EN-051 no deja pasar ningún importe por esta frontera', async () => {
    /**
     * ⚠️ LA AUSENCIA ES EL REQUISITO. `encounter_procedure.tariff_amount` se
     * retiró del esquema el 11-10-2026 (D-218 §3), sin que nada lo leyera: lo que
     * cuesta el procedimiento es un `charge_item` de `billing`, resuelto por
     * la lista de precios del pagador en la fecha del servicio. Una fila
     * clínica que además lleva el dinero son dos registros en uno.
     */
    const procedure = await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
      requester,
    );

    const money = /amount|price|precio|importe|tarif/i;
    expect(Object.keys(procedure).filter((key) => money.test(key))).toEqual([]);
    expect(
      Object.keys(coding.performed[0] ?? {}).filter((key) => money.test(key)),
    ).toEqual([]);
  });

  it('EN-151 registra un procedimiento de rutina sin pedir consentimiento suscrito', async () => {
    /**
     * Textual del A.M. 5316 §7.6.d: «no se requiere un consentimiento
     * informado suscrito en las intervenciones de riesgo mínimo». Se escribe
     * como requisito negativo porque el fallo es construir de más: una barrera
     * aquí entrena a todo el mundo a hacer clic sin leer, y entonces el
     * consentimiento que sí importa se firma con el mismo automatismo.
     */
    const procedure = await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
      requester,
    );

    expect(procedure.id).toBeTruthy();
    expect(coding.performed).toHaveLength(1);
  });

  it('EN-152 lleva el 024 firmado al repositorio con quien lo registra; quién informó viaja en el papel (D-199.4)', async () => {
    await service.recordProcedure(
      {
        encounterId: ENCOUNTER,
        conceptId: CONCEPT,
        quantity: 1,
        consent: { kind: 'SIGNED', signer: 'PATIENT', representative: null },
      },
      requester,
    );

    expect(coding.performed[0]?.consent).toEqual({
      paper: { kind: 'SIGNED', signer: 'PATIENT', representative: null },
      recordedById: requester.userId,
    });
  });

  it('EN-153 la hoja de procedimientos sirve también las negativas', async () => {
    const sheet = await service.proceduresOf(ENCOUNTER, requester);
    expect(sheet.refusals).toEqual([]);
  });

  it('EN-247 EN-248 tras el alta registra un procedimiento quien firma historia en la sede, y avisa a caja; interrumpida, nadie', async () => {
    encounters.stored = anEncounter({
      status: 'DISCHARGED',
      endedAt: new Date('2026-09-14T15:00:00Z'), // fecha-fija: sólo viaja en el doble
      dischargeCondition: 'ALIVE',
    });

    await expect(
      service.recordProcedure(
        { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
        { ...requester, signSites: [] },
      ),
    ).rejects.toBeInstanceOf(ProcedureCorrectionRequiresSignatureError);
    expect(coding.performed).toHaveLength(0);

    const recorded = await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
      requester,
    );
    expect(coding.performed[0]).toMatchObject({
      mayCorrectAfterDischarge: true,
    });
    expect(charges.procedureChanged).toHaveBeenCalledWith({
      encounterId: ENCOUNTER,
      siteId: SITE,
      changedById: requester.userId,
      procedureId: recorded.id,
      change: 'RECORDED',
    });

    encounters.stored = anEncounter({ status: 'DISCONTINUED' });
    await expect(
      service.recordProcedure(
        { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
        requester,
      ),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
    expect(coding.performed).toHaveLength(1);
  });

  it('EN-050 EN-319 deja constancia de quién registró, en la transacción del alta, y de quién leyó un procedimiento', async () => {
    await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
      requester,
    );
    await service.proceduresOf(ENCOUNTER, requester);

    expect(coding.performed[0]).toMatchObject({
      audit: {
        userId: USER,
        resourceType: 'encounter_procedure',
        action: 'CREATE',
      },
    });
    expect(
      audit.entries.map((entry) => [entry.resourceType, entry.action]),
    ).toEqual([['encounter_procedure', 'READ']]);
  });
  it('EN-244 EN-248 corrige un procedimiento de la atención viva con quien corrige y avisa a caja después', async () => {
    await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 2 },
      requester,
    );

    const edited = await service.editProcedure(
      {
        encounterId: ENCOUNTER,
        procedureId: 'procedure-1',
        quantity: 1,
        note: '  ',
      },
      requester,
    );

    expect(edited.quantity).toBe(1);
    expect(coding.procedureEdits[0]).toMatchObject({
      procedureId: 'procedure-1',
      quantity: 1,
      // A blank note clears it.
      note: null,
      editedById: requester.userId,
    });
    expect(charges.procedureChanged).toHaveBeenCalledWith({
      encounterId: ENCOUNTER,
      siteId: SITE,
      changedById: requester.userId,
      procedureId: 'procedure-1',
      change: 'EDITED',
    });
    expect(coding.procedureEdits[0]).toMatchObject({
      audit: {
        userId: USER,
        resourceType: 'encounter_procedure',
        action: 'UPDATE',
      },
    });
    expect(audit.entries).toEqual([]);
  });

  it('EN-319 cada escritura del bloque K lleva su sello al repositorio y ninguna pasa por el registrador que falla abierto', async () => {
    await service.recordDiagnosis(aDiagnosis(), requester);
    await service.makePrimary(ENCOUNTER, 'diagnosis-1', requester);
    await service.correctEncounterCoding(
      { encounterId: ENCOUNTER, visitSequence: 'FIRST_TIME' },
      requester,
    );
    await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
      requester,
    );
    await service.retractProcedure(
      { encounterId: ENCOUNTER, procedureId: 'procedure-1', reason: 'Error' },
      requester,
    );
    await service.restoreProcedure(ENCOUNTER, 'procedure-1', requester);

    expect(coding.primaryChanges[0]?.audit).toMatchObject({
      userId: USER,
      resourceType: 'encounter_diagnosis',
      action: 'UPDATE',
    });
    // The attention's own coding is audited as the attention.
    expect(coding.corrections[0]?.audit).toMatchObject({
      userId: USER,
      resourceType: 'encounter',
      action: 'UPDATE',
    });
    expect(coding.procedureRetractions[0]?.audit).toMatchObject({
      userId: USER,
      resourceType: 'encounter_procedure',
      action: 'UPDATE',
    });
    expect(coding.procedureRestorations[0]?.audit).toMatchObject({
      userId: USER,
      resourceType: 'encounter_procedure',
      action: 'CREATE',
    });
    // No stamp names its row: the adapter writes the id it wrote.
    expect(coding.procedureRestorations[0]?.audit.resourceId).toBeUndefined();
    expect(audit.entries).toEqual([]);
  });

  it('EN-244 EN-245 EN-247 tras el alta corrige y quita quien firma historia en la sede con registro vigente; restaurar, no (D-194.1)', async () => {
    encounters.stored = anEncounter({
      status: 'DISCHARGED',
      endedAt: new Date('2026-09-14T15:00:00Z'), // fecha-fija: sólo viaja en el doble
      dischargeCondition: 'ALIVE',
    });
    const edit = { encounterId: ENCOUNTER, procedureId: 'p', quantity: 1 };
    const retraction = {
      encounterId: ENCOUNTER,
      procedureId: 'p',
      reason: 'Registrado por error',
    };
    await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 2 },
      requester,
    );
    charges.procedureChanged.mockClear();

    // Sin `record:sign` en la sede: nada se escribe ni se avisa.
    const notSigner = { ...requester, signSites: [OTHER_SITE] };
    await expect(service.editProcedure(edit, notSigner)).rejects.toBeInstanceOf(
      ProcedureCorrectionRequiresSignatureError,
    );
    await expect(
      service.retractProcedure(retraction, notSigner),
    ).rejects.toBeInstanceOf(ProcedureCorrectionRequiresSignatureError);

    // Con el registro ACESS vencido, tampoco (D-117.13).
    encounters.identity = {
      practitionerId: 'practitioner-1',
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    };
    await expect(service.editProcedure(edit, requester)).rejects.toBeInstanceOf(
      PractitionerNotLicensedError,
    );
    expect(coding.procedureEdits).toHaveLength(0);
    expect(coding.procedureRetractions).toHaveLength(0);
    expect(charges.procedureChanged).not.toHaveBeenCalled();

    // Control positivo: quien firma en la sede con registro vigente.
    encounters.identity = {
      practitionerId: 'practitioner-1',
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000),
    };
    await service.editProcedure(edit, requester);
    await service.retractProcedure(retraction, requester);
    expect(coding.procedureEdits[0]).toMatchObject({
      mayCorrectAfterDischarge: true,
    });
    expect(coding.procedureRetractions[0]).toMatchObject({
      mayCorrectAfterDischarge: true,
    });
    expect(
      charges.procedureChanged.mock.calls.map(([call]) => call.change),
    ).toEqual(['EDITED', 'RETRACTED']);

    // Restaurar es de la atención viva, como «Deshacer» un diagnóstico.
    await expect(
      service.restoreProcedure(ENCOUNTER, 'p', requester),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
  });

  it('EN-247 con la atención viva, quien no firma viaja al adaptador como «no corrige tras el alta», por si el alta llega antes del bloqueo', async () => {
    await service.editProcedure(
      { encounterId: ENCOUNTER, procedureId: 'p', quantity: 1 },
      { ...requester, signSites: [] },
    );
    expect(coding.procedureEdits[0]).toMatchObject({
      mayCorrectAfterDischarge: false,
      afterDischargeRefusal: 'NOT_SIGNER',
    });
  });

  it('EN-244 EN-245 interrumpida o anulada, nadie corrige ni quita', async () => {
    encounters.stored = anEncounter({ status: 'ENTERED_IN_ERROR' });
    await expect(
      service.editProcedure(
        { encounterId: ENCOUNTER, procedureId: 'p', quantity: 1 },
        requester,
      ),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
    await expect(
      service.retractProcedure(
        { encounterId: ENCOUNTER, procedureId: 'p', reason: 'No se realizó' },
        requester,
      ),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
  });

  it('EN-245 quitar un procedimiento exige motivo; con él lo archiva y avisa a caja', async () => {
    await expect(
      service.retractProcedure(
        { encounterId: ENCOUNTER, procedureId: 'p', reason: '   ' },
        requester,
      ),
    ).rejects.toBeInstanceOf(ProcedureRetractionReasonRequiredError);
    expect(coding.procedureRetractions).toHaveLength(0);

    await service.retractProcedure(
      { encounterId: ENCOUNTER, procedureId: 'p', reason: ' No se realizó ' },
      requester,
    );

    expect(coding.procedureRetractions[0]).toMatchObject({
      procedureId: 'p',
      reason: 'No se realizó',
      retractedById: requester.userId,
    });
    expect(charges.procedureChanged).toHaveBeenCalledWith(
      expect.objectContaining({ procedureId: 'p', change: 'RETRACTED' }),
    );
  });

  it('EN-246 restaurar devuelve el procedimiento como fila nueva y avisa a caja con el id nuevo', async () => {
    await service.recordProcedure(
      { encounterId: ENCOUNTER, conceptId: CONCEPT, quantity: 1 },
      requester,
    );

    const restored = await service.restoreProcedure(
      ENCOUNTER,
      'procedure-1',
      requester,
    );

    expect(restored.id).toBe('procedure-restored');
    expect(coding.procedureRestorations[0]).toMatchObject({
      retractionId: 'procedure-1',
      restoredById: requester.userId,
    });
    expect(charges.procedureChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        procedureId: 'procedure-restored',
        change: 'RESTORED',
      }),
    );
  });
});
