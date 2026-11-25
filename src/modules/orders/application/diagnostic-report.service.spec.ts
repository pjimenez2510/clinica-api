import { PinoLogger } from 'nestjs-pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import { GLUCOSE, HAEMOGLOBIN, NITRITES } from '../domain/analyte.fixtures';
import { DiagnosticReportService } from './diagnostic-report.service';
import type { SubmittedResult } from './diagnostic-report.service';
import type { AnalyteDefinition } from '../domain/analyte';
import type {
  DiagnosticReportRepository,
  CriticalNoticeView,
  DiagnosticReportView,
  SafetyPolicy,
  ExpectedAnalytes,
  FlaggedResultEntry,
  MatchResultCommand,
  MatchableResult,
  NewReport,
  ObservationView,
  OrderPatient,
  ReportQuery,
  ResultQuery,
} from '../domain/diagnostic-report.repository';
import type {
  ExamCatalogueRepository,
  OrderableExamView,
} from '../domain/exam-catalogue.repository';
import type {
  ServiceOrderRepository,
  ServiceOrderView,
} from '../domain/service-order.repository';
import { InProcessLiveEventBus } from '../../../shared/events/live-event-bus';
import type { LiveEvent } from '../../../shared/events/live-event';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * The result's use cases, against in-memory ports.
 *
 * WHAT A DOUBLE CAN PROVE: the order of the refusals, that the flag is refused
 * rather than dropped, that a value nobody asked for is STORED with no line
 * instead of discarded, that the status is derived and not typed, and that a
 * correction is a new report and never an edit.
 *
 * ⚠️ NOT HERE: the `UNIQUE` on `supersedes_id`, the trigger that keeps
 * `pending_items` in step, and the frozen row surviving the correction. Those
 * are PostgreSQL's, and they live in
 * `test/integration/orders-results.spec.ts`.
 */

const SITE = 'site-1';
const ORDER = 'order-1';
const ITEM_BH = 'item-bh';
const ORPHAN = '918273645';

const requester: ScopedRequester = {
  userId: 'user-1',
  sites: [SITE],
  ip: '10.0.0.9',
  userAgent: 'vitest',
};

const patient: OrderPatient = {
  patientId: 'chart-1',
  siteId: SITE,
  sex: 'FEMALE',
  ageDays: 12_000,
};

const examBh: OrderableExamView = {
  id: 'exam-bh',
  code: 'LAB-BH',
  name: 'Biometría hemática completa',
  category: 'LABORATORY',
  form010Section: 'HEMATOLOGÍA',
  specimenType: 'Sangre total con EDTA',
  patientPreparation: null,
  turnaroundHours: 4,
  requiresFasting: false,
  fastingHours: null,
  mspCode: null,
  performedExternally: true,
  externalLabName: null,
  analytes: [
    { analyte: HAEMOGLOBIN, position: 1, isReflex: false },
    { analyte: NITRITES, position: 2, isReflex: true },
  ],
};

const anOrder = (): ServiceOrderView => ({
  id: ORDER,
  revision: 1,
  encounterId: 'encounter-1',
  siteId: SITE,
  patientId: 'chart-1',
  orderedById: 'practitioner-1',
  orderedByUserId: 'user-1',
  number: 1,
  status: 'ISSUED',
  discardedAt: null,
  patientSex: 'FEMALE',
  category: 'LABORATORY',
  priority: 'ROUTINE',
  clinicalNoteText: null,
  pendingItems: 1,
  requestedAt: new Date('2026-09-15T13:00:00Z'),
  items: [
    {
      id: ITEM_BH,
      testCode: 'LAB-BH',
      testDisplay: 'Biometría hemática completa',
      conceptId: 'concept-1',
      status: 'REQUESTED',
      completedAt: null,
      createdAt: new Date('2026-09-15T13:00:00Z'),
      hasResults: false,
    },
  ],
});

