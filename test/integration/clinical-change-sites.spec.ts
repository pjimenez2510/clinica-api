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

  const bySiteOf = (places: { siteId: string; encounterIds: string[] }[]) =>
    [...places].sort((a, b) => a.siteId.localeCompare(b.siteId));

  it('EN-285, EN-336: la orden, su informe y el certificado, con la atención que los emitió', async () => {
    const patientId = (await createPatient(prisma)).id;
    const encounter = await createEncounter(prisma, { siteId: siteB, practitionerId, patientId }); // prettier-ignore
    const order = await prisma.serviceOrder.create({
      data: { encounterId: encounter.id, siteId: siteB, orderedById: practitionerId, category: 'LABORATORY', status: 'ISSUED' }, // prettier-ignore
    });
    const report = await prisma.diagnosticReport.create({
      data: { serviceOrderId: order.id, status: 'FINAL', issuedAt: new Date(), recordedById: (await prisma.user.findFirstOrThrow()).id }, // prettier-ignore
    });
    const certificate = await prisma.medicalCertificate.create({
      data: { encounterId: encounter.id, patientId, issuedById: practitionerId, type: 'ATTENDANCE', siteId: siteB, verificationCode: `C-${encounter.id.slice(-12)}` }, // prettier-ignore
    });

    const place = [{ siteId: siteB, encounterIds: [encounter.id] }];
    expect(await sites.placesOf('order', order.id)).toEqual(place);
    expect(await sites.placesOf('report', report.id)).toEqual(place);
    expect(await sites.placesOf('certificate', certificate.id)).toEqual(place);
    // Control: the report of another order says nothing for this one.
    expect(await sites.placesOf('report', order.id)).toEqual([]);
  });

  it('EN-336: la atención de una sede sale por la fila de la base, aunque el identificador llegue en mayúsculas', async () => {
    const patientId = (await createPatient(prisma)).id;
    const encounter = await createEncounter(prisma, { siteId: siteA, practitionerId, patientId }); // prettier-ignore
    expect(
      await sites.placesOf('encounter', encounter.id.toUpperCase()),
    ).toEqual([{ siteId: siteA, encounterIds: [encounter.id] }]);
  });

  it('EN-336: la atención con alta dada hoy cuenta; la terminada otro día no (control: la misma, abierta)', async () => {
    const patientId = (await createPatient(prisma)).id;
    const older = await createEncounter(prisma, { siteId: siteA, practitionerId, patientId }); // prettier-ignore
    expect(await sites.placesOf('patient', patientId)).toEqual([
      { siteId: siteA, encounterIds: [older.id] },
    ]);
    // Started on another day and finished then: no screen holds it today.
    const closer = await prisma.user.findFirstOrThrow();
    const endedAt = new Date(older.startedAt.getTime() + 30 * MINUTE_MS);
    await prisma.encounter.update({
      where: { id: older.id },
      data: { status: 'COMPLETED', dischargeCondition: 'ALIVE', endedAt, closedAt: endedAt, closedByUserId: closer.id }, // prettier-ignore
    });
    expect(await sites.placesOf('patient', patientId)).toEqual([]);

    const today = await createEncounter(prisma, { siteId: siteB, practitionerId, patientId, startedAt: new Date(Date.now() - 30 * MINUTE_MS) }); // prettier-ignore
    await prisma.encounter.update({
      where: { id: today.id },
      data: {
        status: 'DISCHARGED',
        dischargeCondition: 'ALIVE',
        endedAt: new Date(),
      },
    });
    expect(await sites.placesOf('patient', patientId)).toEqual([
      { siteId: siteB, encounterIds: [today.id] },
    ]);
  });

  it('EN-336: con la ficha unificada, cada atención abierta de la sede —la de la absorbida también—, una por una', async () => {
    const survivor = (await createPatient(prisma)).id;
    const absorbed = (await createPatient(prisma)).id;
    const other = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, other, siteA);
    const own = await createEncounter(prisma, { siteId: siteA, practitionerId, patientId: survivor }); // prettier-ignore
    const inherited = await createEncounter(prisma, { siteId: siteA, practitionerId: other, patientId: absorbed }); // prettier-ignore

    // Control: before the merge the survivor's change reaches only its own.
    expect(await sites.placesOf('patient', survivor)).toEqual([
      { siteId: siteA, encounterIds: [own.id] },
    ]);
    await prisma.patient.update({
      where: { id: absorbed },
      data: { mergedIntoId: survivor, mergedAt: new Date() },
    });
    expect(await sites.placesOf('patient', survivor)).toEqual([
      { siteId: siteA, encounterIds: [own.id, inherited.id].sort() },
    ]);
  });

  it('EN-336: unir o deshacer la unión hoy avisa también a la atención de la otra ficha (control: sin unión, no)', async () => {
    const survivor = (await createPatient(prisma)).id;
    const absorbed = (await createPatient(prisma)).id;
    const held = await createEncounter(prisma, { siteId: siteB, practitionerId, patientId: survivor }); // prettier-ignore
    const author = await prisma.user.findFirstOrThrow();

    // Control: two people who were never joined do not hear each other.
    expect(await sites.placesOf('patient', absorbed)).toEqual([]);

    // The merge and undo routes announce the ABSORBED chart (`:id`).
    const merge = await prisma.patientMerge.create({
      data: { event: 'MERGE', sourcePatientId: absorbed, targetPatientId: survivor, performedBy: author.id, sourceSnapshot: {} }, // prettier-ignore
    });
    await prisma.patient.update({
      where: { id: absorbed },
      data: { mergedIntoId: survivor, mergedAt: new Date() },
    });
    expect(await sites.placesOf('patient', absorbed)).toEqual([
      { siteId: siteB, encounterIds: [held.id] },
    ]);

    await prisma.patientMerge.create({
      data: { event: 'UNDO', undoesMergeId: merge.id, sourcePatientId: absorbed, targetPatientId: survivor, performedBy: author.id }, // prettier-ignore
    });
    await prisma.patient.update({
      where: { id: absorbed },
      data: { mergedIntoId: null, mergedAt: null },
    });
    // The survivor's screen was showing the absorbed chart's data: it rereads.
    expect(bySiteOf(await sites.placesOf('patient', absorbed))).toEqual([
      { siteId: siteB, encounterIds: [held.id] },
    ]);
  });
});
