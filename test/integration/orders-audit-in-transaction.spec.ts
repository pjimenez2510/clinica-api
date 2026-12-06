import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { DiagnosticReportService } from '../../src/modules/orders/application/diagnostic-report.service';
import type { CatalogueEditAudit } from '../../src/modules/orders/domain/exam-administration.repository';
import { PrismaDiagnosticReportRepository } from '../../src/modules/orders/infrastructure/prisma-diagnostic-report.repository';
import { PrismaExamAdministrationRepository } from '../../src/modules/orders/infrastructure/prisma-exam-administration.repository';
import { PrismaExamCatalogueRepository } from '../../src/modules/orders/infrastructure/prisma-exam-catalogue.repository';
import { PrismaServiceOrderRepository } from '../../src/modules/orders/infrastructure/prisma-service-order.repository';
import type {
  AccessAuditRecorder,
  AuditAction,
} from '../../src/shared/audit/access-audit.port';
import { InProcessLiveEventBus } from '../../src/shared/events/live-event-bus';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import type { ScopedRequester } from '../../src/shared/kernel/requester';

import { aScene, placeIssued } from './orders-fixtures';
import { useDatabase, useOwnerDatabase } from './setup/database';
import { createUser } from './setup/fixtures';
import {
  TEST_AUDITOR_ID,
  auditBy,
  refuseAuditRowsOf,
} from './setup/write-audit';

/**
 * EN-319 (D-361 §5). The trail rows of the order's writes —correcting an
 * order, cancelling a line, registering, correcting and pairing a result,
 * and editing the exam catalogue— are inserted in the write's own
 * transaction: if PostgreSQL refuses the row, nothing changes. Each path is
 * shown refused under a test trigger and accepted through the SAME call once
 * the trigger is gone (positive control).
 */
const db = useDatabase();
const owner = useOwnerDatabase();

