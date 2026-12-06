import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaPrescriptionRepository } from '../../src/modules/prescription/infrastructure/prisma-prescription.repository';
import { writeItem } from '../../src/modules/prescription/domain/written-item';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import { revisionNow } from './setup/read-revision';
import { auditBy, refuseAuditRowsOf } from './setup/write-audit';
import {
  createDiagnosis,
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  giveSiteACity,
} from './setup/fixtures';

/**
 * EN-319 (D-361 §5). The trail row of every prescription write is inserted in
 * the write's own transaction: if PostgreSQL refuses the row, the receta does
 * not change. Each path is shown twice through the SAME call — refused under
 * a test trigger, and accepted once the trigger is gone (positive control).
 */
const db = useDatabase();
const owner = useOwnerDatabase();
const TYPE = 'prescription';

const repositoryOf = (prisma: PrismaClient) =>
  new PrismaPrescriptionRepository(prisma as unknown as PrismaService);

/** An off-formulary line: no CNMB concept needed to show the trail. */
const aLine = () =>
  writeItem({
    conceptId: null,
    genericName: 'Amoxicilina',
    dosageForm: 'CAPSULE',
    concentration: '500 mg',
    routeCode: 'ORAL',
    quantity: 20,
    doseAmount: 1,
    doseUnit: 'CAPSULE',
    frequency: 'EVERY_8_HOURS',
    frequencyText: null,
    durationDays: 7,
    instructions: null,
    offFormularyJustification: null,
  });

/** An open attention with a diagnosis, and its prescriber's account. */
async function aScene(prisma: PrismaClient) {
  // PR-021, PR-138 (D-442). A site with a city: the draft could be issued.
  const site = await giveSiteACity(prisma, (await createSite(prisma)).id);
  // PR-040, PR-138. Somebody who could issue the draft a correction opens.
  const practitioner = await prisma.practitioner.update({
    where: { id: (await createPractitioner(prisma)).id },
    data: { emergencyContactPhone: '0991234567' },
  });
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  await createDiagnosis(prisma, encounter.id, 'J02.9');
  return { encounter, practitioner, userId: practitioner.userId };
}

type Scene = Awaited<ReturnType<typeof aScene>>;

const draftOf = (scene: Scene) => ({
  encounterId: scene.encounter.id,
  prescriberId: scene.practitioner.id,
  warningSigns: 'Fiebre mayor de 39 °C',
  nonPharmacologicalAdvice: 'Abundantes líquidos',
  items: [aLine()],
  sites: 'all' as const,
  audit: auditBy(scene.userId, TYPE, 'CREATE'),
});

let codes = 0;
const issuePlan = () => ({
  issuedAt: new Date(),
  // `verification_code` is a varchar(16): sixteen hex digits, as issued.
  verificationCode: (++codes).toString(16).toUpperCase().padStart(16, '0'),
  // PR-136. The issue keeps what the receta said of the allergies.
  allergiesAtIssue: { allergies: [], noKnownAllergies: null },
});

const statusOf = async (prisma: PrismaClient, id: string) =>
  (await prisma.prescription.findUniqueOrThrow({ where: { id }, select: { status: true } })).status; // prettier-ignore

const trailOf = (prisma: PrismaClient, id: string) =>
  prisma.accessAudit.findMany({
    where: { resourceType: TYPE, resourceId: id },
    orderBy: { id: 'asc' },
    select: { action: true, userId: true },
  });

