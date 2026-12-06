import type { PinoLogger } from 'nestjs-pino';
import { beforeEach, describe, expect, it } from 'vitest';

import type {
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import type { PatientChartLookup } from '../../../shared/contracts/patient-chart.port';
import {
  PatientChartNotOpenError,
  PatientHistoryOutOfScopeError,
  PatientHistoryNotFoundError,
} from '../domain/clinical-record.errors';
import type {
  EditHistory,
  HistoryVersionView,
  HistoryView,
  NewHistory,
  PatientHistoryRepository,
  ReactivateHistory,
  RecordedHistory,
  RefuteHistory,
} from '../domain/patient-history.repository';

import { PatientHistoryService } from './patient-history.service';
import type { ScopedRequester } from '../../../shared/kernel/requester';

const PATIENT = 'patient-1';
const USER = 'user-nurse';

const requester: ScopedRequester = {
  userId: USER,
  sites: 'all',
  ip: '10.0.0.9',
  userAgent: 'vitest',
};

const anEntry = (overrides: Partial<HistoryView> = {}): HistoryView => ({
  id: 'history-1',
  patientId: PATIENT,
  kind: 'FAMILY',
  description: 'Diabetes tipo 2',
  relative: 'Madre',
  recordedAt: new Date(0),
  recordedBy: { id: USER, name: 'Carmen Salazar' },
  refutedAt: null,
  refutedNotes: null,
  refutedBy: null,
  changedAt: null,
  ...overrides,
});

class FakeHistory implements PatientHistoryRepository {
  written: NewHistory[] = [];
  refutations: RefuteHistory[] = [];
  refuteAnswer: HistoryView | null = anEntry({ refutedAt: new Date(0) });

  /** EN-288. `false`: the chart already had it, live and the same. */
  created = true;

  record(entry: NewHistory): Promise<RecordedHistory> {
    this.written.push(entry);
    return Promise.resolve({ entry: anEntry({ kind: entry.kind }), created: this.created }); // prettier-ignore
  }

  refute(refutation: RefuteHistory): Promise<HistoryView | null> {
    this.refutations.push(refutation);
    return Promise.resolve(this.refuteAnswer);
  }

  listFor(): Promise<HistoryView[]> {
    return Promise.resolve([anEntry()]);
  }

  activeFor(): Promise<HistoryView[]> {
    return Promise.resolve([anEntry()]);
  }

  edits: EditHistory[] = [];
  editAnswer: HistoryView | null = anEntry({ description: 'Diabetes' });

  edit(edit: EditHistory): Promise<HistoryView | null> {
    this.edits.push(edit);
    return Promise.resolve(this.editAnswer);
  }

  reactivations: ReactivateHistory[] = [];
  reactivateAnswer: HistoryView | null = anEntry();

  reactivate(reactivation: ReactivateHistory): Promise<HistoryView | null> {
    this.reactivations.push(reactivation);
    return Promise.resolve(this.reactivateAnswer);
  }

  versions: HistoryVersionView[] | null = [];

  versionsOf(): Promise<HistoryVersionView[] | null> {
    return Promise.resolve(this.versions);
  }

  /** EN-318. The sites asked about, and whether the person is cared for there. */
  careAsked: (readonly string[])[] = [];
  care = true;

  hasCareWithin(
    _patientId: string,
    siteIds: readonly string[],
  ): Promise<boolean> {
    this.careAsked.push(siteIds);
    return Promise.resolve(this.care);
  }
}

describe('los antecedentes del paciente', () => {
  let history: FakeHistory;
  let chart: { id: string; mergedIntoId: string | null } | null;
  let entries: AccessAuditEntry[];
  let service: PatientHistoryService;

  beforeEach(() => {
    history = new FakeHistory();
    chart = { id: PATIENT, mergedIntoId: null };
    entries = [];
    const audit: AccessAuditRecorder = {
      record: (entry) => {
        entries.push(entry);
        return Promise.resolve();
      },
    };
    const encounters = {
      findPatientChart: () => Promise.resolve(chart),
    } as unknown as PatientChartLookup;
    const logger = {
      setContext: () => undefined,
      info: () => undefined,
    } as unknown as PinoLogger;

    service = new PatientHistoryService(history, encounters, audit, logger);
  });

  it('EN-085 registra el antecedente con el autor de la sesion, nunca del cuerpo', async () => {
    await service.record(
      {
        patientId: PATIENT,
        kind: 'FAMILY',
        description: 'Diabetes tipo 2',
        relative: 'Madre',
      },
      requester,
    );

    // EN-319. The row travels WITH the write, for its transaction; nothing
    // goes through the fail-open recorder.
    expect(history.written).toEqual([
      expect.objectContaining({
        recordedById: USER,
        relative: 'Madre',
        audit: expect.objectContaining({
          userId: USER,
          resourceType: 'patient_history',
          action: 'CREATE',
        }) as unknown,
      }),
    ]);
    expect(entries).toEqual([]);
  });

  it('EN-288 lo que ya constaba se devuelve y la bitacora anota su lectura, no un alta que no hubo', async () => {
    history.created = false;

    const entry = await service.record(
      { patientId: PATIENT, kind: 'PERSONAL', description: 'Hipertensión arterial' }, // prettier-ignore
      requester,
    );

    expect(entry.kind).toBe('PERSONAL');
    expect(entries).toEqual([
      expect.objectContaining({ resourceType: 'patient_history', resourceId: entry.id, action: 'READ' }), // prettier-ignore
    ]);
  });

  it('EN-085 no registra sobre una ficha absorbida: lo nuevo va a la superviviente', async () => {
    chart = { id: PATIENT, mergedIntoId: 'patient-2' };

    await expect(
      service.record(
        { patientId: PATIENT, kind: 'PERSONAL', description: 'Asma' },
        requester,
      ),
    ).rejects.toBeInstanceOf(PatientChartNotOpenError);
    expect(history.written).toEqual([]);
  });

  it('EN-224 descarta el antecedente sin motivo, y un motivo en blanco viaja como ninguno', async () => {
    await service.refute({ patientId: PATIENT, historyId: 'history-1' }, requester); // prettier-ignore
    await service.refute(
      { patientId: PATIENT, historyId: 'history-1', notes: '  ' },
      requester,
    );
    await service.refute(
      { patientId: PATIENT, historyId: 'history-1', notes: 'Se descartó' },
      requester,
    );

    expect(history.refutations.map((r) => r.notes)).toEqual([
      null,
      null,
      'Se descartó',
    ]);
  });

  it('EN-085 responde el mismo 404 para el antecedente que no esta en la ficha', async () => {
    history.refuteAnswer = null;

    await expect(
      service.refute(
        { patientId: PATIENT, historyId: 'ajeno', notes: 'Error de registro' },
        requester,
      ),
    ).rejects.toBeInstanceOf(PatientHistoryNotFoundError);
  });

  it('EN-085 descarta con quien esta en la sesion como autor de la refutacion', async () => {
    await service.refute(
      {
        patientId: PATIENT,
        historyId: 'history-1',
        notes: 'Error de registro',
      },
      requester,
    );

    expect(history.refutations[0]).toMatchObject({ refutedById: USER });
  });

  it('EN-225 edita el antecedente con el autor de la sesion y lo deja en la bitacora', async () => {
    await service.edit(
      {
        patientId: PATIENT,
        historyId: 'history-1',
        changes: { description: 'Diabetes' },
      },
      requester,
    );

    expect(history.edits[0]).toMatchObject({
      historyId: 'history-1',
      changes: { description: 'Diabetes' },
      editedById: USER,
      audit: {
        userId: USER,
        resourceType: 'patient_history',
        action: 'UPDATE',
      },
    });
    expect(entries).toEqual([]);
  });

  it('EN-224 EN-225 reactivar, editar y leer versiones de uno que no esta en la ficha responde el mismo 404', async () => {
    history.editAnswer = null;
    history.reactivateAnswer = null;
    history.versions = null;

    await expect(
      service.edit(
        {
          patientId: PATIENT,
          historyId: 'ajeno',
          changes: { kind: 'PERSONAL' },
        },
        requester,
      ),
    ).rejects.toBeInstanceOf(PatientHistoryNotFoundError);
    await expect(
      service.reactivate(PATIENT, 'ajeno', requester),
    ).rejects.toBeInstanceOf(PatientHistoryNotFoundError);
    await expect(
      service.versionsOf(PATIENT, 'ajeno', requester),
    ).rejects.toBeInstanceOf(PatientHistoryNotFoundError);
    expect(entries).toEqual([]);
  });

  it('EN-224 reactiva con quien esta en la sesion, y las versiones dejan lectura en la bitacora', async () => {
    await service.reactivate(PATIENT, 'history-1', requester);
    await service.versionsOf(PATIENT, 'history-1', requester);

    expect(history.reactivations[0]).toMatchObject({
      reactivatedById: USER,
      audit: { action: 'UPDATE' },
    });
    expect(entries.map((e) => e.action)).toEqual(['READ']);
  });

  it('EN-318 sin cita ni atencion en las sedes de quien pide, ninguna ruta lee ni escribe y cada intento deja su fila READ_DENIED', async () => {
    history.care = false;
    const northOnly: ScopedRequester = { ...requester, sites: ['norte'] };

    const calls = [
      service.listFor(PATIENT, northOnly),
      service.versionsOf(PATIENT, 'history-1', northOnly),
      service.record(
        { patientId: PATIENT, kind: 'PERSONAL', description: 'Asma' },
        northOnly,
      ),
      service.refute({ patientId: PATIENT, historyId: 'history-1' }, northOnly),
      service.edit(
        { patientId: PATIENT, historyId: 'history-1', changes: {} },
        northOnly,
      ),
      service.reactivate(PATIENT, 'history-1', northOnly),
    ];

    for (const call of calls) {
      await expect(call).rejects.toBeInstanceOf(PatientHistoryOutOfScopeError);
    }
    expect(history.careAsked).toEqual(Array(6).fill(['norte']));
    expect(history.written).toEqual([]);
    // D-369 §2. One row per refusal, naming the chart asked for and who.
    expect(entries).toEqual(
      Array(6).fill({
        userId: requester.userId,
        resourceType: 'patient_history',
        resourceId: PATIENT,
        action: 'READ_DENIED',
        ip: requester.ip,
        userAgent: requester.userAgent,
      }),
    );
  });

  it('EN-318 quien tiene el permiso en todas las sedes no se filtra', async () => {
    history.care = false;

    await service.listFor(PATIENT, requester);

    expect(history.careAsked).toEqual([]);
    expect(entries.map((e) => e.action)).toEqual(['READ']); // no READ_DENIED
  });

  it('EN-321 un paciente que no es ninguna ficha da 404 en descartar, corregir, reactivar y versiones, antes del alcance y sin fila', async () => {
    chart = null;
    history.care = false;
    const northOnly: ScopedRequester = { ...requester, sites: ['norte'] };

    const calls = [
      () => service.versionsOf(PATIENT, 'history-1', northOnly),
      () =>
        service.refute(
          { patientId: PATIENT, historyId: 'history-1' },
          northOnly,
        ),
      () =>
        service.edit(
          { patientId: PATIENT, historyId: 'history-1', changes: {} },
          northOnly,
        ),
      () => service.reactivate(PATIENT, 'history-1', northOnly),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toBeInstanceOf(PatientHistoryNotFoundError);
    }
    expect(history.careAsked).toEqual([]);
    expect(entries).toEqual([]);
  });

  it('EN-321 la ficha absorbida por una fusion sigue pasando por el alcance', async () => {
    chart = { id: PATIENT, mergedIntoId: 'survivor-1' };
    history.care = false;
    const northOnly: ScopedRequester = { ...requester, sites: ['norte'] };

    await expect(
      service.reactivate(PATIENT, 'history-1', northOnly),
    ).rejects.toBeInstanceOf(PatientHistoryOutOfScopeError);
    expect(entries.map((e) => e.action)).toEqual(['READ_DENIED']);
  });
});
