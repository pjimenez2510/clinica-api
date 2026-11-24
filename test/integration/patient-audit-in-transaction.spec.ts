import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaPatientRepository } from '../../src/modules/patients/infrastructure/prisma-patient.repository';
import { addDays, clinicalDateOf } from '../../src/shared/domain/clinic-time';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import { createPatient, createUser } from './setup/fixtures';
import { auditBy, refuseAuditRowsOf } from './setup/write-audit';

/**
 * PA-085 (D-369 §4). Merging two charts, undoing it, and recording, closing
 * or editing a priority group write their trail row in the act's own
 * transaction: with the row refused by a test trigger nothing changes, and
 * the SAME call with the trigger gone leaves the act and its row (positive
 * control).
 */
const db = useDatabase();

const repositoryOf = (prisma: PrismaClient) =>
  new PrismaPatientRepository(prisma as unknown as PrismaService);

const trailOf = (prisma: PrismaClient, type: string, id: string) =>
  prisma.accessAudit.findMany({
    where: { resourceType: type, resourceId: id },
    orderBy: { id: 'asc' },
    select: { action: true, userId: true },
  });

/** Runs `act` with the trail of `type` refused, then lets it through again. */
async function refused(
  prisma: PrismaClient,
  type: string,
  act: () => Promise<unknown>,
): Promise<void> {
  const allow = await refuseAuditRowsOf(prisma, type);
  try {
    await expect(act()).rejects.toThrow(/access_audit row refused/);
  } finally {
    await allow();
  }
}

const mergedInto = async (prisma: PrismaClient, id: string) =>
  (await prisma.patient.findUniqueOrThrow({ where: { id }, select: { mergedIntoId: true } })).mergedIntoId; // prettier-ignore

describe('PA-085 la fusión de fichas escribe su fila en su transacción', () => {
  it('PA-085 fusionar y deshacer: rechazada la fila, las fichas siguen como estaban; sin el rechazo, cambian con su UPDATE sobre la absorbida', async () => {
    const prisma = db();
    const repository = repositoryOf(prisma);
    const author = await createUser(prisma);
    const [source, target] = [await createPatient(prisma), await createPatient(prisma)]; // prettier-ignore
    const audit = auditBy(author.id, 'patient', 'UPDATE');
    const merge = () =>
      repository.merge({ sourcePatientId: source.id, targetPatientId: target.id, reason: null, performedById: author.id, audit }); // prettier-ignore

    await refused(prisma, 'patient', merge);
    expect(await mergedInto(prisma, source.id)).toBeNull();
    await expect(prisma.patientMerge.count()).resolves.toBe(0);

    // Control positivo: la misma llamada.
    const merged = await merge();
    expect(merged.status).toBe('MERGED');
    expect(await mergedInto(prisma, source.id)).toBe(target.id);
    if (merged.status !== 'MERGED') return;

    const undo = () =>
      repository.undoMerge({ sourcePatientId: source.id, mergeId: merged.event.mergeId, reason: null, performedById: author.id, audit }); // prettier-ignore
    await refused(prisma, 'patient', undo);
    expect(await mergedInto(prisma, source.id)).toBe(target.id);

    await expect(undo()).resolves.toMatchObject({ status: 'UNDONE' });
    expect(await mergedInto(prisma, source.id)).toBeNull();

    await expect(trailOf(prisma, 'patient', source.id)).resolves.toEqual([
      { action: 'UPDATE', userId: author.id },
      { action: 'UPDATE', userId: author.id },
    ]);
    // Nada sobre la superviviente: no cambió.
    await expect(trailOf(prisma, 'patient', target.id)).resolves.toEqual([]);
  });
});

describe('PA-085 los grupos de prioridad escriben su fila en su transacción', () => {
  it('PA-085 registrar, cerrar y editar: rechazada la fila, la valoración sigue como estaba; sin el rechazo, cambia con su fila sobre la ficha', async () => {
    const prisma = db();
    const repository = repositoryOf(prisma);
    const TYPE = 'patient_priority_group';
    const author = await createUser(prisma);
    const patient = await createPatient(prisma);
    const today = clinicalDateOf(new Date());
    const record = () =>
      repository.addPriorityGroup({ patientId: patient.id, group: 'DISABILITY', startsOn: addDays(today, -30), endsOn: null, origin: 'SELF_DECLARED', evidenceDocument: null, recordedById: author.id, audit: auditBy(author.id, TYPE, 'CREATE') }); // prettier-ignore

    // Registrar.
    await refused(prisma, TYPE, record);
    await expect(prisma.patientPriorityGroup.count()).resolves.toBe(0);
    const { id: recordId } = await record();
    await expect(prisma.patientPriorityGroup.count()).resolves.toBe(1);

    const update = auditBy(author.id, TYPE, 'UPDATE');
    const stored = () =>
      prisma.patientPriorityGroup.findUniqueOrThrow({ where: { id: recordId }, select: { startsOn: true, closedAt: true } }); // prettier-ignore

    // Editar.
    const edit = () =>
      repository.editPriorityGroup({ patientId: patient.id, recordId, changes: { startsOn: addDays(today, -20) }, editedById: author.id, now: new Date(), audit: update }); // prettier-ignore
    await refused(prisma, TYPE, edit);
    expect((await stored()).startsOn.toISOString().slice(0, 10)).toBe(
      addDays(today, -30),
    );
    await edit();
    expect((await stored()).startsOn.toISOString().slice(0, 10)).toBe(
      addDays(today, -20),
    );

    // Cerrar.
    const close = () =>
      repository.closePriorityGroup({ patientId: patient.id, recordId, endsOn: today, closedById: author.id, audit: update }); // prettier-ignore
    await refused(prisma, TYPE, close);
    expect((await stored()).closedAt).toBeNull();
    await close();
    expect((await stored()).closedAt).not.toBeNull();

    // Una fila por acto que quedó, sobre la ficha y una sola vez: la ficha
    // de la URL y la de la fila son la misma.
    await expect(trailOf(prisma, TYPE, patient.id)).resolves.toEqual([
      { action: 'CREATE', userId: author.id },
      { action: 'UPDATE', userId: author.id },
      { action: 'UPDATE', userId: author.id },
    ]);
  });

  it('PA-085 tras una fusión, cerrar desde la superviviente nombra las dos fichas, una vez cada una', async () => {
    const prisma = db();
    const repository = repositoryOf(prisma);
    const TYPE = 'patient_priority_group';
    const author = await createUser(prisma);
    const [source, target] = [await createPatient(prisma), await createPatient(prisma)]; // prettier-ignore
    const today = clinicalDateOf(new Date());
    const { id: recordId } = await repository.addPriorityGroup({ patientId: source.id, group: 'DISABILITY', startsOn: addDays(today, -30), endsOn: null, origin: 'SELF_DECLARED', evidenceDocument: null, recordedById: author.id, audit: auditBy(author.id, TYPE, 'CREATE') }); // prettier-ignore
    await repository.merge({ sourcePatientId: source.id, targetPatientId: target.id, reason: null, performedById: author.id, audit: auditBy(author.id, 'patient', 'UPDATE') }); // prettier-ignore

    await repository.closePriorityGroup({ patientId: target.id, recordId, endsOn: today, closedById: author.id, audit: auditBy(author.id, TYPE, 'UPDATE') }); // prettier-ignore

    const updates = await prisma.accessAudit.findMany({
      where: { resourceType: TYPE, action: 'UPDATE' },
      select: { resourceId: true },
    });
    expect(updates.map((row) => row.resourceId).sort()).toEqual([source.id, target.id].sort()); // prettier-ignore
  });
});