/** The recorder the reads still use; the writes no longer reach it. */
const silentAudit: AccessAuditRecorder = { record: () => Promise.resolve() };
const noopLogger = {
  setContext: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const trailOf = (prisma: PrismaClient, type: string, id: string) =>
  prisma.accessAudit.findMany({
    where: { resourceType: type, resourceId: id },
    orderBy: { id: 'asc' },
    select: { action: true, userId: true },
  });

/** An issued order of the blood count and the glucose. */
async function anIssuedOrder(prisma: PrismaClient) {
  const client = prisma as unknown as PrismaService;
  const orders = new PrismaServiceOrderRepository(client);
  const scene = await aScene(prisma);
  const order = await placeIssued(orders, {
    encounterId: scene.encounter.id,
    category: 'LABORATORY',
    priority: 'ROUTINE',
    lines: [{ serviceId: scene.bh.id }, { serviceId: scene.glucose.id }],
    sites: 'all',
  });
  const userId = (await createUser(prisma)).id;
  return { client, orders, scene, order, userId };
}

const statusOf = async (prisma: PrismaClient, id: string) =>
  (await prisma.serviceOrderItem.findUniqueOrThrow({ where: { id }, select: { status: true } })).status; // prettier-ignore

describe('EN-319 la orden: anular una línea y corregir, con su fila en la transacción', () => {
  it('EN-319 anular una línea: rechazada la fila, la línea sigue pedida; sin el rechazo, queda anulada y su fila nombra la línea', async () => {
    const prisma = db();
    const { orders, order, userId } = await anIssuedOrder(prisma);
    const line = order.items[0]!;
    const TYPE = 'service_order_item';
    const cancel = () =>
      orders.cancelItem({ orderId: order.id, itemId: line.id, sites: 'all', cancelledById: userId, audit: auditBy(userId, TYPE, 'UPDATE') }); // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(cancel()).rejects.toThrow(/access_audit row refused/);
      expect(await statusOf(prisma, line.id)).toBe('REQUESTED');
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada.
    await cancel();
    expect(await statusOf(prisma, line.id)).toBe('CANCELLED');
    await expect(trailOf(prisma, TYPE, line.id)).resolves.toEqual([
      { action: 'UPDATE', userId },
    ]);
  });

  it('EN-319 corregir: rechazada la fila, las líneas siguen vivas y no nace borrador; sin el rechazo, quedan la anulación y el borrador con sus dos filas', async () => {
    const prisma = db();
    const { orders, order, userId } = await anIssuedOrder(prisma);
    const TYPE = 'service_order';
    const correct = () =>
      orders.correct({ orderId: order.id, sites: 'all', cancelledById: userId, audit: { cancelled: auditBy(userId, TYPE, 'UPDATE'), draft: auditBy(userId, TYPE, 'CREATE') } }); // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(correct()).rejects.toThrow(/access_audit row refused/);
      await expect(prisma.serviceOrderItem.count({ where: { serviceOrderId: order.id, status: 'REQUESTED' } })).resolves.toBe(2); // prettier-ignore
      await expect(prisma.serviceOrder.count()).resolves.toBe(1);
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada.
    const { draft } = await correct();
    await expect(prisma.serviceOrderItem.count({ where: { serviceOrderId: order.id, status: 'CANCELLED' } })).resolves.toBe(2); // prettier-ignore
    // ORD-191. After the CREATE and UPDATE of the fixture's compose and issue.
    await expect(trailOf(prisma, TYPE, order.id)).resolves.toEqual([
      { action: 'CREATE', userId: TEST_AUDITOR_ID },
      { action: 'UPDATE', userId: TEST_AUDITOR_ID },
      { action: 'UPDATE', userId },
    ]);
    await expect(trailOf(prisma, TYPE, draft.id)).resolves.toEqual([
      { action: 'CREATE', userId },
    ]);
  });
});

describe('EN-319 el informe: registrar, corregir y emparejar, con su fila en la transacción', () => {
  const TYPE = 'diagnostic_report';

  /** An issued order of the blood count only, and the service that reports. */
  async function anOrderedBloodCount(prisma: PrismaClient) {
    const client = prisma as unknown as PrismaService;
    const orders = new PrismaServiceOrderRepository(client);
    const reports = new DiagnosticReportService(
      new PrismaDiagnosticReportRepository(client),
      orders,
      new PrismaExamCatalogueRepository(client),
      silentAudit,
      noopLogger as never,
      new InProcessLiveEventBus(),
    );
    const scene = await aScene(prisma);
    const order = await placeIssued(orders, {
      encounterId: scene.encounter.id,
      category: 'LABORATORY',
      priority: 'ROUTINE',
      lines: [{ serviceId: scene.bh.id }],
      sites: 'all',
    });
    // ORD-190. The session's account: the report records who transcribed it.
    const requester: ScopedRequester = {
      userId: (await createUser(prisma)).id,
      sites: 'all',
    };
    return { reports, scene, order, requester };
  }

  it('EN-319 registrar y corregir: rechazada la fila, no queda informe ni corrección; sin el rechazo, quedan con su CREATE', async () => {
    const prisma = db();
    const { reports, scene, order, requester } = await anOrderedBloodCount(prisma); // prettier-ignore
    const issuedAt = new Date(Date.now() - 60 * 60 * 1000);
    const register = () =>
      reports.register({ orderId: order.id, performedById: null, issuedAt, results: [{ analyteDefinitionId: scene.hb.id, valueNumeric: 13.4 }] }, requester); // prettier-ignore

    let allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(register()).rejects.toThrow(/access_audit row refused/);
      await expect(prisma.diagnosticReport.count()).resolves.toBe(0);
      await expect(prisma.observationResult.count()).resolves.toBe(0);
      expect(await statusOf(prisma, order.items[0]!.id)).toBe('REQUESTED');
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada.
    const first = await register();
    await expect(trailOf(prisma, TYPE, first.id)).resolves.toEqual([
      { action: 'CREATE', userId: requester.userId },
    ]);

    const correct = () =>
      reports.correct({ reportId: first.id, performedById: null, issuedAt, results: [{ analyteDefinitionId: scene.hb.id, valueNumeric: 9.1 }] }, requester); // prettier-ignore
    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(correct()).rejects.toThrow(/access_audit row refused/);
      await expect(prisma.diagnosticReport.count()).resolves.toBe(1);
    } finally {
      await allow();
    }

    // Control positivo: la corrección es un informe NUEVO, y su fila un CREATE.
    const second = await correct();
    expect(second.supersedesId).toBe(first.id);
    await expect(trailOf(prisma, TYPE, second.id)).resolves.toEqual([
      { action: 'CREATE', userId: requester.userId },
    ]);
  });

  it('EN-319 emparejar: rechazada la fila, el resultado sigue huérfano; sin el rechazo, responde a la línea y el informe tiene su UPDATE', async () => {
    const prisma = db();
    const { reports, scene, order, requester } = await anOrderedBloodCount(prisma); // prettier-ignore
    // La glucosa no es de la biometría: llega huérfana.
    const report = await reports.register(
      {
        orderId: order.id,
        performedById: null,
        issuedAt: new Date(Date.now() - 60 * 60 * 1000),
        results: [
          { analyteDefinitionId: scene.hb.id, valueNumeric: 13.4 },
          { analyteDefinitionId: scene.glu.id, valueNumeric: 92 },
        ],
      },
      requester,
    );
    const orphan = await prisma.observationResult.findFirstOrThrow({
      where: { reportId: report.id, orderItemId: null },
    });
    const match = () =>
      reports.match({ resultId: orphan.id.toString(), orderItemId: order.items[0]!.id }, requester); // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(match()).rejects.toThrow(/access_audit row refused/);
      const kept = await prisma.observationResult.findUniqueOrThrow({ where: { id: orphan.id } }); // prettier-ignore
      expect(kept.orderItemId).toBeNull();
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada.
    await match();
    const paired = await prisma.observationResult.findUniqueOrThrow({ where: { id: orphan.id } }); // prettier-ignore
    expect(paired.orderItemId).toBe(order.items[0]!.id);
    await expect(trailOf(prisma, TYPE, report.id)).resolves.toEqual([
      { action: 'CREATE', userId: requester.userId },
      { action: 'UPDATE', userId: requester.userId },
    ]);
  });
});

