import { PinoLogger } from 'nestjs-pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  AnnulledDocument,
  AnnulledDocumentArchiver,
} from '../../../shared/documents/annulled-document.port';
import { GLUCOSE, HAEMOGLOBIN } from '../domain/analyte.fixtures';
import { ServiceOrderService } from './service-order.service';
import type { AnalyteDefinition } from '../domain/analyte';
import type {
  ExamCatalogueRepository,
  OrderableExamView,
} from '../domain/exam-catalogue.repository';
import type {
  CancelOrderItem,
  CorrectedOrder,
  DraftDiscard,
  DraftRewrite,
  NewServiceOrder,
  AuditedOrderQuery,
  OrderQuery,
  PendingOrderEntry,
  PendingOrdersQuery,
  ServiceOrderRepository,
  OrderCorrection,
  ServiceOrderView,
} from '../domain/service-order.repository';
import type { ScopedRequester } from '../../../shared/kernel/requester';
import type { AccessAuditEntry } from '../../../shared/audit/access-audit.port';

/**
 * The order's use cases, against in-memory ports.
 *
 * WHAT A DOUBLE CAN PROVE HERE is exactly what is NOT a database guarantee:
 * that a retired exam refuses the WHOLE order, that the cedula path refuses
 * instead of creating a chart, that the worklist ages against ONE instant, and
 * that nothing about the patient reaches a log line.
 *
 * ⚠️ WHAT IS DELIBERATELY NOT HERE: `pending_items` staying in step with the
 * lines, the partial index the worklist is built on, the frozen `test_code`
 * and the site scope. All four are PostgreSQL's, and a double returning what
 * we asked it for would prove none of them — they are exercised in
 * `test/integration/orders-lifecycle.spec.ts` against a real database.
 */

const SITE = 'site-1';
const ENCOUNTER = 'encounter-1';
const EXAM_BH = 'exam-bh';
const EXAM_GLU = 'exam-glu';
const EXAM_RX = 'exam-rx';
const CONCEPT = 'concept-1';

const requester: ScopedRequester = {
  userId: 'user-1',
  sites: [SITE],
  ip: '10.0.0.9',
  userAgent: 'vitest',
};

const anExam = (
  id: string,
  code: string,
  analytes: AnalyteDefinition[],
  category: OrderableExamView['category'] = 'LABORATORY',
): OrderableExamView => ({
  id,
  code,
  name: `Examen ${code}`,
  category,
  form010Section: 'HEMATOLOGÍA',
  specimenType: 'Sangre total con EDTA',
  patientPreparation: 'No requiere ayuno.',
  turnaroundHours: 4,
  requiresFasting: false,
  fastingHours: null,
  mspCode: null,
  performedExternally: true,
  externalLabName: null,
  analytes: analytes.map((analyte, index) => ({
    analyte,
    position: index + 1,
    isReflex: false,
  })),
});

class FakeCatalogue implements ExamCatalogueRepository {
  readonly exams = new Map<string, OrderableExamView>([
    [EXAM_BH, anExam(EXAM_BH, 'LAB-BH', [HAEMOGLOBIN])],
    [EXAM_GLU, anExam(EXAM_GLU, 'LAB-GLUCOSA-AYUNAS', [GLUCOSE])],
    [EXAM_RX, anExam(EXAM_RX, 'RX-TORAX', [], 'IMAGING')],
  ]);
  retired = new Set<string>();

  active(): Promise<OrderableExamView[]> {
    return Promise.resolve([...this.exams.values()]);
  }
  activeByIds(ids: readonly string[]): Promise<OrderableExamView[]> {
    return Promise.resolve(
      ids
        .filter((id) => !this.retired.has(id))
        .map((id) => this.exams.get(id))
        .filter((exam): exam is OrderableExamView => exam !== undefined),
    );
  }
  byCodes(codes: readonly string[]): Promise<OrderableExamView[]> {
    return Promise.resolve(
      [...this.exams.values()].filter((exam) => codes.includes(exam.code)),
    );
  }
  analytesByIds(ids: readonly string[]): Promise<AnalyteDefinition[]> {
    const all = [HAEMOGLOBIN, GLUCOSE];
    return Promise.resolve(all.filter((analyte) => ids.includes(analyte.id)));
  }
  analytesByNames(names: readonly string[]): Promise<AnalyteDefinition[]> {
    const all = [HAEMOGLOBIN, GLUCOSE];
    return Promise.resolve(
      all.filter((analyte) => names.includes(analyte.name)),
    );
  }
}