describe('EN-319 la fila de bitácora de una receta va en la transacción de la escritura', () => {
  it('EN-319 componer: rechazada la fila, la receta no existe; sin el rechazo, quedan la receta y su CREATE', async () => {
    const prisma = db();
    const scene = await aScene(prisma);
    const repository = repositoryOf(prisma);

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(repository.create(draftOf(scene))).rejects.toThrow(
        /access_audit row refused/,
      );
      await expect(prisma.prescription.count()).resolves.toBe(0);
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada, con la bitácora abierta.
    const draft = await repository.create(draftOf(scene));
    await expect(prisma.prescription.count()).resolves.toBe(1);
    await expect(trailOf(prisma, draft.id)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
    ]);
  });

  it('EN-319 reescribir, descartar, recuperar y emitir: rechazada la fila, el borrador sigue como estaba; sin el rechazo, cambia', async () => {
    const prisma = db();
    const scene = await aScene(prisma);
    const repository = repositoryOf(prisma);
    const { id } = await repository.create(draftOf(scene));
    const update = auditBy(scene.userId, TYPE, 'UPDATE');
    const query = { prescriptionId: id, sites: 'all' as const };
    const mine = { ...query, prescriberId: scene.practitioner.id };

    const rewrite = async () =>
      repository.rewriteDraft({ ...mine, revision: await revisionNow(prisma, 'prescription', id), warningSigns: 'Dolor de pecho', nonPharmacologicalAdvice: null, items: [aLine()], audit: update }); // prettier-ignore
    const discard = () =>
      repository.discard({ ...mine, audit: update }, { discardedAt: new Date(), discardedById: scene.userId, discardReason: null }, () => undefined); // prettier-ignore
    const restore = () => repository.restore({ ...mine, audit: update });
    const issue = () =>
      repository.issue({ ...query, audit: update }, issuePlan);

    // Reescribir.
    let allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(rewrite()).rejects.toThrow(/access_audit row refused/);
      const kept = await prisma.prescription.findUniqueOrThrow({ where: { id } }); // prettier-ignore
      expect(kept.warningSigns).toBe('Fiebre mayor de 39 °C');
    } finally {
      await allow();
    }
    await rewrite();
    expect((await prisma.prescription.findUniqueOrThrow({ where: { id } })).warningSigns).toBe('Dolor de pecho'); // prettier-ignore

    // Descartar.
    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(discard()).rejects.toThrow(/access_audit row refused/);
      expect(await statusOf(prisma, id)).toBe('DRAFT');
    } finally {
      await allow();
    }
    await discard();
    expect(await statusOf(prisma, id)).toBe('DISCARDED');

    // Recuperar.
    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(restore()).rejects.toThrow(/access_audit row refused/);
      expect(await statusOf(prisma, id)).toBe('DISCARDED');
    } finally {
      await allow();
    }
    await restore();
    expect(await statusOf(prisma, id)).toBe('DRAFT');

    // Emitir.
    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(issue()).rejects.toThrow(/access_audit row refused/);
      const kept = await prisma.prescription.findUniqueOrThrow({ where: { id } }); // prettier-ignore
      expect([kept.status, kept.issuedAt]).toEqual(['DRAFT', null]);
    } finally {
      await allow();
    }
    await issue();
    expect(await statusOf(prisma, id)).toBe('ACTIVE');

    // Una fila por cada escritura que quedó, y ninguna por las rechazadas.
    await expect(trailOf(prisma, id)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
    ]);
  });

  it('EN-319 anular y corregir: rechazada la fila, la receta sigue vigente y no nace borrador; sin el rechazo, quedan las dos filas de la corrección', async () => {
    const prisma = db();
    const scene = await aScene(prisma);
    const repository = repositoryOf(prisma);
    const update = auditBy(scene.userId, TYPE, 'UPDATE');
    const issued = async () => {
      const { id } = await repository.create(draftOf(scene));
      await repository.issue({ prescriptionId: id, sites: 'all', audit: update }, issuePlan); // prettier-ignore
      return id;
    };
    const plan = () => ({ cancelledAt: new Date(), cancelledById: scene.userId, cancelReason: 'Pérdida' }); // prettier-ignore
    const toCancel = await issued();
    const toCorrect = await issued();
    const cancel = () =>
      repository.cancel({ prescriptionId: toCancel, sites: 'all', audit: update }, plan(), () => undefined); // prettier-ignore
    const correct = () =>
      repository.correct({ prescriptionId: toCorrect, prescriberId: scene.practitioner.id, sites: 'all', cancel: plan(), audit: { annulment: update, draft: auditBy(scene.userId, TYPE, 'CREATE') } }); // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(cancel()).rejects.toThrow(/access_audit row refused/);
      await expect(correct()).rejects.toThrow(/access_audit row refused/);
      expect(await statusOf(prisma, toCancel)).toBe('ACTIVE');
      expect(await statusOf(prisma, toCorrect)).toBe('ACTIVE');
      await expect(prisma.prescription.count()).resolves.toBe(2);
    } finally {
      await allow();
    }

    // Control positivo: las mismas llamadas.
    await cancel();
    const { draft } = await correct();
    expect(await statusOf(prisma, toCancel)).toBe('CANCELLED');
    expect(await statusOf(prisma, toCorrect)).toBe('CANCELLED');
    expect(await statusOf(prisma, draft.id)).toBe('DRAFT');
    await expect(trailOf(prisma, toCancel)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
    ]);
    // La corrección: la anulación de la vieja y el nacimiento del borrador.
    expect((await trailOf(prisma, toCorrect)).at(-1)).toEqual({ action: 'UPDATE', userId: scene.userId }); // prettier-ignore
    await expect(trailOf(prisma, draft.id)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
    ]);
  });
});
