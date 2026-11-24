import type { PrismaClient } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';

import {
  AgendaEntryNotFoundError,
  WaitlistEntryNotFoundError,
} from '../../src/modules/agenda/domain/agenda.errors';
import { PrismaAgendaRepository } from '../../src/modules/agenda/infrastructure/prisma-agenda.repository';
import { PrismaWaitlistRepository } from '../../src/modules/agenda/infrastructure/prisma-waitlist.repository';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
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
        status: 'CONTACTED',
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
      status: 'CONTACTED',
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
      status: 'CONTACTED',
    });
    const edit = {
      entryId: entry.id,
      outcome: 'DECLINED' as const,
      editedById: receptionist.id,
      at: new Date(),
      status: 'CONTACTED' as const,
      expectedAttempts: 1,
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
      status: 'CONTACTED',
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
