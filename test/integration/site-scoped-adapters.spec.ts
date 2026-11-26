import type { PrismaClient } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  AgendaEntryNotFoundError,
  WaitlistEntryNotFoundError,
} from '../../src/modules/agenda/domain/agenda.errors';
import { PrismaAgendaRepository } from '../../src/modules/agenda/infrastructure/prisma-agenda.repository';
import { PrismaWaitlistRepository } from '../../src/modules/agenda/infrastructure/prisma-waitlist.repository';
import { PrismaHolidayRepository } from '../../src/modules/configuration/infrastructure/prisma-holiday.repository';
import { OrderEncounterNotFoundError } from '../../src/modules/orders/domain/orders.errors';
import { PrismaServiceOrderRepository } from '../../src/modules/orders/infrastructure/prisma-service-order.repository';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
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
 * AU-071 (audit BA-12). The adapter applies the site it receives, even when
 * the service already checked it: an entry of another site is «no encontrada»
 * and nothing is written. Each refusal is preceded by the same call with the
 * entry's OWN site going through, so the refusal is about the site and not
 * about a call that could never work.
 */
const db = useDatabase();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const logger = {
  setContext: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as PinoLogger;

async function twoSites(prisma: PrismaClient) {
  // One after the other: both sites hang off the same establishment.
  const norte = await createSite(prisma, 'Sede Norte');
  const sur = await createSite(prisma, 'Sede Sur');
  const patient = await createPatient(prisma);
  const receptionist = await createUser(prisma);
  return { norte, sur, patient, receptionist };
}

/** An open entry at `siteId`, preferring the coming fortnight. */
async function inscribe(
  prisma: PrismaClient,
  ids: { patientId: string; siteId: string },
) {
  const today = new Date();
  return prisma.waitlistEntry.create({
    data: {
      ...ids,
      preferredFrom: new Date(`${clinicalDateOf(today)}T00:00:00Z`),
      preferredTo: new Date(
        `${clinicalDateOf(new Date(today.getTime() + 14 * DAY))}T00:00:00Z`,
      ),
    },
  });
}

/** An appointment of the same chart at `siteId`, a week from now. */
async function appointment(
  prisma: PrismaClient,
  ids: { patientId: string; siteId: string },
  laterHours = 0,
) {
  const practitioner = await createPractitioner(prisma);
  const startsAt = new Date(
    Math.ceil((Date.now() + 7 * DAY) / HOUR) * HOUR + laterHours * HOUR,
  );
  return prisma.agendaEntry.create({
    data: {
      kind: 'APPOINTMENT',
      bookingChannel: 'PHONE',
      practitionerId: practitioner.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + HOUR),
      ...ids,
    },
  });
}

