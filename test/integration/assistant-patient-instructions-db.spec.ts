import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * E22. What the database guarantees about the patient's sheet, against
 * PostgreSQL: one per attention, every earlier version kept, a delivery whole
 * or absent, and never deleted. Each refusal with its positive control.
 */
const db = useDatabase();

async function aSheet(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  const at = new Date();
  const sheet = await prisma.patientInstructions.create({
    data: {
      encounterId: encounter.id,
      condition: 'Tiene una infección de la garganta.',
      editedById: practitioner.userId,
      editedAt: at,
    },
  });
  return { encounter, sheet, userId: practitioner.userId, at };
}

const later = (at: Date, seconds: number) =>
  new Date(at.getTime() + seconds * 1000);

describe('E22 the patient sheet in the database', () => {
  it('AS-405: one sheet per attention (a second one for another attention is admitted)', async () => {
    const { encounter, userId } = await aSheet(db());
    const other = await aSheet(db());

    expect(other.sheet.encounterId).not.toBe(encounter.id);
    await expect(
      db().patientInstructions.create({
        data: { encounterId: encounter.id, editedById: userId, editedAt: new Date() }, // prettier-ignore
      }),
    ).rejects.toThrow(
      /Unique constraint|patient_instructions_encounter_id_key/,
    );
  });

  it('AS-408: an edit keeps the version before it in record_version, by its attention', async () => {
    const { encounter, sheet, userId, at } = await aSheet(db());

    await db().patientInstructions.update({
      where: { id: sheet.id },
      data: {
        condition: 'Tiene una gripe.',
        revision: 2,
        editedById: userId,
        editedAt: later(at, 1),
      },
    });

    const versions = await db().recordVersion.findMany({
      where: { resourceType: 'patient_instructions', resourceId: encounter.id },
    });
    expect(versions).toHaveLength(1);
    expect(versions[0]?.data).toMatchObject({
      condition: 'Tiene una infección de la garganta.',
      revision: 1,
    });
  });

  it('AS-408: an edit without a new stamp is refused (positive control: a stamped one passes)', async () => {
    const { sheet, userId, at } = await aSheet(db());

    await expect(
      db().patientInstructions.update({
        where: { id: sheet.id },
        data: { avoid: 'No tome alcohol.', editedById: userId, editedAt: later(at, 1) }, // prettier-ignore
      }),
    ).resolves.toMatchObject({ avoid: 'No tome alcohol.' });
    await expect(
      db().patientInstructions.update({
        where: { id: sheet.id },
        data: { avoid: 'Nada.' },
      }),
    ).rejects.toThrow(/record_version_change_is_stamped/);
  });

  it('AS-408: a section over 2000 characters is refused (2000 passes)', async () => {
    const { sheet, userId, at } = await aSheet(db());

    await expect(
      db().patientInstructions.update({
        where: { id: sheet.id },
        data: { returnWhen: 'a'.repeat(2000), editedById: userId, editedAt: later(at, 1) }, // prettier-ignore
      }),
    ).resolves.toBeDefined();
    await expect(
      db().patientInstructions.update({
        where: { id: sheet.id },
        data: { returnWhen: 'a'.repeat(2001), editedById: userId, editedAt: later(at, 2) }, // prettier-ignore
      }),
    ).rejects.toThrow(/patient_instructions_sections_bounded/);
  });

  it('AS-410: a delivery is whole — the sheet, who and when — or absent', async () => {
    const { sheet, userId, at } = await aSheet(db());

    await expect(
      db().patientInstructions.update({
        where: { id: sheet.id },
        data: {
          delivered: { condition: 'Tiene una infección de la garganta.' },
          deliveredById: userId,
          deliveredAt: later(at, 1),
          editedById: userId,
          editedAt: later(at, 1),
        },
      }),
    ).resolves.toMatchObject({ deliveredById: userId });
    await expect(
      db().patientInstructions.update({
        where: { id: sheet.id },
        data: { deliveredById: null, editedById: userId, editedAt: later(at, 2) }, // prettier-ignore
      }),
    ).rejects.toThrow(/patient_instructions_delivery_whole/);
  });

  it('AS-410: the sheet is never deleted (positive control: it exists to be deleted)', async () => {
    const { sheet } = await aSheet(db());

    await expect(
      db().patientInstructions.findUnique({ where: { id: sheet.id } }),
    ).resolves.not.toBeNull();
    await expect(
      db().patientInstructions.delete({ where: { id: sheet.id } }),
    ).rejects.toThrow(/patient_instructions_is_kept/);
  });
});