class FakeOrders implements ServiceOrderRepository {
  placed: NewServiceOrder[] = [];
  rewritten: DraftRewrite[] = [];
  issued: AuditedOrderQuery[] = [];
  discarded: DraftDiscard[] = [];
  restored: AuditedOrderQuery[] = [];
  corrected: OrderCorrection[] = [];
  cancelledItems: CancelOrderItem[] = [];
  pendingQueries: PendingOrdersQuery[] = [];
  charts = new Map<string, string>([['1710034065', 'chart-1']]);

  compose(order: NewServiceOrder): Promise<ServiceOrderView> {
    this.placed.push(order);
    return Promise.resolve(anOrder(order.lines.length));
  }
  rewrite(request: DraftRewrite): Promise<ServiceOrderView> {
    this.rewritten.push(request);
    return Promise.resolve(anOrder(request.lines.length));
  }
  issue(query: AuditedOrderQuery): Promise<ServiceOrderView> {
    this.issued.push(query);
    return Promise.resolve(anOrder(1));
  }
  discard(request: DraftDiscard): Promise<ServiceOrderView> {
    this.discarded.push(request);
    return Promise.resolve(anOrder(1));
  }
  restore(query: AuditedOrderQuery): Promise<ServiceOrderView> {
    this.restored.push(query);
    return Promise.resolve(anOrder(1));
  }
  correct(query: OrderCorrection): Promise<CorrectedOrder> {
    this.corrected.push(query);
    return Promise.resolve({ cancelled: anOrder(1), draft: anOrder(1) });
  }
  byId(query: OrderQuery): Promise<ServiceOrderView | undefined> {
    return Promise.resolve(
      query.orderId === 'order-1' ? anOrder(1) : undefined,
    );
  }
  ofEncounter(): Promise<ServiceOrderView[]> {
    return Promise.resolve([anOrder(1)]);
  }
  pending(query: PendingOrdersQuery): Promise<PendingOrderEntry[]> {
    this.pendingQueries.push(query);
    return Promise.resolve([]);
  }
  cancelItem(request: CancelOrderItem): Promise<ServiceOrderView> {
    this.cancelledItems.push(request);
    return Promise.resolve(anOrder(1));
  }
  chartByCedula(cedula: string): Promise<string | undefined> {
    return Promise.resolve(this.charts.get(cedula));
  }
  /** ORD-189. A live chart answers itself; an absorbed one, its survivor. */
  survivors = new Map<string, string>([
    ['chart-1', 'chart-1'],
    ['absorbed-1', 'chart-1'],
  ]);
  liveChartOf(patientId: string): Promise<string | undefined> {
    return Promise.resolve(this.survivors.get(patientId));
  }

  staleDrafts(): Promise<never[]> {
    return Promise.resolve([]);
  }
}

const anOrder = (lines: number): ServiceOrderView => ({
  id: 'order-1',
  revision: 1,
  encounterId: ENCOUNTER,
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
  pendingItems: lines,
  requestedAt: new Date('2026-09-15T13:00:00Z'),
  items: Array.from({ length: lines }, (_unused, index) => ({
    id: `item-${index}`,
    testCode: 'LAB-BH',
    testDisplay: 'Biometría hemática completa',
    conceptId: CONCEPT,
    status: 'REQUESTED' as const,
    completedAt: null,
    createdAt: new Date('2026-09-15T13:00:00Z'),
    hasResults: false,
  })),
});