class FakeOrders implements Partial<ServiceOrderRepository> {
  /** AU-072: the order is found only within these sites, as the adapter does. */
  sitesOfOrder: string[] | 'all' = 'all';
  readonly lookups: { orderId: string; sites: unknown }[] = [];

  byId(query: {
    orderId: string;
    sites: unknown;
  }): Promise<ServiceOrderView | undefined> {
    this.lookups.push(query);
    const allowed = this.sitesOfOrder;
    const inScope =
      allowed === 'all' ||
      (Array.isArray(query.sites) &&
        query.sites.some((site) => allowed.includes(String(site))));
    return Promise.resolve(
      query.orderId === ORDER && inScope ? anOrder() : undefined,
    );
  }
}

class FakeCatalogue implements Partial<ExamCatalogueRepository> {
  known: AnalyteDefinition[] = [HAEMOGLOBIN, GLUCOSE, NITRITES];

  byCodes(codes: readonly string[]): Promise<OrderableExamView[]> {
    return Promise.resolve(codes.includes('LAB-BH') ? [examBh] : []);
  }
  analytesByIds(ids: readonly string[]): Promise<AnalyteDefinition[]> {
    return Promise.resolve(this.known.filter((a) => ids.includes(a.id)));
  }
}

class FakeReports implements Partial<DiagnosticReportRepository> {
  written: { report: NewReport; expected: readonly ExpectedAnalytes[] }[] = [];
  existing = new Map<string, DiagnosticReportView>();

  register(
    report: NewReport,
    expected: readonly ExpectedAnalytes[],
  ): Promise<DiagnosticReportView> {
    this.written.push({ report, expected });
    return Promise.resolve(
      aReport({
        id: `report-${this.written.length}`,
        status: report.status,
        supersedesId: report.supersedesId ?? null,
      }),
    );
  }
  byId(query: ReportQuery): Promise<DiagnosticReportView | undefined> {
    return Promise.resolve(this.existing.get(query.reportId));
  }
  ofOrder(): Promise<DiagnosticReportView[]> {
    return Promise.resolve([...this.existing.values()]);
  }
  patientOfOrder(orderId: string): Promise<OrderPatient | undefined> {
    return Promise.resolve(orderId === ORDER ? patient : undefined);
  }
  unmatched(): Promise<FlaggedResultEntry[]> {
    return Promise.resolve([]);
  }
  critical(): Promise<FlaggedResultEntry[]> {
    return Promise.resolve([]);
  }
  criticalChains(): Promise<ReadonlyMap<string, never>> {
    return Promise.resolve(new Map<string, never>());
  }
  sitesInHours(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set<string>());
  }
  // ORD-167: against the database, in `orders-critical-notice.spec.ts`.
  heldRoles(): Promise<never[]> {
    return Promise.resolve([]);
  }
  staffedOnCall(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set<string>());
  }
  // ORD-143, ORD-147: against the database, in `orders-notified-correction.spec.ts`.
  notifiedCorrectionOrders(): Promise<never[]> {
    return Promise.resolve([]);
  }
  ofOrders(): Promise<DiagnosticReportView[]> {
    return Promise.resolve([]);
  }
  accountName(): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }
  // ORD-175: against the database, in `orders-notice-caller.spec.ts`.
  siteAccounts(): Promise<never[]> {
    return Promise.resolve([]);
  }

  /** ORD-043. The orphan result the queue is showing, or nothing. */
  orphan: MatchableResult | undefined = {
    resultId: ORPHAN,
    reportId: 'report-0',
    orderId: ORDER,
    orderItemId: null,
    abnormalFlag: null,
    observedAt: new Date(0),
    siteId: SITE,
    superseded: false,
    supersededAt: null,
    orderedByUserId: 'user-ordering',
    orderedByName: 'Juan Pérez',
  };
  matched: { command: MatchResultCommand; expected: ExpectedAnalytes }[] = [];

  resultById(query: ResultQuery): Promise<MatchableResult | undefined> {
    return Promise.resolve(
      query.resultId === this.orphan?.resultId ? this.orphan : undefined,
    );
  }
  match(
    command: MatchResultCommand,
    expected: ExpectedAnalytes,
  ): Promise<DiagnosticReportView> {
    this.matched.push({ command, expected });
    return Promise.resolve(aReport({ id: 'report-0' }));
  }
  recordNotice(): Promise<CriticalNoticeView> {
    return Promise.reject(new Error('not exercised here'));
  }
  // ORD-120: against the database, in `orders-critical-notice.spec.ts`.
  noticeOf(): Promise<CriticalNoticeView | undefined> {
    return Promise.reject(new Error('not exercised here'));
  }
  editNotice(): Promise<CriticalNoticeView> {
    return Promise.reject(new Error('not exercised here'));
  }
  noticeVersions(): Promise<never[]> {
    return Promise.reject(new Error('not exercised here'));
  }
  safetyPolicies(): Promise<ReadonlyMap<string, SafetyPolicy>> {
    return Promise.resolve(new Map<string, SafetyPolicy>());
  }
}

