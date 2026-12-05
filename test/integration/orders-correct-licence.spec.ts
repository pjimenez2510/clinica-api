import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { ServiceOrderService } from '../../src/modules/orders/application/service-order.service';
import { PrismaExamCatalogueRepository } from '../../src/modules/orders/infrastructure/prisma-exam-catalogue.repository';
import { PrismaServiceOrderRepository } from '../../src/modules/orders/infrastructure/prisma-service-order.repository';
import type { AnnulledDocumentArchiver } from '../../src/shared/documents/annulled-document.port';
import { addDays, clinicalDateOf } from '../../src/shared/domain/clinic-time';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import type { ScopedRequester } from '../../src/shared/kernel/requester';

import { aScene, placeIssued } from './orders-fixtures';
import { useDatabase } from './setup/database';
import { TEST_AUDITOR_ID } from './setup/write-audit';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * ORD-193 (D-440). CORREGIR UNA ORDEN EXIGE EL REGISTRO ACESS VIGENTE.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * «Corregir» anula los exámenes pendientes y abre un borrador que hay que
 * volver a emitir. Con el registro vencido, ese borrador no se puede emitir
 * (ORD-192): la corrección se rechaza ANTES de anular nada. Lo que se prueba
 * contra la base: ni una línea anulada, ni una orden nueva, ni una fila de
 * bitácora, contadas antes y después. Anular un examen suelto (ORD-007) no
 * lo mira.
 */
const db = useDatabase();

const noDocuments: AnnulledDocumentArchiver = {
  archiveAnnulled: () => Promise.resolve(null),
};
const noopLogger = {
  setContext: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function serviceOf(prisma: PrismaClient) {
  const client = prisma as unknown as PrismaService;
  return new ServiceOrderService(
    new PrismaServiceOrderRepository(client),
    new PrismaExamCatalogueRepository(client),
    noopLogger as never,
    { record: () => Promise.resolve() },
    noDocuments,
    { recordMany: () => Promise.resolve() },
  );
}

/** The `date` column's day, offset from today in Guayaquil. */
function clinicDay(offset: number): Date {
  return new Date(
    `${addDays(clinicalDateOf(new Date()), offset)}T00:00:00.000Z`,
  );
}

/** An issued order of two exams, signed by the scene's practitioner. */
async function anIssuedOrder(prisma: PrismaClient) {
  const scene = await aScene(prisma);
  const { userId } = await prisma.practitioner.findUniqueOrThrow({
    where: { id: scene.practitioner.id },
  });
  const signer: ScopedRequester = { userId, sites: 'all', ip: '10.0.0.7' };
  const order = await placeIssued(
    new PrismaServiceOrderRepository(prisma as unknown as PrismaService),
    {
      encounterId: scene.encounter.id,
      category: 'LABORATORY',
      priority: 'ROUTINE',
      lines: [{ serviceId: scene.bh.id }, { serviceId: scene.glucose.id }],
      sites: 'all',
    },
  );
  const licence = (data: {
    acessRegistration?: string;
    acessExpiresOn: Date | null;
  }) => prisma.user.update({ where: { id: userId }, data });
  /** What a correction writes: cancelled lines, orders, audit rows. */
  const counts = async () => ({
    cancelled: await prisma.serviceOrderItem.count({
      where: { serviceOrder: { encounterId: scene.encounter.id }, status: 'CANCELLED' }, // prettier-ignore
    }),
    orders: await prisma.serviceOrder.count({
      where: { encounterId: scene.encounter.id },
    }),
    audit: await prisma.accessAudit.count({
      where: { userId: { not: TEST_AUDITOR_ID } },
    }),
  });
  return { signer, order, licence, counts };
}

describe('ORD-193 corregir una orden exige el registro ACESS vigente', () => {
  it('ORD-193 vencido ayer, con el número en blanco o sin caducidad, rechaza la corrección sin anular ni abrir borrador; caduca hoy en Guayaquil, corrige', async () => {
    const prisma = db();
    const { signer, order, licence, counts } = await anIssuedOrder(prisma);
    const service = serviceOf(prisma);
    const before = await counts();
    expect(before).toMatchObject({ cancelled: 0, orders: 1 });

    for (const refused of [
      { acessRegistration: 'ACESS-1001', acessExpiresOn: clinicDay(-1) },
      { acessRegistration: '   ', acessExpiresOn: clinicDay(30) },
      { acessRegistration: 'ACESS-1001', acessExpiresOn: null },
    ]) {
      await licence(refused);
      await expect(service.correct(order.id, signer)).rejects.toMatchObject({
        code: 'ORDER_ISSUER_NOT_LICENSED',
      });
      expect(await counts()).toEqual(before);
    }
    expect(
      await prisma.serviceOrderItem.findMany({
        where: { serviceOrderId: order.id },
        orderBy: { createdAt: 'asc' },
        select: { status: true, cancelledById: true },
      }),
    ).toEqual([
      { status: 'REQUESTED', cancelledById: null },
      { status: 'REQUESTED', cancelledById: null },
    ]);

    // Control positivo en el borde: caduca al final de hoy, corrige.
    await licence({ acessRegistration: 'ACESS-1001', acessExpiresOn: clinicDay(0) }); // prettier-ignore
    const { draft } = await service.correct(order.id, signer);
    expect(draft.status).toBe('DRAFT');
    expect(await counts()).toMatchObject({
      cancelled: 2,
      orders: 2,
      audit: before.audit + 2,
    });
  });

  it('ORD-193 ORD-007 con el registro vencido, anular un examen suelto sigue anulándolo', async () => {
    const prisma = db();
    const { signer, order, licence } = await anIssuedOrder(prisma);
    const [first, second] = order.items;
    await licence({ acessExpiresOn: clinicDay(-1) });
    const service = serviceOf(prisma);
    // Control: the same lapsed registration does refuse the correction.
    await expect(service.correct(order.id, signer)).rejects.toMatchObject({
      code: 'ORDER_ISSUER_NOT_LICENSED',
    });

    await service.cancelItem(order.id, first!.id, signer);

    const rows = await prisma.serviceOrderItem.findMany({
      where: { serviceOrderId: order.id },
      select: { id: true, status: true, cancelledById: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(first!.id)).toMatchObject({ status: 'CANCELLED', cancelledById: signer.userId }); // prettier-ignore
    expect(byId.get(second!.id)).toMatchObject({ status: 'REQUESTED' });
  });
});
