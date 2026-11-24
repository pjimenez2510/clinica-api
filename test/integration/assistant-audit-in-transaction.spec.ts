import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaListeningStore } from '../../src/modules/assistant/infrastructure/prisma-listening.store';
import { PrismaPatientInstructionsStore } from '../../src/modules/assistant/infrastructure/prisma-patient-instructions.store';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { auditBy, refuseAuditRowsOf } from './setup/write-audit';

/**
 * AS-620 (D-369 §4). Saving or handing over the patient's sheet, and deleting
 * the lines of a cancelled listening, write their trail row in their own
 * transaction: with the row refused by a test trigger nothing changes, and
 * the SAME call with the trigger gone leaves the write and its row (positive
 * control).
 */
const db = useDatabase();

async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  return { encounter, userId: practitioner.userId };
}

const trailOf = (prisma: PrismaClient, type: string, id: string) =>
  prisma.accessAudit.findMany({
    where: { resourceType: type, resourceId: id },
    orderBy: { id: 'asc' },
    select: { action: true, userId: true },
  });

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

const TEXT = {
  condition: 'Tiene una infección de garganta.',
  avoid: 'No comparta vasos.',
  warningSigns: 'Fiebre que no baja.',
  returnWhen: 'En una semana.',
};

describe('AS-620 la hoja de indicaciones y el borrado de la escucha escriben su fila en su transacción', () => {
  it('AS-620 guardar y volver a guardar la hoja: rechazada la fila, la hoja sigue como estaba; sin el rechazo, cambia con su UPDATE', async () => {
    const prisma = db();
    const TYPE = 'patient_instructions';
    const { encounter, userId } = await anAttention(prisma);
    const store = new PrismaPatientInstructionsStore(prisma as unknown as PrismaService); // prettier-ignore
    const save = (revision: number, avoid: string) =>
      store.save({ encounterId: encounter.id, revision, text: { ...TEXT, avoid }, delivered: null, by: userId, at: new Date(), audit: auditBy(userId, TYPE, 'UPDATE') }); // prettier-ignore

    // La primera vez.
    await refused(prisma, TYPE, () => save(0, TEXT.avoid));
    await expect(prisma.patientInstructions.count()).resolves.toBe(0);
    const first = await save(0, TEXT.avoid);
    expect(first?.revision).toBe(1);

    // Sobre la guardada.
    await refused(prisma, TYPE, () => save(1, 'Otra cosa.'));
    expect((await store.stored(encounter.id))?.text.avoid).toBe(TEXT.avoid);
    await save(1, 'Otra cosa.');
    expect((await store.stored(encounter.id))?.text.avoid).toBe('Otra cosa.');

    await expect(trailOf(prisma, TYPE, encounter.id)).resolves.toEqual([
      { action: 'UPDATE', userId },
      { action: 'UPDATE', userId },
    ]);
  });

  it('AS-620 borrar las líneas de una escucha cancelada: rechazada la fila, las líneas siguen; sin el rechazo, se van con su DELETE', async () => {
    const prisma = db();
    const TYPE = 'assistant_preparation_listening';
    const { encounter, userId } = await anAttention(prisma);
    const store = new PrismaListeningStore(prisma as unknown as PrismaService, 'PREPARATION'); // prettier-ignore
    await prisma.transcriptSegment.createMany({
      data: [0, 4_000].map((startMs) => ({
        encounterId: encounter.id,
        scope: 'PREPARATION',
        startMs,
        endMs: startMs + 3_000,
        text: 'Presión ciento veinte sobre ochenta',
        createdAt: new Date(),
      })),
    });
    const lines = () => prisma.transcriptSegment.count({ where: { encounterId: encounter.id } }); // prettier-ignore
    const forget = () =>
      store.forget(encounter.id, 4_000, auditBy(userId, TYPE, 'DELETE'));

    await refused(prisma, TYPE, forget);
    await expect(lines()).resolves.toBe(2);

    // Control positivo: la misma llamada borra la línea de la corrida cancelada.
    await expect(forget()).resolves.toBe(1);
    await expect(lines()).resolves.toBe(1);
    await expect(trailOf(prisma, TYPE, encounter.id)).resolves.toEqual([
      { action: 'DELETE', userId },
    ]);
  });
});