async function refusalOf(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('the adapters apply the site they are given (AU-071)', () => {
  it('AU-071 records a call only on an entry of the site asked, and writes nothing otherwise', async () => {
    const prisma = db();
    const { norte, sur, patient, receptionist } = await twoSites(prisma);
    const repository = new PrismaWaitlistRepository(
      prisma as unknown as PrismaService,
    );
    const entry = await inscribe(prisma, {
      patientId: patient.id,
      siteId: norte.id,
    });

    const refusal = await refusalOf(
      repository.recordWaitlistContact({
        entryId: entry.id,
        siteId: sur.id,
        outcome: 'NO_ANSWER',
        recordedById: receptionist.id,
        decide: () => 'CONTACTED',
      }),
    );
    expect(refusal).toBeInstanceOf(WaitlistEntryNotFoundError);
    expect(
      await prisma.waitlistContactAttempt.count({
        where: { waitlistEntryId: entry.id },
      }),
    ).toBe(0);

    // Positive control: the same call at the entry's own site writes.
    const own = await repository.recordWaitlistContact({
      entryId: entry.id,
      siteId: norte.id,
      outcome: 'NO_ANSWER',
      recordedById: receptionist.id,
      decide: () => 'CONTACTED',
    });
    expect(own.status).toBe('CONTACTED');
    expect(
      await prisma.waitlistContactAttempt.count({
        where: { waitlistEntryId: entry.id },
      }),
    ).toBe(1);
  });

  it('AU-071 corrects the last call only at the site asked', async () => {
    const prisma = db();
    const { norte, sur, patient, receptionist } = await twoSites(prisma);
    const repository = new PrismaWaitlistRepository(
      prisma as unknown as PrismaService,
    );
    const entry = await inscribe(prisma, {
      patientId: patient.id,
      siteId: norte.id,
    });
    await repository.recordWaitlistContact({
      entryId: entry.id,
      siteId: norte.id,
      outcome: 'NO_ANSWER',
      recordedById: receptionist.id,
      decide: () => 'CONTACTED',
    });
    const edit = {
      entryId: entry.id,
      outcome: 'DECLINED' as const,
      editedById: receptionist.id,
      at: new Date(),
      status: 'CONTACTED' as const,
      expectedAttempts: 1,
      expectedStatus: 'CONTACTED' as const,
    };

    const refusal = await refusalOf(
      repository.editLastWaitlistContact({ ...edit, siteId: sur.id }),
    );
    expect(refusal).toBeInstanceOf(WaitlistEntryNotFoundError);
    const untouched = await prisma.waitlistContactAttempt.findFirstOrThrow({
      where: { waitlistEntryId: entry.id },
    });
    expect(untouched.outcome).toBe('NO_ANSWER');

    await repository.editLastWaitlistContact({ ...edit, siteId: norte.id });
    const corrected = await prisma.waitlistContactAttempt.findFirstOrThrow({
      where: { waitlistEntryId: entry.id },
    });
    expect(corrected.outcome).toBe('DECLINED');
  });

  it('AU-071 converts an entry only at the site asked', async () => {
    const prisma = db();
    const { norte, sur, patient, receptionist } = await twoSites(prisma);
    const repository = new PrismaWaitlistRepository(
      prisma as unknown as PrismaService,
    );
    const ids = { patientId: patient.id, siteId: norte.id };
    const entry = await inscribe(prisma, ids);
    // AG-064: a conversion needs an acceptance on record.
    await repository.recordWaitlistContact({
      entryId: entry.id,
      siteId: norte.id,
      outcome: 'ACCEPTED',
      recordedById: receptionist.id,
      decide: () => 'CONTACTED',
    });
    const slot = await appointment(prisma, ids);

    const refusal = await refusalOf(
      repository.convertWaitlistEntry({
        entryId: entry.id,
        siteId: sur.id,
        appointmentId: slot.id,
      }),
    );
    expect(refusal).toBeInstanceOf(WaitlistEntryNotFoundError);
    expect(
      (
        await prisma.waitlistEntry.findUniqueOrThrow({
          where: { id: entry.id },
        })
      ).status,
    ).toBe('CONTACTED');

    // An appointment of the same chart at ANOTHER site is not linked either.
    const elsewhere = await appointment(
      prisma,
      { patientId: patient.id, siteId: sur.id },
      2,
    );
    const foreignSlot = await refusalOf(
      repository.convertWaitlistEntry({
        entryId: entry.id,
        siteId: norte.id,
        appointmentId: elsewhere.id,
      }),
    );
    expect(foreignSlot).toBeInstanceOf(AgendaEntryNotFoundError);

    const converted = await repository.convertWaitlistEntry({
      entryId: entry.id,
      siteId: norte.id,
      appointmentId: slot.id,
    });
    expect(converted.status).toBe('SCHEDULED');
  });

  it('AU-071 serves the history of an appointment only to its own site', async () => {
    const prisma = db();
    const {
      norte,
      sur,
      patient,
      receptionist: editor,
    } = await twoSites(prisma);
    const repository = new PrismaAgendaRepository(
      prisma as unknown as PrismaService,
      logger,
    );
    const slot = await appointment(prisma, {
      patientId: patient.id,
      siteId: norte.id,
    });
    // One edit archives the previous version (`record_version`).
    await prisma.agendaEntry.update({
      where: { id: slot.id },
      data: {
        bookingChannel: 'WALK_IN',
        editedById: editor.id,
        editedAt: new Date(),
      },
    });

    const own = await repository.entryVersions({
      siteId: norte.id,
      entryId: slot.id,
    });
    expect(own.length).toBeGreaterThan(0);

    expect(
      await repository.entryVersions({ siteId: sur.id, entryId: slot.id }),
    ).toEqual([]);
  });
});

/** The SQLSTATE of a refusal, through Prisma's two shapes of it. */
function sqlStateOf(error: unknown): string | undefined {
  const text = JSON.stringify(error, Object.getOwnPropertyNames(error ?? {}));
  return /\b(23000|23503)\b/.exec(text)?.[1];
}

describe('an object of another site is not found, nor written (AU-072)', () => {
  it('AU-072 the orders of an attention of another site: not found; of its own site, the list', async () => {
    const prisma = db();
    const { norte, sur, patient } = await twoSites(prisma);
    const practitioner = await createPractitioner(prisma);
    const encounter = await createEncounter(prisma, {
      siteId: sur.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    const orders = new PrismaServiceOrderRepository(
      prisma as unknown as PrismaService,
    );

    // Control: asked at its own site, it is found (and has no orders).
    await expect(orders.ofEncounter(encounter.id, [sur.id])).resolves.toEqual(
      [],
    );
    await expect(
      orders.ofEncounter(encounter.id, [norte.id]),
    ).rejects.toBeInstanceOf(OrderEncounterNotFoundError);
  });

  it("AU-072 a site works only a holiday it observes: another site's own holiday is not found and nothing is written", async () => {
    const prisma = db();
    const { norte, sur } = await twoSites(prisma);
    const date = new Date(
      `${clinicalDateOf(new Date(Date.now() + 30 * DAY))}T00:00:00Z`,
    );
    const ofSur = await prisma.holiday.create({
      data: { date, name: 'Fiesta de Sur', siteId: sur.id },
    });
    const national = await prisma.holiday.create({
      data: { date, name: 'Feriado nacional' },
    });
    const holidays = new PrismaHolidayRepository(
      prisma as unknown as PrismaService,
    );

    // Control: a national holiday, worked by Norte.
    const worked = await holidays.markWorkedBy(national.id, norte.id);
    expect(worked?.after.workedBySiteIds).toEqual([norte.id]);

    expect(await holidays.markWorkedBy(ofSur.id, norte.id)).toBeNull();
    expect(await holidays.unmarkWorkedBy(ofSur.id, norte.id)).toBeNull();
    expect(
      await prisma.holidaySiteException.count({
        where: { holidayId: ofSur.id },
      }),
    ).toBe(0);
  });

  it('AU-072 the database refuses an attention at one site on an appointment of another, as it refuses one that does not exist', async () => {
    const prisma = db();
    const { norte, sur, patient } = await twoSites(prisma);
    const entry = await appointment(prisma, {
      patientId: patient.id,
      siteId: sur.id,
    });
    const practitioner = await createPractitioner(prisma);
    const open = (siteId: string, agendaEntryId: string) =>
      createEncounter(prisma, {
        siteId,
        practitionerId: practitioner.id,
        patientId: patient.id,
        agendaEntryId,
      });

    const crossed = await refusalOf(open(norte.id, entry.id));
    const missing = await refusalOf(open(norte.id, randomUUID()));
    expect(sqlStateOf(crossed)).toBe('23000');
    expect(sqlStateOf(missing)).toBe('23000');
    expect(await prisma.encounter.count()).toBe(0);

    // Control: at the appointment's own site, it opens.
    await expect(open(sur.id, entry.id)).resolves.toMatchObject({
      agendaEntryId: entry.id,
    });
  });

  it('AU-072 the database refuses an account at one site on an attention of another, as it refuses one that does not exist', async () => {
    const prisma = db();
    const { norte, sur, patient } = await twoSites(prisma);
    const practitioner = await createPractitioner(prisma);
    const encounter = await createEncounter(prisma, {
      siteId: sur.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    const payer = await prisma.payer.create({
      data: { code: 'PARTICULAR', name: 'Particular', kind: 'SELF_PAY' },
    });
    const priceList = await prisma.priceList.create({
      data: { payerId: payer.id, name: 'Vigente' },
    });
    const openAccount = (siteId: string, encounterId: string) =>
      prisma.patientAccount.create({
        data: {
          siteId,
          encounterId,
          patientId: patient.id,
          payerId: payer.id,
          priceListId: priceList.id,
        },
      });

    const crossed = await refusalOf(openAccount(norte.id, encounter.id));
    const missing = await refusalOf(openAccount(norte.id, randomUUID()));
    expect(sqlStateOf(crossed)).toBe('23000');
    expect(sqlStateOf(missing)).toBe('23000');
    expect(await prisma.patientAccount.count()).toBe(0);

    // Control: at the attention's own site, it opens.
    await expect(openAccount(sur.id, encounter.id)).resolves.toMatchObject({
      encounterId: encounter.id,
    });
  });
});
