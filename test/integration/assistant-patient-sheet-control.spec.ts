import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaPatientInstructionsStore } from '../../src/modules/patient-instructions/infrastructure/prisma-patient-instructions.store';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * AS-574 (D-324 b, D-334). The next appointment the patient's sheet takes its
 * date from, against PostgreSQL: the first booked or confirmed one, not
 * released, after now, at the site and with the practitioner of the
 * attention, never its own nor one booked before it started. Each one left
 * out beside the one taken, which is the positive control.
 */
const db = useDatabase();

const DAY_MS = 24 * 60 * 60_000;

async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const now = new Date();
  const own = await prisma.agendaEntry.create({
    data: {
      kind: 'APPOINTMENT',
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
      // Its own appointment, booked ahead: never the control.
      startsAt: new Date(now.getTime() + 1 * DAY_MS),
      endsAt: new Date(now.getTime() + 1 * DAY_MS + 20 * 60_000),
      bookingChannel: 'PHONE',
    },
  });
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
    agendaEntryId: own.id,
    startedAt: new Date(now.getTime() - 60 * 60_000),
  });
  type Over = Partial<{
    siteId: string;
    practitionerId: string;
    patientId: string;
    status: 'BOOKED' | 'CONFIRMED' | 'CANCELLED' | 'NO_SHOW';
    releasedAt: Date;
    createdAt: Date;
    blocksCalendar: boolean;
    overbookingAuthorisedById: string;
    overbookingReason: string;
  }>;
  const book = (days: number, over: Over = {}) =>
    prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        siteId: site.id,
        practitionerId: practitioner.id,
        patientId: patient.id,
        startsAt: new Date(now.getTime() + days * DAY_MS),
        endsAt: new Date(now.getTime() + days * DAY_MS + 20 * 60_000),
        bookingChannel: 'PHONE',
        ...over,
      },
    });
  const store = new PrismaPatientInstructionsStore(prisma as unknown as PrismaService); // prettier-ignore
  return { site, practitioner, patient, encounter, own, book, store, now };
}

function mergeInto(
  prisma: PrismaClient,
  absorbedId: string,
  survivorId: string,
  at: Date,
) {
  return prisma.patient.update({
    where: { id: absorbedId },
    data: { mergedIntoId: survivorId, mergedAt: at },
  });
}

/** PA-055. Another person who also has two charts: a scope too wide takes hers. */
async function anotherMergedPerson(prisma: PrismaClient, at: Date) {
  const survivor = await createPatient(prisma);
  const absorbed = await createPatient(prisma);
  await mergeInto(prisma, absorbed.id, survivor.id, at);
  return { survivor, absorbed };
}

describe('AS-574 the booked control appointment of the patient’s sheet', () => {
  it('AS-574 takes the first booked one after now at the site and with the practitioner, not its own', async () => {
    const { encounter, book, store, now } = await anAttention(db());
    const later = await book(20);
    const first = await book(10, { status: 'CONFIRMED' });

    expect(later.startsAt.getTime()).toBeGreaterThan(first.startsAt.getTime());
    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(first.startsAt); // prettier-ignore
  });

  it('AS-574 none when the only one ahead is the attention’s own (control: one more is taken)', async () => {
    const { encounter, book, store, now } = await anAttention(db());

    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
    const control = await book(15);
    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
  });

  it('AS-574 leaves out a cancelled or a no-show one, released or not, and a released booked one (control: the booked one after them is taken)', async () => {
    const { encounter, book, store, now } = await anAttention(db());
    await book(2, { status: 'CANCELLED' });
    await book(3, { status: 'NO_SHOW' });
    await book(4, { status: 'BOOKED', releasedAt: now });
    await book(5, { status: 'CANCELLED', releasedAt: now });
    const control = await book(12);

    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
  });

  it('AS-574 leaves out one with another practitioner or at another site (control: the same one is taken)', async () => {
    const prisma = db();
    const { encounter, book, store, now } = await anAttention(prisma);
    const otherPractitioner = await createPractitioner(prisma);
    const otherSite = await createSite(prisma, 'Sede Norte');
    await book(3, { practitionerId: otherPractitioner.id });
    await book(4, { siteId: otherSite.id });

    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
    const control = await book(8);
    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
  });

  it('AS-574 leaves out one that already started (control: asked from before it, it is taken)', async () => {
    const { encounter, book, store, now } = await anAttention(db());
    const past = await book(-2);

    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
    const before = new Date(past.startsAt.getTime() - 60_000);
    await expect(store.nextControlAt(encounter.id, before)).resolves.toEqual(past.startsAt); // prettier-ignore
  });

  it('AS-574 leaves out another patient’s appointment with the same practitioner and site (control: the patient’s own is taken)', async () => {
    const prisma = db();
    const { encounter, book, store, now } = await anAttention(prisma);
    const other = await createPatient(prisma);
    await book(3, { patientId: other.id });

    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
    const control = await book(8);
    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
  });

  it('AS-574 leaves out one booked before the attention started: not this attention’s next visit (control: one booked after it is taken)', async () => {
    const { encounter, book, store, now } = await anAttention(db());
    await book(3, { createdAt: new Date(encounter.startedAt.getTime() - 60_000) }); // prettier-ignore

    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
    const control = await book(9, { createdAt: encounter.startedAt });
    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
  });

  it('AS-574 takes an authorised overbooking as the next appointment', async () => {
    const { encounter, practitioner, book, store, now } =
      await anAttention(db());
    const control = await book(6, { blocksCalendar: false, overbookingAuthorisedById: practitioner.userId, overbookingReason: 'Control post operatorio' }); // prettier-ignore

    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
  });

  it('AS-574 PA-055 takes the one booked on the absorbed chart, seen from the survivor’s attention, and not once the merge is undone (control: another person’s absorbed chart is not)', async () => {
    const prisma = db();
    const { patient, encounter, book, store, now } = await anAttention(prisma);
    const absorbed = await createPatient(prisma);
    const control = await book(7, { patientId: absorbed.id });
    const other = await anotherMergedPerson(prisma, now);
    await book(3, { patientId: other.absorbed.id });
    await book(4, { patientId: other.survivor.id });

    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
    await mergeInto(prisma, absorbed.id, patient.id, now);
    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
    await prisma.patient.update({
      where: { id: absorbed.id },
      data: { mergedIntoId: null, mergedAt: null },
    });
    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
  });

  it('AS-574 PA-055 an attention opened on the absorbed chart before the merge takes the one booked on the survivor (D-169.2; control: another person’s charts are not)', async () => {
    const prisma = db();
    const { patient, encounter, book, store, now } = await anAttention(prisma);
    const survivor = await createPatient(prisma);
    await mergeInto(prisma, patient.id, survivor.id, now);
    const other = await anotherMergedPerson(prisma, now);
    await book(3, { patientId: other.absorbed.id });
    await book(4, { patientId: other.survivor.id });

    await expect(store.nextControlAt(encounter.id, now)).resolves.toBeNull();
    const control = await book(7, { patientId: survivor.id });
    await expect(store.nextControlAt(encounter.id, now)).resolves.toEqual(control.startsAt); // prettier-ignore
  });
});