const aReport = (
  overrides: Partial<DiagnosticReportView> & { id?: string } = {},
): DiagnosticReportView => ({
  id: overrides.id ?? 'report-0',
  serviceOrderId: ORDER,
  status: overrides.status ?? 'FINAL',
  performedById: null,
  conclusion: null,
  issuedAt: new Date('2026-09-16T13:00:00Z'),
  supersedesId: overrides.supersedesId ?? null,
  supersededById: overrides.supersededById ?? null,
  supersededAt: overrides.supersededAt ?? null,
  supersededRecordedAt: overrides.supersededRecordedAt ?? null,
  results: overrides.results ?? [],
});

/** ORD-170. A standing value of one determination, as a report reads it. */
const aValueOf = (analyteDisplay: string): ObservationView => ({
  id: `result-${analyteDisplay}`,
  orderItemId: ITEM_BH,
  analyteConceptId: null,
  analyteDisplay,
  valueNumeric: 13,
  valueText: null,
  valueCode: null,
  unit: 'g/dL',
  referenceLow: null,
  referenceHigh: null,
  referenceText: null,
  criticalLow: null,
  criticalHigh: null,
  abnormalFlag: 'NORMAL',
  observedAt: aReport().issuedAt ?? new Date(0),
  notices: [],
  correction: null,
});

