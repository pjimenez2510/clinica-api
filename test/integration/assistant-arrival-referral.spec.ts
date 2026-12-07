import { describe, expect, it } from 'vitest';

import { PrismaArrivalReferralReader } from '../../src/modules/encounter/infrastructure/prisma-arrival-referral.reader';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * AS-536 contra PostgreSQL: la atención → su cita → la referencia de la
 * llegada (AG-201). El lector da el origen y el motivo, y nada de la hoja.
 */
describe('la referencia de la llegada para el asistente (AS-536)', () => {
  const db = useDatabase();

  async function encounterFromArrival(referred: boolean) {
    const prisma = db();
    const site = await createSite(prisma);
    const practitioner = await createPractitioner(prisma);
    const patient = await createPatient(prisma);
    const author = await createUser(prisma);
    const now = new Date();
    const entry = await prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        siteId: site.id,
        practitionerId: practitioner.id,
        patientId: patient.id,
        startsAt: now,
        endsAt: new Date(now.getTime() + 20 * 60_000),
        bookingChannel: 'WALK_IN',
        blocksCalendar: false,
        walkInAt: now,
      },
    });
    if (referred) {
      const referral = await prisma.arrivalReferral.create({
        data: {
          agendaEntryId: entry.id,
          origin: 'Centro de Salud Tipo C',
          reason: 'Valoración por cardiología',
          recordedById: author.id,
          recordedAt: now,
        },
      });
      const pdf = Buffer.from('%PDF-1.7\n%%EOF\n');
      await prisma.arrivalReferralAttachment.create({
        data: {
          referralId: referral.id,
          mimeType: 'application/pdf',
          bytes: pdf,
          byteSize: pdf.length,
          sha256: 'a'.repeat(64),
          uploadedById: author.id,
          uploadedAt: now,
        },
      });
    }
    const encounter = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
      agendaEntryId: entry.id,
    });
    return {
      reader: new PrismaArrivalReferralReader(
        prisma as unknown as PrismaService,
      ),
      encounterId: encounter.id,
    };
  }

  it('AS-536 lee el origen y el motivo de la llegada de la que nació la atención, y nada de la hoja', async () => {
    const { reader, encounterId } = await encounterFromArrival(true);

    const referral = await reader.referralOfEncounter(encounterId);

    expect(referral).toEqual({
      origin: 'Centro de Salud Tipo C',
      reason: 'Valoración por cardiología',
    });
  });

  it('AS-536 una atención de una llegada sin referencia no tiene referencia', async () => {
    const { reader, encounterId } = await encounterFromArrival(false);

    expect(await reader.referralOfEncounter(encounterId)).toBeNull();
  });
});
