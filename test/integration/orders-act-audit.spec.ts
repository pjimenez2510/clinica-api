import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { ServiceOrderService } from '../../src/modules/orders/application/service-order.service';
import { PrismaExamCatalogueRepository } from '../../src/modules/orders/infrastructure/prisma-exam-catalogue.repository';
import { PrismaServiceOrderRepository } from '../../src/modules/orders/infrastructure/prisma-service-order.repository';
import { PrismaAccessAuditRecorder } from '../../src/shared/infrastructure/audit/prisma-access-audit.recorder';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import type { ScopedRequester } from '../../src/shared/kernel/requester';

import { aScene } from './orders-fixtures';
import { useDatabase } from './setup/database';
import { createUser } from './setup/fixtures';
import { refuseAuditRowsOf } from './setup/write-audit';

/**
 * ORD-191 (D-369 §3). Composing, rewriting, issuing, discarding and restoring
 * an order write their `service_order` row in the act's own transaction: with
 * the row refused by a test trigger the act does not stay, and the SAME call
 * with the trigger gone leaves the act and its row (positive control). The
 * reads leave `READ` and are never stopped by the trail.
 *
 * Through the service, so the stamp is the one production builds, and with
 * the real recorder, so the reads' failure policy is the adapter's own.
 */
const db = useDatabase();
const TYPE = 'service_order';

const quietLogger = {
  setContext: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

async function aService(prisma: PrismaClient) {
  const client = prisma as unknown as PrismaService;
  const recorder = new PrismaAccessAuditRecorder(client, quietLogger as never);
  const service = new ServiceOrderService(
    new PrismaServiceOrderRepository(client),
    new PrismaExamCatalogueRepository(client),
    quietLogger as never,
    recorder,
    { archiveAnnulled: () => Promise.resolve(null) },
    recorder,
  );
  const scene = await aScene(prisma);
  // The signer of an order is the attention's professional (ORD-001).
  const signer = await prisma.practitioner.findUniqueOrThrow({
    where: { id: scene.encounter.practitionerId },
    select: { userId: true },
  });
  const requester: ScopedRequester = {
    userId: signer.userId,
    sites: 'all',
    ip: '10.0.0.7',
    userAgent: 'vitest',
  };
  const draft = {
    encounterId: scene.encounter.id,
    category: 'LABORATORY' as const,
    priority: 'ROUTINE' as const,
    lines: [{ serviceId: scene.bh.id }],
  };
  return { service, scene, requester, draft };
}

const trailOf = (prisma: PrismaClient, id: string) =>
  prisma.accessAudit.findMany({
    where: { resourceType: TYPE, resourceId: id },
    orderBy: { id: 'asc' },
    select: { action: true, userId: true },
  });

const orderOf = (prisma: PrismaClient, id: string) =>
  prisma.serviceOrder.findUniqueOrThrow({
    where: { id },
    select: { status: true, priority: true, revision: true },
  });

/** Runs `act` with the trail refused, then lets it through again. */
async function refused(
  prisma: PrismaClient,
  act: () => Promise<unknown>,
): Promise<void> {
  const allow = await refuseAuditRowsOf(prisma, TYPE);
  try {
    await expect(act()).rejects.toThrow(/access_audit row refused/);
  } finally {
    await allow();
  }
}

describe('ORD-191 los actos de la orden escriben su fila en su transacción', () => {
  it('ORD-191 componer: rechazada la fila, la orden no existe; sin el rechazo, quedan la orden y su CREATE', async () => {
    const prisma = db();
    const { service, requester, draft } = await aService(prisma);

    await refused(prisma, () => service.compose(draft, requester));
    await expect(prisma.serviceOrder.count()).resolves.toBe(0);

    // Control positivo: la misma llamada, con la bitácora abierta.
    const order = await service.compose(draft, requester);
    await expect(trailOf(prisma, order.id)).resolves.toEqual([
      { action: 'CREATE', userId: requester.userId },
    ]);
  });

  it('ORD-191 reescribir, emitir, descartar y recuperar: rechazada la fila, la orden sigue como estaba; sin el rechazo, cambia y deja su UPDATE', async () => {
    const prisma = db();
    const { service, requester, draft } = await aService(prisma);
    const { id } = await service.compose(draft, requester);
    const revision = async () => (await orderOf(prisma, id)).revision;
    const rewrite = async () =>
      service.rewrite({ ...draft, priority: 'URGENT', orderId: id, revision: await revision() }, requester); // prettier-ignore

    // Reescribir.
    await refused(prisma, rewrite);
    expect((await orderOf(prisma, id)).priority).toBe('ROUTINE');
    await rewrite();
    expect((await orderOf(prisma, id)).priority).toBe('URGENT');

    // Descartar.
    await refused(prisma, () => service.discard(id, requester));
    expect((await orderOf(prisma, id)).status).toBe('DRAFT');
    await service.discard(id, requester);
    expect((await orderOf(prisma, id)).status).toBe('DISCARDED');

    // Recuperar.
    await refused(prisma, () => service.restore(id, requester));
    expect((await orderOf(prisma, id)).status).toBe('DISCARDED');
    await service.restore(id, requester);
    expect((await orderOf(prisma, id)).status).toBe('DRAFT');

    // Emitir.
    const issue = async () => service.issue(id, await revision(), requester);
    await refused(prisma, issue);
    expect((await orderOf(prisma, id)).status).toBe('DRAFT');
    await issue();
    expect((await orderOf(prisma, id)).status).toBe('ISSUED');

    // Una fila por acto que quedó, ninguna por los rechazados ni READ por la
    // lectura con que cada acto comprobó quién firma.
    await expect(trailOf(prisma, id)).resolves.toEqual(
      ['CREATE', 'UPDATE', 'UPDATE', 'UPDATE', 'UPDATE'].map((action) => ({
        action,
        userId: requester.userId,
      })),
    );
  });

  it('ORD-191 abrir una orden y las de su atención deja READ por orden; con la bitácora caída, la lectura sigue', async () => {
    const prisma = db();
    const { service, scene, requester, draft } = await aService(prisma);
    const { id } = await service.compose(draft, requester);
    // Otra cuenta que lee, para no mezclar sus filas con el CREATE.
    const reader = { ...requester, userId: (await createUser(prisma)).id };
    const readsBy = (userId: string) =>
      prisma.accessAudit.count({ where: { resourceType: TYPE, resourceId: id, action: 'READ', userId } }); // prettier-ignore

    // Con la bitácora caída, la orden se abre igual y no queda fila.
    const allow = await refuseAuditRowsOf(prisma, TYPE);
    try {
      await expect(service.byId(id, reader)).resolves.toMatchObject({ id });
      await expect(service.ofEncounter(scene.encounter.id, reader)).resolves.toHaveLength(1); // prettier-ignore
      await expect(readsBy(reader.userId)).resolves.toBe(0);
    } finally {
      await allow();
    }

    // Control positivo: las mismas lecturas dejan una fila cada una.
    await service.byId(id, reader);
    await service.ofEncounter(scene.encounter.id, reader);
    await expect(readsBy(reader.userId)).resolves.toBe(2);
  });
});