describe('el registro y la corrección de un resultado', () => {
  let reports: FakeReports;
  let orders: FakeOrders;
  let catalogue: FakeCatalogue;
  let audit: AccessAuditRecorder & { entries: AccessAuditEntry[] };
  let service: DiagnosticReportService;
  let announced: LiveEvent[];

  beforeEach(() => {
    reports = new FakeReports();
    announced = [];
    const liveEvents = new InProcessLiveEventBus();
    liveEvents.subscribe((event) => announced.push(event));
    orders = new FakeOrders();
    catalogue = new FakeCatalogue();
    const entries: AccessAuditEntry[] = [];
    audit = {
      entries,
      record: (entry) => {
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

    service = new DiagnosticReportService(
      reports,
      orders as unknown as ServiceOrderRepository,
      catalogue as unknown as ExamCatalogueRepository,
      audit,
      logger,
      liveEvents,
    );
  });

  const aRequest = (results: SubmittedResult[]) => ({
    orderId: ORDER,
    performedById: null,
    issuedAt: new Date('2026-09-16T13:00:00Z'),
    results,
  });

  it('ORD-190 guarda en el informe la cuenta de la sesión que lo registró, también al corregirlo', async () => {
    // D-348 §2. Quien transcribió es lo que el PDF de los resultados imprime,
    // y no es un campo de la petición: un cliente no elige a quién se atribuye.
    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 }]),
      requester,
    );
    reports.existing.set('report-0', aReport());
    await service.correct(
      { reportId: 'report-0', performedById: null, issuedAt: new Date(), results: [{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9.1 }] }, // prettier-ignore
      { ...requester, userId: 'user-2' },
    );

    expect(reports.written.map((entry) => entry.report.recordedById)).toEqual([
      'user-1',
      'user-2',
    ]);
  });

  it('EN-319 ORD-091 registrar y corregir pasan al repositorio el sello CREATE del informe, y no al registrador', async () => {
    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 }]),
      requester,
    );
    reports.existing.set('report-0', aReport());
    await service.correct(
      { reportId: 'report-0', performedById: null, issuedAt: new Date(), results: [{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9.1 }] }, // prettier-ignore
      { ...requester, userId: 'user-2' },
    );

    // Una corrección es un informe NUEVO: también CREATE, a nombre de la sesión.
    expect(reports.written.map((entry) => entry.report.audit)).toEqual([
      expect.objectContaining({ userId: 'user-1', resourceType: 'diagnostic_report', action: 'CREATE' }), // prettier-ignore
      expect.objectContaining({ userId: 'user-2', resourceType: 'diagnostic_report', action: 'CREATE' }), // prettier-ignore
    ]);
    // La fila va en la transacción del informe: si la base la rechaza, el
    // informe no queda (EN-319). El registrador no la recibe.
    expect(audit.entries).toEqual([]);
  });

  it('ORD-035 rechaza la bandera enviada por el laboratorio en vez de ignorarla', async () => {
    // Descartarla en silencio dejaría a quien la tecleó creyendo que su marca
    // es la del expediente, y aquí esa marca decide si alguien llama esta noche.
    await expect(
      service.register(
        aRequest([
          { analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9, abnormalFlag: 'LOW' }, // prettier-ignore
        ]),
        requester,
      ),
    ).rejects.toMatchObject({ code: 'RESULT_FLAG_IS_DERIVED' });

    expect(reports.written).toEqual([]);
  });

  it('ORD-035 la rechaza ANTES de mirar si la orden existe', async () => {
    // Contestar `ORDER_NOT_FOUND` porque el id estaba viejo mandaría a quien
    // llama a perseguir el problema equivocado.
    await expect(
      service.register(
        { ...aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9, abnormalFlag: 'LOW' }]), orderId: 'no-existe' }, // prettier-ignore
        requester,
      ),
    ).rejects.toMatchObject({ code: 'RESULT_FLAG_IS_DERIVED' });
  });

  it('ORD-035 y ORD-036 calculan la bandera con el sexo del paciente de la atención', async () => {
    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 12.5 }]),
      requester,
    );

    // 12,5 g/dL en una paciente: dentro de 12,0–15,5. En un paciente sería LOW.
    expect(reports.written[0]?.report.results[0]).toMatchObject({
      analyteDisplay: 'Hemoglobina',
      unit: 'g/dL',
      referenceLow: 12,
      referenceHigh: 15.5,
      abnormalFlag: 'NORMAL',
      orderItemId: ITEM_BH,
    });
  });

  it('ORD-040 guarda sin línea el valor que nadie pidió, y no lo descarta', async () => {
    // Un valor que llegó de más suele ser un panel que el laboratorio amplió y
    // a veces es el informe de otro paciente. Adivinar entre esas dos archiva
    // el resultado de un extraño en una ficha.
    await service.register(
      aRequest([
        { analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 },
        { analyteDefinitionId: GLUCOSE.id, valueNumeric: 92 },
      ]),
      requester,
    );

    const written = reports.written[0]?.report.results ?? [];
    expect(written).toHaveLength(2);
    expect(written[1]).toMatchObject({
      analyteDisplay: 'Glucosa en ayunas',
      orderItemId: null,
    });
  });

  it('ORD-170 rechaza un informe nuevo que repite una determinación con valor vigente', async () => {
    // D-168 §1. El 95 transcrito como informe nuevo junto al 25 dejaba dos
    // valores vigentes sin cadena de corrección.
    reports.existing.set('report-0', aReport({ results: [aValueOf('Hemoglobina')] })); // prettier-ignore

    await expect(
      service.register(
        aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9 }]),
        requester,
      ),
    ).rejects.toMatchObject({ code: 'RESULT_ALREADY_REPORTED' });
    expect(reports.written).toEqual([]);
  });

  it('ORD-170 admite en un segundo informe lo que aún no tiene valor vigente', async () => {
    // Control positivo: el segundo envío del laboratorio (ORD-152), y un
    // valor del informe ya sustituido o anulado, que no está vigente.
    reports.existing.set('report-0', aReport({ results: [aValueOf('Glucosa en ayunas')] })); // prettier-ignore
    reports.existing.set('report-old', aReport({ id: 'report-old', supersededById: 'report-0', results: [aValueOf('Hemoglobina')] })); // prettier-ignore
    reports.existing.set('report-void', aReport({ id: 'report-void', status: 'CANCELLED', results: [aValueOf('Hemoglobina')] })); // prettier-ignore

    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9 }]),
      requester,
    );
    expect(reports.written).toHaveLength(1);
  });

  it('ORD-030 y ORD-039 derivan el estado del informe sin que nadie lo teclee', async () => {
    // La biometría de la siembra promete hemoglobina y un analito REFLEJO. Con
    // la hemoglobina basta: contar el reflejo dejaría la línea pendiente para
    // siempre.
    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 }]),
      requester,
    );

    expect(reports.written[0]?.report.status).toBe('FINAL');
    expect(reports.written[0]?.expected).toEqual([
      {
        orderItemId: ITEM_BH,
        analytes: [
          { analyteDisplay: 'Hemoglobina', isReflex: false },
          { analyteDisplay: 'Nitritos', isReflex: true },
        ],
      },
    ]);
  });

  it('ORD-164 al registrar un informe avisa a las pantallas de su sede que la cola de críticos cambió, sin el dato', async () => {
    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 }]),
      requester,
    );

    expect(announced).toEqual([{ kind: 'critical-results', siteId: SITE }]);
  });

  it('ORD-164 no avisa de una escritura que no ocurrió', async () => {
    await expect(
      service.register(
        aRequest([
          { analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9, abnormalFlag: 'LOW' }, // prettier-ignore
        ]),
        requester,
      ),
    ).rejects.toThrow();
    // Control positivo: el mismo camino, válido, sí avisa.
    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9 }]),
      requester,
    );

    expect(announced).toHaveLength(1);
  });

  it('ORD-030 deja el informe parcial mientras falta una determinación', async () => {
    // Un examen que promete dos determinaciones no reflejas y sólo recibe una.
    catalogue.byCodes = () =>
      Promise.resolve([
        {
          ...examBh,
          analytes: [
            { analyte: HAEMOGLOBIN, position: 1, isReflex: false },
            { analyte: GLUCOSE, position: 2, isReflex: false },
          ],
        },
      ]);

    await service.register(
      aRequest([{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 }]),
      requester,
    );

    expect(reports.written[0]?.report.status).toBe('PARTIAL');
  });

  it('ORD-042 rechaza el informe ENTERO cuando una determinación no está catalogada', async () => {
    await expect(
      service.register(
        aRequest([
          { analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 },
          { analyteDefinitionId: 'analito-inventado', valueNumeric: 1 },
        ]),
        requester,
      ),
    ).rejects.toMatchObject({ code: 'RESULT_ANALYTE_UNKNOWN' });

    expect(reports.written).toEqual([]);
  });

  it('ORD-050 corrige emitiendo un informe NUEVO que sustituye al anterior', async () => {
    reports.existing.set('report-0', aReport());

    await service.correct(
      {
        reportId: 'report-0',
        performedById: null,
        issuedAt: new Date('2026-09-18T13:00:00Z'),
        results: [{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9.1 }],
      },
      requester,
    );

    // Ninguna escritura sobre el informe anterior: sólo una nueva que lo nombra.
    expect(reports.written[0]?.report).toMatchObject({
      status: 'CORRECTED',
      supersedesId: 'report-0',
      serviceOrderId: ORDER,
    });
    expect(reports.written[0]?.report.results[0]?.abnormalFlag).toBe('LOW');
  });

  it('ORD-164 al corregir un informe avisa a la sede de su orden', async () => {
    reports.existing.set('report-0', aReport());

    await service.correct(
      {
        reportId: 'report-0',
        performedById: null,
        issuedAt: new Date(Date.now() - 60_000),
        results: [{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9.1 }],
      },
      requester,
    );

    expect(announced).toEqual([{ kind: 'critical-results', siteId: SITE }]);
  });

  it('ORD-114 ORD-122 la corrección compara con los límites críticos congelados en el original, no con los de hoy', async () => {
    catalogue.byCodes = () =>
      Promise.resolve([
        { ...examBh, analytes: [{ analyte: HAEMOGLOBIN, position: 1, isReflex: false }, { analyte: GLUCOSE, position: 2, isReflex: false }] }, // prettier-ignore
      ]);
    // El original se marcó con un crítico alto de 350; hoy el catálogo dice 400.
    const glucose = { id: '1', orderItemId: ITEM_BH, analyteConceptId: null, analyteDisplay: GLUCOSE.name, valueNumeric: 380, valueText: null, valueCode: null, unit: 'mg/dL', referenceLow: 70, referenceHigh: 100, referenceText: null, criticalLow: 40, criticalHigh: 350, abnormalFlag: 'CRITICAL_HIGH' as const, observedAt: new Date(), notices: [], correction: null }; // prettier-ignore
    reports.existing.set('report-0', { ...aReport(), results: [glucose] });

    await service.correct(
      {
        reportId: 'report-0',
        performedById: null,
        issuedAt: new Date(),
        results: [
          { analyteDefinitionId: GLUCOSE.id, valueNumeric: 380 },
          { analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 },
        ],
      },
      requester,
    );

    const [corrected] = reports.written[0]?.report.results ?? [];
    expect(corrected).toMatchObject({ abnormalFlag: 'CRITICAL_HIGH', criticalLow: 40, criticalHigh: 350 }); // prettier-ignore
  });

  it('ORD-114 ORD-122 lo que la corrección trae por primera vez se clasifica con el catálogo de hoy', async () => {
    catalogue.byCodes = () =>
      Promise.resolve([
        { ...examBh, analytes: [{ analyte: HAEMOGLOBIN, position: 1, isReflex: false }, { analyte: GLUCOSE, position: 2, isReflex: false }] }, // prettier-ignore
      ]);
    // El original sólo traía la hemoglobina, sin crítico.
    const haemoglobin = { id: '1', orderItemId: ITEM_BH, analyteConceptId: null, analyteDisplay: HAEMOGLOBIN.name, valueNumeric: 13, valueText: null, valueCode: null, unit: 'g/dL', referenceLow: 12, referenceHigh: 15.5, referenceText: null, criticalLow: null, criticalHigh: null, abnormalFlag: 'NORMAL' as const, observedAt: new Date(), notices: [], correction: null }; // prettier-ignore
    reports.existing.set('report-0', { ...aReport(), results: [haemoglobin] });

    await service.correct(
      {
        reportId: 'report-0',
        performedById: null,
        issuedAt: new Date(),
        results: [
          { analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 },
          { analyteDefinitionId: GLUCOSE.id, valueNumeric: 420 },
        ],
      },
      requester,
    );

    const [, glucose] = reports.written[0]?.report.results ?? [];
    // Los críticos de hoy de la glucosa (40–400): no hay nada congelado que heredar.
    expect(glucose).toMatchObject({ abnormalFlag: 'CRITICAL_HIGH', criticalLow: 40, criticalHigh: 400 }); // prettier-ignore
  });

  it('ORD-052 rechaza una segunda corrección del mismo informe', async () => {
    // Una cadena que se bifurca no tiene «versión vigente», y dos médicos
    // verían dos resultados finales del mismo tubo.
    reports.existing.set(
      'report-0',
      aReport({ supersededById: 'report-1', supersededAt: new Date() }),
    );

    await expect(
      service.correct(
        { reportId: 'report-0', performedById: null, issuedAt: new Date(), results: [{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9.1 }] }, // prettier-ignore
        requester,
      ),
    ).rejects.toMatchObject({ code: 'REPORT_ALREADY_CORRECTED' });
  });

  it('ORD-053 rechaza corregir un informe anulado: ya no afirma nada', async () => {
    reports.existing.set('report-0', aReport({ status: 'CANCELLED' }));

    await expect(
      service.correct(
        { reportId: 'report-0', performedById: null, issuedAt: new Date(), results: [{ analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 9.1 }] }, // prettier-ignore
        requester,
      ),
    ).rejects.toMatchObject({ code: 'REPORT_NOT_CORRECTABLE' });
  });

  it('ORD-119 editar un informe parcial añade lo que faltaba, lo sustituye y lo deja FINAL', async () => {
    catalogue.byCodes = () =>
      Promise.resolve([
        {
          ...examBh,
          analytes: [
            { analyte: HAEMOGLOBIN, position: 1, isReflex: false },
            { analyte: GLUCOSE, position: 2, isReflex: false },
          ],
        },
      ]);
    reports.existing.set('report-0', aReport({ status: 'PARTIAL' }));

    await service.correct(
      {
        reportId: 'report-0',
        performedById: null,
        issuedAt: new Date(),
        results: [
          { analyteDefinitionId: HAEMOGLOBIN.id, valueNumeric: 13 },
          { analyteDefinitionId: GLUCOSE.id, valueNumeric: 92 },
        ],
      },
      requester,
    );

    expect(reports.written[0]?.report).toMatchObject({
      status: 'FINAL',
      supersedesId: 'report-0',
    });
    expect(reports.written[0]?.report.results).toHaveLength(2);
  });

  it('ORD-051 responde que el informe no existe cuando está fuera del alcance', async () => {
    await expect(
      service.correct(
        { reportId: 'ajeno', performedById: null, issuedAt: new Date(), results: [] }, // prettier-ignore
        requester,
      ),
    ).rejects.toMatchObject({ code: 'REPORT_NOT_FOUND' });
  });

  it('ORD-091 deja fila de bitácora al leer los informes de una orden', async () => {
    await service.ofOrder(ORDER, requester);

    expect(audit.entries).toEqual([
      expect.objectContaining({
        resourceType: 'diagnostic_report',
        resourceId: ORDER,
        action: 'READ',
        userId: 'user-1',
      }),
    ]);
  });

  it('AU-072 los informes de una orden de otra sede: no encontrada y sin fila de bitácora', async () => {
    orders.sitesOfOrder = ['otra-sede'];

    await expect(service.ofOrder(ORDER, requester)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    expect(audit.entries).toEqual([]);
    expect(orders.lookups.at(-1)).toEqual({
      orderId: ORDER,
      sites: requester.sites,
    });
  });

  it('ORD-043 empareja un resultado huérfano con una línea de SU orden', async () => {
    // La salida que la cola no tenía. Nada adivina aquí: lo decide una persona,
    // y ORD-041 sigue prohibiendo el emparejamiento automático.
    await service.match({ resultId: ORPHAN, orderItemId: ITEM_BH }, requester);

    expect(reports.matched).toHaveLength(1);
    expect(reports.matched[0]?.command).toMatchObject({
      resultId: ORPHAN,
      // La orden viaja aunque el resultado ya la sepa: es lo que permite al
      // adaptador condicionar la escritura dentro de su transacción.
      orderId: ORDER,
      orderItemId: ITEM_BH,
    });
    // ORD-039. Lo que la línea promete se resuelve del catálogo AQUÍ, con la
    // misma regla que el registro: una línea cerrada por un emparejamiento y
    // otra cerrada por un informe no pueden discrepar sobre qué es «completa».
    expect(reports.matched[0]?.expected).toEqual({
      orderItemId: ITEM_BH,
      analytes: [
        { analyteDisplay: HAEMOGLOBIN.name, isReflex: false },
        { analyteDisplay: NITRITES.name, isReflex: true },
      ],
    });
  });

  it('ORD-164 al emparejar un resultado avisa a la sede de su orden', async () => {
    await service.match({ resultId: ORPHAN, orderItemId: ITEM_BH }, requester);

    expect(announced).toEqual([{ kind: 'critical-results', siteId: SITE }]);
  });

  it('ORD-043 rechaza emparejar un resultado que ya responde a una línea', async () => {
    // Dos personas trabajando la misma cola es lo normal. A la que pierde hay
    // que decírselo, no dejarla volver a apuntar una fila ya resuelta.
    reports.orphan = {
      resultId: ORPHAN,
      reportId: 'report-0',
      orderId: ORDER,
      orderItemId: ITEM_BH,
      abnormalFlag: null,
      observedAt: new Date(0),
      siteId: SITE,
      superseded: false,
      supersededAt: null,
      orderedByUserId: 'user-ordering',
      orderedByName: 'Juan Pérez',
    };

    await expect(
      service.match({ resultId: ORPHAN, orderItemId: ITEM_BH }, requester),
    ).rejects.toMatchObject({ code: 'RESULT_ALREADY_MATCHED' });
    expect(reports.matched).toEqual([]);
  });

  it('ORD-043 rechaza emparejar con una línea que no es de esa orden', async () => {
    // Emparejar contra la línea de OTRA orden cerraría una línea con la sangre
    // de otra persona, y no hay `CHECK` que lo impida: esta negativa es toda la
    // garantía.
    await expect(
      service.match({ resultId: ORPHAN, orderItemId: 'item-de-otra' }, requester), // prettier-ignore
    ).rejects.toMatchObject({ code: 'ORDER_ITEM_NOT_MATCHABLE' });
    expect(reports.matched).toEqual([]);
  });

  it('ORD-043 responde lo mismo por un resultado inexistente que por uno de otra sede', async () => {
    reports.orphan = undefined;

    await expect(
      service.match({ resultId: ORPHAN, orderItemId: ITEM_BH }, requester),
    ).rejects.toMatchObject({ code: 'RESULT_NOT_FOUND' });
  });

  it('ORD-091 EN-319 deja fila de bitácora al emparejar, y es un UPDATE en la transacción del emparejamiento', async () => {
    // No se escribió ningún informe: una fila que ya existía responde ahora a
    // una línea. El recurso es el INFORME, que es lo que se puede abrir.
    await service.match({ resultId: ORPHAN, orderItemId: ITEM_BH }, requester);

    // EN-319. El sello viaja con el emparejamiento y la fila se escribe en su
    // transacción; el adaptador le pone el id del informe.
    expect(reports.matched[0]?.command.audit).toMatchObject({
      resourceType: 'diagnostic_report',
      action: 'UPDATE',
      userId: 'user-1',
    });
    expect(audit.entries).toEqual([]);
  });

  it('ORD-092 no deja fila de bitácora por cada entrada de las dos colas', async () => {
    // Una lista que se refresca en una pantalla abierta produciría miles de
    // filas al día y enterraría las que importan. Misma decisión que EN-123.
    await service.unmatched(requester, 50, new Date());
    await service.critical(requester, new Date());

    expect(audit.entries).toEqual([]);
  });
});