describe('EN-319 el catálogo de exámenes: la edición y su fila, con antes y después, en una transacción', () => {
  /** The stamp of a catalogue edit, with plain snapshots. */
  function edit<V>(
    userId: string,
    type: string,
    action: AuditAction,
    after: (written: V) => Record<string, unknown>,
    before?: Record<string, unknown>,
  ): CatalogueEditAudit<V> {
    return { stamp: auditBy(userId, type, action), before, after };
  }

  it('EN-319 crear y corregir un analito y sus rangos: rechazada la fila, el catálogo no cambia; sin el rechazo, cambia y la fila lleva antes y después', async () => {
    const prisma = db();
    const userId = (await createUser(prisma)).id;
    const catalogue = new PrismaExamAdministrationRepository(prisma as unknown as PrismaService); // prettier-ignore
    const TYPE = 'analyte_definition';
    const fields = { name: 'Potasio', valueType: 'NUMERIC' as const, unit: 'mmol/L', decimals: 1, allowedValues: null, loincCode: null, active: true }; // prettier-ignore
    const create = () =>
      catalogue.createAnalyte('K', fields, edit(userId, TYPE, 'CREATE', (a) => ({ name: a.name }))); // prettier-ignore

    let allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(create()).rejects.toThrow(/access_audit row refused/);
      await expect(prisma.analyteDefinition.count({ where: { code: 'K' } })).resolves.toBe(0); // prettier-ignore
    } finally {
      await allow();
    }
    const created = await create();

    const update = () =>
      catalogue.updateAnalyte(created.id, { ...fields, loincCode: '2823-3' }, edit(userId, TYPE, 'UPDATE', (a) => ({ loincCode: a.loincCode }), { loincCode: null })); // prettier-ignore
    const range = { rangeKind: 'REFERENCE' as const, sex: null, ageMinDays: null, ageMaxDays: null, low: 3.5, high: 5.1, text: null }; // prettier-ignore
    const setRanges = () =>
      catalogue.setRanges(created.id, [range], new Date(), edit(userId, TYPE, 'UPDATE', (a) => ({ ranges: a.ranges.length }), { ranges: 0 })); // prettier-ignore

    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(update()).rejects.toThrow(/access_audit row refused/);
      await expect(setRanges()).rejects.toThrow(/access_audit row refused/);
      const kept = await prisma.analyteDefinition.findUniqueOrThrow({ where: { id: created.id } }); // prettier-ignore
      expect(kept.loincCode).toBeNull();
      await expect(prisma.analyteReferenceRange.count({ where: { analyteDefinitionId: created.id } })).resolves.toBe(0); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: las mismas llamadas.
    await update();
    await setRanges();
    const trail = await prisma.accessAudit.findMany({
      where: { resourceType: TYPE, resourceId: created.id },
      orderBy: { id: 'asc' },
      select: { action: true, userId: true, before: true, after: true },
    });
    expect(trail).toEqual([
      { action: 'CREATE', userId, before: null, after: { name: 'Potasio' } },
      { action: 'UPDATE', userId, before: { loincCode: null }, after: { loincCode: '2823-3' } }, // prettier-ignore
      { action: 'UPDATE', userId, before: { ranges: 0 }, after: { ranges: 1 } },
    ]);
  });

  it('EN-319 fijar la estructura de un examen: rechazada la fila, la estructura no cambia; sin el rechazo, cambia con su fila', async () => {
    const prisma = db();
    const scene = await aScene(prisma);
    const userId = (await createUser(prisma)).id;
    const catalogue = new PrismaExamAdministrationRepository(prisma as unknown as PrismaService); // prettier-ignore
    const TYPE = 'service_exam';
    const structure = [
      { analyteDefinitionId: scene.hb.id, isReflex: false },
      { analyteDefinitionId: scene.glu.id, isReflex: true },
    ];
    const setStructure = () =>
      catalogue.setStructure(scene.bh.id, structure, edit(userId, TYPE, 'UPDATE', (e) => ({ analytes: e.analytes.length }), { analytes: 1 })); // prettier-ignore
    const analytesOf = () =>
      prisma.serviceExamAnalyte.count({ where: { serviceId: scene.bh.id } });

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(setStructure()).rejects.toThrow(/access_audit row refused/);
      await expect(analytesOf()).resolves.toBe(1);
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada.
    await setStructure();
    await expect(analytesOf()).resolves.toBe(2);
    await expect(
      prisma.accessAudit.findMany({
        where: { resourceType: TYPE, resourceId: scene.bh.id },
        select: { action: true, userId: true, after: true },
      }),
    ).resolves.toEqual([{ action: 'UPDATE', userId, after: { analytes: 2 } }]);
  });
});
