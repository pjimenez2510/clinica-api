import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../src/shared/domain/clinic-time';
import { PrismaClinicalChangeSites } from '../../src/shared/infrastructure/clinical/prisma-clinical-change-sites';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createIssuedPrescription,
  createPatient,
  createPractitioner,
  createSite,
  linkPractitionerToSite,
} from './setup/fixtures';

/**
 * EN-285, EN-286. Where a clinical change is said, read from the database
 * after the write. Every «not here» has its positive control: the same
 * person, another row that does count.
 */
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

describe('las sedes donde se anuncia un cambio clínico', () => {
  const db = useDatabase();
  let prisma: PrismaClient;
  let sites: PrismaClinicalChangeSites;
  let siteA: string;
  let siteB: string;
  let practitionerId: string;
  let booked = 0;

  beforeEach(async () => {
    prisma = db();
    sites = new PrismaClinicalChangeSites(prisma as unknown as PrismaService);
    siteA = (await createSite(prisma, 'Sede Norte')).id;
    siteB = (await createSite(prisma, 'Sede Sur')).id;
    practitionerId = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, practitionerId, siteA);
    await linkPractitionerToSite(prisma, practitionerId, siteB);
  });

  /** An appointment `daysFromToday` away, at 08:00 + n hours of that day. */
  async function appointment(
    siteId: string,
    patientId: string,
    daysFromToday: number,
    status: 'BOOKED' | 'CANCELLED' | 'NO_SHOW' = 'BOOKED',
  ) {
    booked += 1;
    const today = clinicalDayBounds(clinicalDateOf(new Date())).startsAt;
    const startsAt = new Date(
      today.getTime() + daysFromToday * DAY_MS + (8 + booked) * 60 * MINUTE_MS,
    );
    return prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        siteId,
        practitionerId,
        patientId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 20 * MINUTE_MS),
        status,
        bookingChannel: 'PHONE',
        // A cancelled one frees its slot (`releasedAt`), as reception leaves it.
        ...(status === 'CANCELLED' ? { releasedAt: new Date() } : {}),
      },
    });
  }

  it('EN-285, EN-336: la sede de la atención y la de su receta, con esa atención; nada para un identificador que no existe', async () => {
    const patientId = (await createPatient(prisma)).id;
    const encounter = await createEncounter(prisma, { siteId: siteB, practitionerId, patientId }); // prettier-ignore
    const prescription = await createIssuedPrescription(prisma, {
      siteId: siteB,
      prescriberId: practitionerId,
      encounterId: encounter.id,
      items: {
        create: [
          { genericName: 'Paracetamol', concentration: '500 mg', doseText: '1 tableta', frequencyText: 'Cada 8 horas', durationDays: 3, offFormulary: true }, // prettier-ignore
        ],
      },
    });

    const place = [{ siteId: siteB, encounterIds: [encounter.id] }];
    expect(await sites.placesOf('encounter', encounter.id)).toEqual(place);
    expect(await sites.placesOf('prescription', prescription.id)).toEqual(place); // prettier-ignore
    for (const subject of [
      'encounter',
      'prescription',
      'order',
      'certificate',
    ] as const) {
      expect(await sites.placesOf(subject, patientId)).toEqual([]);
    }
  });

  it('EN-286, EN-336: la ficha, donde la persona está hoy —atención abierta o retenida, con ella; cita de hoy, sin atención— y en ninguna otra sede', async () => {
    const patientId = (await createPatient(prisma)).id;
    const held = await createEncounter(prisma, { siteId: siteA, practitionerId, patientId }); // prettier-ignore
    const holder = await prisma.user.findFirstOrThrow();
    await prisma.encounter.update({
      where: { id: held.id },
      data: { status: 'ON_HOLD', holdReason: 'Va al laboratorio', heldById: holder.id, heldAt: new Date() }, // prettier-ignore
    });

    // At B nothing counts: yesterday's appointment, tomorrow's, and today's
    // cancelled one and missed one.
    await appointment(siteB, patientId, -1);
    await appointment(siteB, patientId, 1);
    await appointment(siteB, patientId, 0, 'CANCELLED');
    await appointment(siteB, patientId, 0, 'NO_SHOW');

    expect(await sites.placesOf('patient', patientId)).toEqual([
      { siteId: siteA, encounterIds: [held.id] },
    ]);

    // Control positivo: an appointment of today at B counts, with no attention.
    await appointment(siteB, patientId, 0);
    const bySite = (await sites.placesOf('patient', patientId)).sort((a, b) =>
      a.siteId.localeCompare(b.siteId),
    );
    expect(bySite).toEqual(
      [
        { siteId: siteA, encounterIds: [held.id] },
        { siteId: siteB, encounterIds: [] },
      ].sort((a, b) => a.siteId.localeCompare(b.siteId)),
    );
  });

  it('EN-286: una atención terminada no cuenta (control: la misma, abierta, sí)', async () => {
    const patientId = (await createPatient(prisma)).id;
    const encounter = await createEncounter(prisma, { siteId: siteA, practitionerId, patientId }); // prettier-ignore
    expect(await sites.placesOf('patient', patientId)).toEqual([
      { siteId: siteA, encounterIds: [encounter.id] },
    ]);

    const annuller = await prisma.user.findFirstOrThrow();
    const endedAt = new Date();
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: { status: 'ENTERED_IN_ERROR', endedAt, enteredInErrorById: annuller.id, enteredInErrorAt: endedAt }, // prettier-ignore
    });
    expect(await sites.placesOf('patient', patientId)).toEqual([]);
  });
});