describe('la emisión y el seguimiento de una orden', () => {
  let orders: FakeOrders;
  let catalogue: FakeCatalogue;
  let logger: PinoLogger;
  let service: ServiceOrderService;
  /** DOC-109. What the documents port was asked to archive. */
  let archived: AnnulledDocument[];
  /** DOC-109. What the port answers about the PDF; `true` unless a test moves it. */
  let archiveAnswer: boolean | null;
  let audited: string[];
  /** ORD-191. The reads' rows, as the batch recorder got them. */
  let read: AccessAuditEntry[];

  beforeEach(() => {
    orders = new FakeOrders();
    catalogue = new FakeCatalogue();
    logger = {
      setContext: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as unknown as PinoLogger;
    archived = [];
    archiveAnswer = true;
    const documents: AnnulledDocumentArchiver = {
      archiveAnnulled: (document) => {
        archived.push(document);
        return Promise.resolve(archiveAnswer);
      },
    };
    audited = [];
    read = [];
    service = new ServiceOrderService(
      orders,
      catalogue,
      logger,
      {
        record: (entry: { resourceId: string }) => {
          audited.push(entry.resourceId);
          return Promise.resolve();
        },
      },
      documents,
      {
        recordMany: (entries) => {
          read.push(...entries);
          return Promise.resolve();
        },
      },
    );
  });

  const twoLines = {
    encounterId: ENCOUNTER,
    category: 'LABORATORY' as const,
    priority: 'ROUTINE' as const,
    lines: [{ serviceId: EXAM_BH }, { serviceId: EXAM_GLU }],
  };

  it('ORD-002 emite una línea por examen pedido', async () => {
    const order = await service.compose(twoLines, requester);

    expect(order.items).toHaveLength(2);
    expect(orders.placed[0]?.lines).toHaveLength(2);
  });

  it('ORD-001 nunca deja que quien llama elija quién firma la orden', async () => {
    // El profesional lo pone la ATENCIÓN. Un id en la petición es una orden
    // que alguien puede archivar a nombre de un colega.
    await service.compose(twoLines, requester);

    expect(Object.keys(twoLines)).not.toContain('orderedById');
    expect(orders.placed[0]).not.toHaveProperty('orderedById');
  });

  it('ORD-003 rechaza la orden ENTERA cuando un examen ya no se puede pedir', async () => {
    // Un pedido de cinco exámenes que guarda cuatro es un pedido en el que
    // nadie se fija en cuál falta, y el que falta es el que nadie reclama.
    catalogue.retired.add(EXAM_GLU);

    await expect(service.compose(twoLines, requester)).rejects.toMatchObject({
      code: 'EXAM_NOT_ORDERABLE',
    });
    expect(orders.placed).toEqual([]);
  });

  it('ORD-024 no deja viajar el nombre del examen ni el paciente a la bitácora técnica', async () => {
    await service.compose(twoLines, requester);

    const calls = (logger.info as unknown as { mock: { calls: unknown[][] } })
      .mock.calls;
    const [context] = calls[0] as [Record<string, unknown>, string];

    expect(context).toEqual({
      site_id: SITE,
      action: 'SERVICE_ORDER_COMPOSED',
      item_count: 2,
    });
  });

  it('ORD-097 rechaza la orden ENTERA si un examen no es del tipo de la orden', async () => {
    // Un hemograma pedido como imagen llega al servicio equivocado.
    await expect(
      service.compose({ ...twoLines, category: 'IMAGING' as const }, requester),
    ).rejects.toMatchObject({ code: 'EXAM_CATEGORY_MISMATCH' });
    expect(orders.placed).toEqual([]);
  });

  it('ORD-097 la corrección del borrador pasa por la misma comprobación de tipo', async () => {
    await expect(
      service.rewrite(
        {
          orderId: 'order-1',
          revision: 1,
          category: 'LABORATORY',
          priority: 'ROUTINE',
          lines: [{ serviceId: EXAM_RX }],
        },
        requester,
      ),
    ).rejects.toMatchObject({ code: 'EXAM_CATEGORY_MISMATCH' });
    expect(orders.rewritten).toEqual([]);
  });

  it('ORD-096 corrige el borrador entero con el alcance de quien llama', async () => {
    await service.rewrite(
      {
        orderId: 'order-1',
        revision: 1,
        category: 'IMAGING',
        priority: 'URGENT',
        lines: [{ serviceId: EXAM_RX }],
      },
      requester,
    );

    expect(orders.rewritten[0]).toMatchObject({
      orderId: 'order-1',
      category: 'IMAGING',
      sites: [SITE],
    });
  });

  it('ORD-098 emite con el alcance de quien llama y deja constancia sin nombrar el examen', async () => {
    await service.issue('order-1', 1, requester);

    expect(orders.issued).toEqual([
      {
        orderId: 'order-1',
        revision: 1,
        sites: [SITE],
        audit: expect.anything(),
      },
    ]);
    const calls = (logger.info as unknown as { mock: { calls: unknown[][] } })
      .mock.calls;
    expect(calls[0]?.[0]).toEqual({
      site_id: SITE,
      action: 'SERVICE_ORDER_PLACED',
      item_count: 1,
    });
  });

  it('ORD-099 descarta dejando quién lo hizo, que es quien llama y no un id enviado', async () => {
    await service.discard('order-1', requester);

    expect(orders.discarded).toEqual([
      {
        orderId: 'order-1',
        sites: [SITE],
        userId: 'user-1',
        audit: expect.anything(),
      },
    ]);
  });

  it('ORD-116 deshace el descarte como acto de quien firma la orden; un colega no', async () => {
    await service.restore('order-1', requester);
    expect(orders.restored).toEqual([{ orderId: 'order-1', sites: [SITE], audit: expect.anything() }]); // prettier-ignore

    await expect(
      service.restore('order-1', { ...requester, userId: 'user-2' }),
    ).rejects.toMatchObject({ code: 'ORDER_DRAFT_OF_ANOTHER_PRACTITIONER' });
    expect(orders.restored).toHaveLength(1);
  });

  it('ORD-118 corrige como acto de quien firma la orden, con su alcance y su cuenta como quien anula; un colega no', async () => {
    await service.correct('order-1', requester);
    // ORD-007. Quién anula sus exámenes es la sesión.
    expect(orders.corrected).toEqual([
      {
        orderId: 'order-1',
        sites: [SITE],
        cancelledById: requester.userId,
        // EN-319. Las dos filas van en la transacción de la corrección.
        audit: {
          cancelled: expect.objectContaining({ userId: requester.userId, resourceType: 'service_order', action: 'UPDATE' }), // prettier-ignore
          draft: expect.objectContaining({ userId: requester.userId, resourceType: 'service_order', action: 'CREATE' }), // prettier-ignore
        },
      },
    ]);
    expect(audited).toEqual([]);

    await expect(
      service.correct('order-1', { ...requester, userId: 'user-2' }),
    ).rejects.toMatchObject({ code: 'ORDER_OF_ANOTHER_PRACTITIONER' });
    expect(orders.corrected).toHaveLength(1);
  });

  it('D-123 un colega no corrige, emite ni descarta el borrador que firma otro profesional', async () => {
    const colleague = { ...requester, userId: 'user-2' };
    const rewrite = {
      orderId: 'order-1',
      revision: 1,
      category: 'LABORATORY' as const,
      priority: 'ROUTINE' as const,
      lines: [{ serviceId: EXAM_BH }],
    };

    for (const attempt of [
      service.issue('order-1', 1, colleague),
      service.discard('order-1', colleague),
      service.rewrite(rewrite, colleague),
    ]) {
      await expect(attempt).rejects.toMatchObject({
        code: 'ORDER_DRAFT_OF_ANOTHER_PRACTITIONER',
      });
    }
    expect(orders.issued).toEqual([]);
    expect(orders.discarded).toEqual([]);
    expect(orders.rewritten).toEqual([]);
  });

  it('ORD-191 cada acto entrega a su transacción la fila de quien llama, y ninguno pasa por el registrador que traga los fallos', async () => {
    const draft = { ...twoLines, category: 'LABORATORY' as const };
    await service.compose(draft, requester);
    await service.rewrite({ ...draft, orderId: 'order-1', revision: 1 }, requester); // prettier-ignore
    await service.issue('order-1', 1, requester);
    await service.discard('order-1', requester);
    await service.restore('order-1', requester);

    const stamps = [
      orders.placed[0]?.audit,
      orders.rewritten[0]?.audit,
      orders.issued[0]?.audit,
      orders.discarded[0]?.audit,
      orders.restored[0]?.audit,
    ];
    expect(stamps.map((stamp) => stamp?.action)).toEqual(['CREATE', 'UPDATE', 'UPDATE', 'UPDATE', 'UPDATE']); // prettier-ignore
    expect(stamps.every((stamp) => stamp?.userId === 'user-1' && stamp.resourceType === 'service_order' && stamp.ip === '10.0.0.9')).toBe(true); // prettier-ignore
    // La lectura con que cada acto comprueba quién firma no deja READ.
    expect(read).toEqual([]);
    expect(audited).toEqual([]);
  });

  it('ORD-191 abrir una orden y las de una atención deja un READ por orden, en una sola inserción', async () => {
    await service.byId('order-1', requester);
    expect(read).toEqual([
      expect.objectContaining({ userId: 'user-1', resourceType: 'service_order', resourceId: 'order-1', action: 'READ', ip: '10.0.0.9' }), // prettier-ignore
    ]);

    read = [];
    await service.ofEncounter(ENCOUNTER, requester);
    expect(read.map((entry) => [entry.action, entry.resourceId])).toEqual([['READ', 'order-1']]); // prettier-ignore
  });

  it('ORD-009 responde que no existe cuando la orden está fuera del alcance', async () => {
    await expect(service.byId('otra', requester)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
  });

  it('ORD-081 concilia por cédula resolviendo primero la ficha', async () => {
    await service.pending({ cedula: '1710034065', limit: 50 }, requester, new Date()); // prettier-ignore

    expect(orders.pendingQueries[0]?.chartId).toBe('chart-1');
  });

  it('ORD-080 rechaza una cédula que ninguna ficha lleva, y no crea nada', async () => {
    // Se rechaza ANTES del listado: una lista vacía se leería como «ya llegó
    // todo», que es lo contrario de lo que pasa.
    await expect(
      service.pending(
        { cedula: '0102030405', limit: 50 },
        requester,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: 'RESULT_CHART_UNMATCHED' });

    expect(orders.pendingQueries).toEqual([]);
    // La única operación del puerto sobre fichas es de lectura: no hay
    // contraparte que escriba, ni aquí ni en ningún sitio del módulo.
    expect(Object.getOwnPropertyNames(FakeOrders.prototype)).not.toContain(
      'createChart',
    );
  });

  it('ORD-189 la ficha elegida en el buscador trae sus órdenes con nombre y deja UNA fila de bitácora', async () => {
    await service.pending({ patientId: 'chart-1', limit: 50 }, requester, new Date()); // prettier-ignore

    expect(orders.pendingQueries[0]).toMatchObject({
      personChartId: 'chart-1',
      includePatientName: true,
    });
    expect(orders.pendingQueries[0]?.chartId).toBeUndefined();
    expect(audited).toEqual(['chart-1']);
  });

  it('ORD-189 una ficha absorbida por una fusión se resuelve a la superviviente', async () => {
    await service.pending({ patientId: 'absorbed-1', limit: 50 }, requester, new Date()); // prettier-ignore

    // La cola lee a la PERSONA desde la ficha elegida, en una sola consulta.
    expect(orders.pendingQueries[0]?.personChartId).toBe('absorbed-1');
    // La bitácora nombra la ficha superviviente.
    expect(audited).toEqual(['chart-1']);
  });

  it('ORD-189 una ficha que no existe responde ORDER_PATIENT_NOT_FOUND, sin listar ni auditar', async () => {
    await expect(
      service.pending({ patientId: 'nadie', limit: 50 }, requester, new Date()),
    ).rejects.toMatchObject({ code: 'ORDER_PATIENT_NOT_FOUND' });

    expect(orders.pendingQueries).toEqual([]);
    expect(audited).toEqual([]);
  });

  it('ORD-189 ORD-024 la cola sin ficha ni cédula no lleva nombre ni deja bitácora', async () => {
    await service.pending({ limit: 50 }, requester, new Date());

    expect(orders.pendingQueries[0]?.includePatientName).toBe(false);
    expect(audited).toEqual([]);
  });

  it('ORD-021 envejece todo el listado contra UN solo instante', async () => {
    const now = new Date('2026-09-20T13:00:00Z');
    await service.pending({ limit: 50 }, requester, now);

    // Dos entradas envejecidas contra dos «now» distintos son una lista cuyo
    // orden cambia sin que nadie la toque.
    expect(orders.pendingQueries[0]?.now).toBe(now);
  });

  it('ORD-023 no filtra por canal: la cola se pide sólo con sede, categoría y examen', async () => {
    await service.pending({ limit: 50 }, requester, new Date());

    const query = orders.pendingQueries[0];
    expect(query).toBeDefined();
    expect(Object.keys(query ?? {}).sort()).toEqual([
      'category',
      'chartId',
      'examCode',
      // ORD-026: si la fila lleva el nombre, no por qué canal vuelve.
      'includePatientName',
      'limit',
      'now',
      // ORD-189: la persona desde la ficha elegida, tampoco un canal.
      'personChartId',
      'sites',
    ]);
  });

  it('ORD-007 anula la línea sin borrarla de la orden', async () => {
    const order = await service.cancelItem('order-1', 'item-0', requester);
    expect(order.items).toHaveLength(1);
    // EN-319. La fila nombra la LÍNEA y va en la transacción de la anulación,
    // no al registrador.
    expect(orders.cancelledItems[0]?.audit).toMatchObject({
      userId: requester.userId,
      resourceType: 'service_order_item',
      resourceId: 'item-0',
      action: 'UPDATE',
    });
    expect(audited).toEqual([]);
  });

  it('DOC-109 ORD-007 ORD-118 al anular una línea o corregir pide archivar el PDF al día, a nombre de la sesión', async () => {
    await service.cancelItem('order-1', 'item-0', requester);
    await service.correct('order-1', requester);
    await expect(
      service.correct('order-1', { ...requester, userId: 'user-2' }),
    ).rejects.toMatchObject({ code: 'ORDER_OF_ANOTHER_PRACTITIONER' });

    expect(archived).toEqual([
      { kind: 'SERVICE_ORDER', subjectId: 'order-1', userId: requester.userId, cause: 'ANNULMENT' }, // prettier-ignore
      { kind: 'SERVICE_ORDER', subjectId: 'order-1', userId: requester.userId, cause: 'CORRECTION' }, // prettier-ignore
    ]);
  });

  it('DOC-109 ORD-007 ORD-118 la respuesta dice si el PDF al día quedó archivado', async () => {
    // Control positivo: archivado.
    await expect(service.cancelItem('order-1', 'item-0', requester)).resolves.toMatchObject({ documentArchived: true }); // prettier-ignore
    // Había PDF y no se pudo archivar: la pantalla tiene que avisar.
    archiveAnswer = false;
    await expect(service.cancelItem('order-1', 'item-0', requester)).resolves.toMatchObject({ documentArchived: false }); // prettier-ignore
    await expect(service.correct('order-1', requester)).resolves.toMatchObject({ documentArchived: false }); // prettier-ignore
    // No había PDF que sustituir.
    archiveAnswer = null;
    await expect(service.correct('order-1', requester)).resolves.toMatchObject({ documentArchived: null }); // prettier-ignore
  });
});
