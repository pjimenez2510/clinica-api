import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import type { CertificatePlan } from '../../src/modules/certificates/domain/certificate.repository';
import { PrismaCertificateRepository } from '../../src/modules/certificates/infrastructure/prisma-certificate.repository';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import { auditBy, refuseAuditRowsOf } from './setup/write-audit';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * EN-319 (D-361 §5). The trail row of issuing, annulling and correcting a
 * certificate is inserted in the write's own transaction: if PostgreSQL
 * refuses the row, the certificate is not issued, not annulled, not
 * replaced. Each path refused under a test trigger, then accepted through
 * the SAME call once the trigger is gone (positive control). The reads
 * (`READ` of form 117 and of the list) keep the fail-open recorder.
 */
const db = useDatabase();
const owner = useOwnerDatabase();
const TYPE = 'certificate';

async function aScene(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  const user = await createUser(prisma);
  return { encounter, practitionerId: practitioner.id, userId: user.id };
}

let codes = 0;
/** An attendance certificate, the plan the service's `decide` would return. */
const attendance = (practitionerId: string) => (): CertificatePlan => ({
  type: 'ATTENDANCE',
  rest: null,
  includeDiagnosis: false,
  contingencyType: null,
  maternity: null,
  backdatingReason: null,
  issuedByOtherReason: null,
  issuedById: practitionerId,
  issuedAt: new Date(),
  verificationCode: `EN319-${String(++codes).padStart(8, '0')}`,
});

const trailOf = (prisma: PrismaClient, id: string) =>
  prisma.accessAudit.findMany({
    where: { resourceType: TYPE, resourceId: id },
    orderBy: { id: 'asc' },
    select: { action: true, userId: true },
  });

describe('EN-319 la fila de bitácora de un certificado va en la transacción de la escritura', () => {
  it('EN-319 emitir: rechazada la fila, no hay certificado ni número gastado; sin el rechazo, quedan el certificado y su CREATE', async () => {
    const prisma = db();
    const scene = await aScene(prisma);
    const repository = new PrismaCertificateRepository(prisma as unknown as PrismaService); // prettier-ignore
    const issue = () =>
      repository.issue({ encounterId: scene.encounter.id, sites: 'all', audit: auditBy(scene.userId, TYPE, 'CREATE') }, attendance(scene.practitionerId)); // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(issue()).rejects.toThrow(/access_audit row refused/);
      await expect(prisma.medicalCertificate.count()).resolves.toBe(0);
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada. El número que el intento no usó
    // vuelve con el rollback (CER-009): es el 1.
    const issued = await issue();
    expect(issued.number).toBe(1);
    await expect(trailOf(prisma, issued.id)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
    ]);
  });

  it('EN-319 anular y corregir: rechazada la fila, el certificado sigue vigente y no nace otro; sin el rechazo, quedan la anulación y el nuevo con sus filas', async () => {
    const prisma = db();
    const scene = await aScene(prisma);
    const repository = new PrismaCertificateRepository(prisma as unknown as PrismaService); // prettier-ignore
    const issue = () =>
      repository.issue({ encounterId: scene.encounter.id, sites: 'all', audit: auditBy(scene.userId, TYPE, 'CREATE') }, attendance(scene.practitionerId)); // prettier-ignore
    const toRevoke = await issue();
    const toCorrect = await issue();
    const plan = () => ({ revokedAt: new Date(), revokedById: scene.userId, reason: 'Tipo equivocado' }); // prettier-ignore
    const update = auditBy(scene.userId, TYPE, 'UPDATE');
    const revoke = () =>
      repository.revoke({ certificateId: toRevoke.id, sites: 'all', audit: update }, plan(), () => undefined); // prettier-ignore
    const correct = () =>
      repository.correct({ certificateId: toCorrect.id, sites: 'all', audit: { revoked: update, issued: auditBy(scene.userId, TYPE, 'CREATE') } }, plan(), () => undefined, attendance(scene.practitionerId)); // prettier-ignore
    const revokedAt = async (id: string) =>
      (await prisma.medicalCertificate.findUniqueOrThrow({ where: { id } })).revokedAt; // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(revoke()).rejects.toThrow(/access_audit row refused/);
      await expect(correct()).rejects.toThrow(/access_audit row refused/);
      expect(await revokedAt(toRevoke.id)).toBeNull();
      expect(await revokedAt(toCorrect.id)).toBeNull();
      await expect(prisma.medicalCertificate.count()).resolves.toBe(2);
    } finally {
      await allow();
    }

    // Control positivo: las mismas llamadas.
    await revoke();
    const { issued } = await correct();
    expect(await revokedAt(toRevoke.id)).toBeInstanceOf(Date);
    expect(await revokedAt(toCorrect.id)).toBeInstanceOf(Date);
    await expect(trailOf(prisma, toRevoke.id)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
    ]);
    await expect(trailOf(prisma, toCorrect.id)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
      { action: 'UPDATE', userId: scene.userId },
    ]);
    await expect(trailOf(prisma, issued.id)).resolves.toEqual([
      { action: 'CREATE', userId: scene.userId },
    ]);
  });
});
