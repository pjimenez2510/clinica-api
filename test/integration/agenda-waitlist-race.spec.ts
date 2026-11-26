import type { PrismaClient } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';

import { WaitlistService } from '../../src/modules/agenda/application/waitlist.service';
import type { AgendaRepository } from '../../src/modules/agenda/domain/agenda.repository';
import { WaitlistEntryClosedError } from '../../src/modules/agenda/domain/agenda.errors';
import type { WaitlistRepository } from '../../src/modules/agenda/domain/waitlist.repository';
import { PrismaAgendaRepository } from '../../src/modules/agenda/infrastructure/prisma-agenda.repository';
import { PrismaWaitlistRepository } from '../../src/modules/agenda/infrastructure/prisma-waitlist.repository';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import type { Requester } from '../../src/shared/kernel/requester';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * AG-223 (audit BA-5). Two receptionists acting on ONE waiting-list entry at
 * the same time, through the real service and the real adapter, against
 * PostgreSQL.
 *
 * HOW THE RACE IS FORCED, AND WHY IT IS NOT A TIMING GAMBLE. Each operation
 * goes through a repository whose write waits at a barrier until BOTH
 * operations have arrived there — that is, until both have done every read
 * the service does before writing. From there the two writes run as two real
 * transactions on two connections of the pool. If the decision is taken on
 * what was read before the barrier, both decide on the same stale entry; if
 * it is taken inside the transaction, on the row `FOR UPDATE` locked, the
 * second sees what the first wrote. The barrier makes the stale read certain,
 * so the test fails every time on the old code, not one time in a hundred.
 *
 * Each concurrent case has its serial twin as the positive control: the same
 * two operations one after the other give the answer the concurrent pair must
 * also give.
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

/**
 * Resolves for everybody once `parties` callers are waiting on it. If one
 * operation fails before reaching it, the other waits until the test times
 * out: a slow red, never a false green.
 */
function barrier(parties: number): () => Promise<void> {
  let arrived = 0;
  let release: () => void = () => undefined;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    arrived += 1;
    if (arrived === parties) release();
    return open;
  };
}

/**
 * The real adapter, with the writes held at `gate` when one is given. Every
 * read goes straight through.
 */
function gatedRepository(
  prisma: PrismaClient,
  gate?: () => Promise<void>,
): WaitlistRepository {
  const real = new PrismaWaitlistRepository(prisma as unknown as PrismaService);
  if (gate === undefined) return real;
  return Object.assign(Object.create(real) as WaitlistRepository, {
    recordWaitlistContact: async (
      ...args: Parameters<WaitlistRepository['recordWaitlistContact']>
    ) => {
      await gate();
      return real.recordWaitlistContact(...args);
    },
    convertWaitlistEntry: async (
      ...args: Parameters<WaitlistRepository['convertWaitlistEntry']>
    ) => {
      await gate();
      return real.convertWaitlistEntry(...args);
    },
    editLastWaitlistContact: async (
      ...args: Parameters<WaitlistRepository['editLastWaitlistContact']>
    ) => {
      await gate();
      return real.editLastWaitlistContact(...args);
    },
  });
}

function serviceOver(prisma: PrismaClient, waitlist: WaitlistRepository) {
  const agenda: AgendaRepository = new PrismaAgendaRepository(
    prisma as unknown as PrismaService,
    logger,
  );
  return new WaitlistService(waitlist, agenda, logger);
}

async function context(prisma: PrismaClient) {
  const site = await createSite(prisma, 'Sede Norte');
  const patient = await createPatient(prisma);
  const lucia = await createUser(prisma);
  const pedro = await createUser(prisma);
  const as = (userId: string) => ({ userId }) as Requester;
  return { site, patient, lucia: as(lucia.id), pedro: as(pedro.id) };
}

/** An open entry preferring the coming fortnight, so no sweep closes it. */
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

/** `count` calls nobody answered, already on the trail. */
async function priorCalls(
  prisma: PrismaClient,
  entryId: string,
  recordedById: string,
  count: number,
) {
  for (let i = 0; i < count; i += 1) {
    await prisma.waitlistContactAttempt.create({
      data: { waitlistEntryId: entryId, outcome: 'NO_ANSWER', recordedById },
    });
  }
  await prisma.waitlistEntry.update({
    where: { id: entryId },
    data: { status: 'CONTACTED' },
  });
}

/** An appointment of the same chart at the same site, a week from now. */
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

async function outcomeOf(operation: Promise<unknown>): Promise<unknown> {
  try {
    return await operation;
  } catch (error) {
    return error;
  }
}

async function stateOf(prisma: PrismaClient, entryId: string) {
  const entry = await prisma.waitlistEntry.findUniqueOrThrow({
    where: { id: entryId },
    select: { status: true, convertedEntryId: true },
  });
  const attempts = await prisma.waitlistContactAttempt.count({
    where: { waitlistEntryId: entryId },
  });
  return { ...entry, attempts };
}

describe('AG-223 · la lista de espera decide sobre la fila bloqueada', () => {
  it('AG-223 two calls at once on an entry one call short of the cap leave it EXPIRED with both calls counted', async () => {
    const prisma = db();
    const { site, patient, lucia, pedro } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };

    // Positive control, serial: 1 prior call, cap 3 (the site's default);
    // the 2nd call keeps it open, the 3rd reaches the cap (AG-066).
    const serial = await inscribe(prisma, ids);
    await priorCalls(prisma, serial.id, lucia.userId, 1);
    const plain = serviceOver(prisma, gatedRepository(prisma));
    const call = { siteId: site.id, outcome: 'NO_ANSWER' as const };
    await plain.recordContact({ ...call, entryId: serial.id }, lucia);
    await plain.recordContact({ ...call, entryId: serial.id }, pedro);
    expect(await stateOf(prisma, serial.id)).toMatchObject({
      attempts: 3,
      status: 'EXPIRED',
    });

    // The same two calls, at once.
    const raced = await inscribe(prisma, ids);
    await priorCalls(prisma, raced.id, lucia.userId, 1);
    const gated = serviceOver(prisma, gatedRepository(prisma, barrier(2)));
    const results = await Promise.all([
      outcomeOf(gated.recordContact({ ...call, entryId: raced.id }, lucia)),
      outcomeOf(gated.recordContact({ ...call, entryId: raced.id }, pedro)),
    ]);

    expect(results.filter((r) => r instanceof Error)).toEqual([]);
    expect(await stateOf(prisma, raced.id)).toMatchObject({
      attempts: 3,
      status: 'EXPIRED',
    });
  });

  it('AG-223 a call that lands after another closed the entry is refused with WAITLIST_ENTRY_CLOSED and writes no attempt', async () => {
    const prisma = db();
    const { site, patient, lucia, pedro } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };
    const call = { siteId: site.id, outcome: 'NO_ANSWER' as const };

    // Positive control, serial: the 3rd call closes it; a 4th is refused.
    const serial = await inscribe(prisma, ids);
    await priorCalls(prisma, serial.id, lucia.userId, 2);
    const plain = serviceOver(prisma, gatedRepository(prisma));
    await plain.recordContact({ ...call, entryId: serial.id }, lucia);
    expect(
      await outcomeOf(
        plain.recordContact(
          { ...call, entryId: serial.id, outcome: 'ACCEPTED' },
          pedro,
        ),
      ),
    ).toBeInstanceOf(WaitlistEntryClosedError);
    expect(await stateOf(prisma, serial.id)).toMatchObject({
      attempts: 3,
      status: 'EXPIRED',
    });

    // At once: whichever takes the lock first closes it, and the other must
    // not add a 4th call to a closed entry. Both are «no contestó» so the
    // winner closes it whatever the order: an acceptance that won the lock
    // would legitimately keep it open (AG-165), and the test would be asking
    // the scheduler, not the code. The late acceptance — the one that, written
    // as CONTACTED, would reopen the entry — is the serial case above.
    const raced = await inscribe(prisma, ids);
    await priorCalls(prisma, raced.id, lucia.userId, 2);
    const gated = serviceOver(prisma, gatedRepository(prisma, barrier(2)));
    const results = await Promise.all([
      outcomeOf(gated.recordContact({ ...call, entryId: raced.id }, lucia)),
      outcomeOf(gated.recordContact({ ...call, entryId: raced.id }, pedro)),
    ]);

    const refused = results.filter((r) => r instanceof Error);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(WaitlistEntryClosedError);
    expect(await stateOf(prisma, raced.id)).toMatchObject({
      attempts: 3,
      status: 'EXPIRED',
    });
  });

  it('AG-223 two conversions of one entry at once: one links it, the other gets WAITLIST_ENTRY_CLOSED', async () => {
    const prisma = db();
    const { site, patient, lucia } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };

    async function accepted() {
      const entry = await inscribe(prisma, ids);
      await prisma.waitlistContactAttempt.create({
        data: {
          waitlistEntryId: entry.id,
          outcome: 'ACCEPTED',
          recordedById: lucia.userId,
        },
      });
      await prisma.waitlistEntry.update({
        where: { id: entry.id },
        data: { status: 'CONTACTED' },
      });
      return entry;
    }

    // Positive control, serial: the first links, the second is refused.
    const serial = await accepted();
    const serialSlot = await appointment(prisma, ids);
    const plain = serviceOver(prisma, gatedRepository(prisma));
    const convert = { siteId: site.id, appointmentId: serialSlot.id };
    await plain.convert({ ...convert, entryId: serial.id });
    expect(
      await outcomeOf(plain.convert({ ...convert, entryId: serial.id })),
    ).toBeInstanceOf(WaitlistEntryClosedError);

    // At once, into the same appointment.
    const raced = await accepted();
    const slot = await appointment(prisma, ids, 2);
    const gated = serviceOver(prisma, gatedRepository(prisma, barrier(2)));
    const request = { siteId: site.id, entryId: raced.id, appointmentId: slot.id }; // prettier-ignore
    const results = await Promise.all([
      outcomeOf(gated.convert(request)),
      outcomeOf(gated.convert(request)),
    ]);

    const refused = results.filter((r) => r instanceof Error);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(WaitlistEntryClosedError);
    // The patient HAS the appointment: the loser is not sent to enrol again.
    expect((refused[0] as WaitlistEntryClosedError).userTitle).toMatch(
      /ya se convirtió en cita/,
    );
    expect(await stateOf(prisma, raced.id)).toMatchObject({
      status: 'SCHEDULED',
      convertedEntryId: slot.id,
    });
  });

  it('AG-223 a correction decided on an open entry that expired meanwhile is refused with WAITLIST_ENTRY_CLOSED and does not reopen it', async () => {
    const prisma = db();
    const { site, patient, lucia } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };
    const correction = { siteId: site.id, outcome: 'DECLINED' as const };

    // Positive control: nothing in between, the correction goes through.
    const calm = await inscribe(prisma, ids);
    await priorCalls(prisma, calm.id, lucia.userId, 1);
    const plain = serviceOver(prisma, gatedRepository(prisma));
    await plain.editLastContact({ ...correction, entryId: calm.id }, lucia);
    expect(await stateOf(prisma, calm.id)).toMatchObject({
      status: 'CONTACTED',
    });

    // The entry is closed after the service read it and before it writes, as
    // the sweep of AG-065/066 would from another request. A plain UPDATE
    // stands in for the sweep: this entry's range has not lapsed, and what is
    // under test is the write that comes after, not the sweep's criteria.
    const raced = await inscribe(prisma, ids);
    await priorCalls(prisma, raced.id, lucia.userId, 1);
    const sweepFirst = () =>
      prisma.waitlistEntry
        .update({ where: { id: raced.id }, data: { status: 'EXPIRED' } })
        .then(() => undefined);
    const gated = serviceOver(prisma, gatedRepository(prisma, sweepFirst));

    expect(
      await outcomeOf(
        gated.editLastContact({ ...correction, entryId: raced.id }, lucia),
      ),
    ).toBeInstanceOf(WaitlistEntryClosedError);
    expect(await stateOf(prisma, raced.id)).toMatchObject({
      status: 'EXPIRED',
    });
  });

  it('AG-223 a late acceptance on an entry closed meanwhile is refused by the adapter and does not reopen it', async () => {
    // The most harmful case of BA-5: written as CONTACTED, an acceptance would
    // take the entry out of EXPIRED through AG-165's exit. Here the service's
    // own early check passes — the entry is still open when it reads — so the
    // refusal can only come from the check under the lock.
    const prisma = db();
    const { site, patient, lucia, pedro } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };
    const acceptance = { siteId: site.id, outcome: 'ACCEPTED' as const };

    // Positive control: nothing in between, the acceptance is recorded.
    const calm = await inscribe(prisma, ids);
    await priorCalls(prisma, calm.id, lucia.userId, 2);
    const plain = serviceOver(prisma, gatedRepository(prisma));
    await plain.recordContact({ ...acceptance, entryId: calm.id }, pedro);
    expect(await stateOf(prisma, calm.id)).toMatchObject({
      attempts: 3,
      status: 'CONTACTED',
    });

    const raced = await inscribe(prisma, ids);
    await priorCalls(prisma, raced.id, lucia.userId, 2);
    const closeFirst = () =>
      prisma.waitlistEntry
        .update({ where: { id: raced.id }, data: { status: 'EXPIRED' } })
        .then(() => undefined);
    const gated = serviceOver(prisma, gatedRepository(prisma, closeFirst));

    expect(
      await outcomeOf(
        gated.recordContact({ ...acceptance, entryId: raced.id }, pedro),
      ),
    ).toBeInstanceOf(WaitlistEntryClosedError);
    expect(await stateOf(prisma, raced.id)).toMatchObject({
      attempts: 2,
      status: 'EXPIRED',
    });
  });

  it('AG-223 a correction on an entry converted meanwhile answers WAITLIST_ENTRY_CLOSED, as an appointment', async () => {
    const prisma = db();
    const { site, patient, lucia } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };
    const correction = { siteId: site.id, outcome: 'DECLINED' as const };

    async function acceptedEntry() {
      const accepted = await inscribe(prisma, ids);
      await prisma.waitlistContactAttempt.create({
        data: {
          waitlistEntryId: accepted.id,
          outcome: 'ACCEPTED',
          recordedById: lucia.userId,
        },
      });
      await prisma.waitlistEntry.update({
        where: { id: accepted.id },
        data: { status: 'CONTACTED' },
      });
      return accepted;
    }

    // Positive control: nobody converts it, the correction goes through.
    const calm = await acceptedEntry();
    await serviceOver(prisma, gatedRepository(prisma)).editLastContact(
      { ...correction, entryId: calm.id },
      lucia,
    );
    expect(await stateOf(prisma, calm.id)).toMatchObject({
      status: 'CONTACTED',
    });

    const entry = await acceptedEntry();
    const slot = await appointment(prisma, ids);
    const convertFirst = () =>
      prisma.waitlistEntry
        .update({
          where: { id: entry.id },
          data: { status: 'SCHEDULED', convertedEntryId: slot.id },
        })
        .then(() => undefined);
    const gated = serviceOver(prisma, gatedRepository(prisma, convertFirst));

    const refusal = await outcomeOf(
      gated.editLastContact({ ...correction, entryId: entry.id }, lucia),
    );
    expect(refusal).toBeInstanceOf(WaitlistEntryClosedError);
    expect((refusal as WaitlistEntryClosedError).userTitle).toMatch(
      /ya se convirtió en cita/,
    );
    expect(await stateOf(prisma, entry.id)).toMatchObject({
      status: 'SCHEDULED',
      convertedEntryId: slot.id,
    });
  });

  it('AG-223 the open candidates of a site are read through waitlist_entry_open_candidates', async () => {
    const prisma = db();
    // With a handful of rows the planner always prefers a sequential scan;
    // switching it off asks only whether an index that serves the query
    // EXISTS — which is the audit's question.
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
      return tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
        `EXPLAIN SELECT id FROM waitlist_entry
          WHERE site_id = gen_random_uuid() AND status IN ('WAITING', 'CONTACTED')
          ORDER BY created_at`,
      );
    });
    expect(plan.map((row) => row['QUERY PLAN']).join('\n')).toMatch(
      /waitlist_entry_open_candidates/,
    );
  });
});

/**
 * AG-224. The real adapter with the sweep's write held at `before`: what runs
 * there lands between the service's unlocked reading and the adapter's lock.
 */
function sweepGatedRepository(
  prisma: PrismaClient,
  before: () => Promise<void>,
): WaitlistRepository {
  const real = new PrismaWaitlistRepository(prisma as unknown as PrismaService);
  return Object.assign(Object.create(real) as WaitlistRepository, {
    expireWaitlistEntries: async (
      ...args: Parameters<WaitlistRepository['expireWaitlistEntries']>
    ) => {
      await before();
      return real.expireWaitlistEntries(...args);
    },
  });
}

/** AG-064, AG-165. A «sí» recorded by another desk, committed on its own. */
async function acceptanceFrom(
  prisma: PrismaClient,
  entryId: string,
  recordedById: string,
) {
  await prisma.waitlistContactAttempt.create({
    data: { waitlistEntryId: entryId, outcome: 'ACCEPTED', recordedById },
  });
}

describe('AG-224 · el barrido decide sobre las filas bloqueadas y sólo en su sede', () => {
  async function loweredCap(prisma: PrismaClient, siteId: string) {
    await prisma.siteParameter.update({
      where: { siteId },
      data: { waitlistMaxContactAttempts: 2 },
    });
  }

  it('AG-224 an acceptance recorded between the sweep reading and its write is not expired', async () => {
    const prisma = db();
    const { site, patient, lucia } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };
    await loweredCap(prisma, site.id);

    // Positive control: nobody calls in between, two «no contestó» at a cap
    // of two expire.
    const calm = await inscribe(prisma, ids);
    await priorCalls(prisma, calm.id, lucia.userId, 2);
    await serviceOver(prisma, gatedRepository(prisma)).review({
      siteId: site.id,
    });
    expect(await stateOf(prisma, calm.id)).toMatchObject({
      attempts: 2,
      status: 'EXPIRED',
    });

    // The sweep read «2 de 2, no contestó»; before it writes, the patient
    // says yes to a third call (AG-165 spares an acceptance from the cap).
    const raced = await inscribe(prisma, ids);
    await priorCalls(prisma, raced.id, lucia.userId, 2);
    const acceptFirst = () => acceptanceFrom(prisma, raced.id, lucia.userId);
    await serviceOver(prisma, sweepGatedRepository(prisma, acceptFirst)).review(
      { siteId: site.id },
    );

    expect(await stateOf(prisma, raced.id)).toMatchObject({
      attempts: 3,
      status: 'CONTACTED',
    });
  });

  it('AG-224 a «no contestó» corrected to a yes between the sweep reading and its write is not expired', async () => {
    const prisma = db();
    const { site, patient, lucia } = await context(prisma);
    await loweredCap(prisma, site.id);
    const entry = await inscribe(prisma, {
      patientId: patient.id,
      siteId: site.id,
    });
    await priorCalls(prisma, entry.id, lucia.userId, 2);

    // The sweep read «2 de 2, no contestó»; before it writes, the last call
    // is corrected to a yes through the real service (AG-064, AG-165).
    const correctFirst = async () => {
      await serviceOver(prisma, gatedRepository(prisma)).editLastContact(
        { siteId: site.id, entryId: entry.id, outcome: 'ACCEPTED' },
        lucia,
      );
    };
    await serviceOver(
      prisma,
      sweepGatedRepository(prisma, correctFirst),
    ).review({ siteId: site.id });

    expect(await stateOf(prisma, entry.id)).toMatchObject({
      attempts: 2,
      status: 'CONTACTED',
    });
  });

  it('AG-224 skips an entry another operation holds, without waiting for it', async () => {
    const prisma = db();
    const { site, patient, lucia } = await context(prisma);
    const ids = { patientId: patient.id, siteId: site.id };
    await loweredCap(prisma, site.id);
    const held = await inscribe(prisma, ids);
    await priorCalls(prisma, held.id, lucia.userId, 2);
    const service = serviceOver(prisma, gatedRepository(prisma));

    // A call holds the row while the sweep runs on another connection: the
    // sweep returns without closing it — and without waiting, or this
    // transaction would never get past its await.
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM waitlist_entry WHERE id = ${held.id}::uuid FOR UPDATE`;
      await service.review({ siteId: site.id });
    });
    expect(await stateOf(prisma, held.id)).toMatchObject({
      status: 'CONTACTED',
    });

    // Positive control: released, the next reading sweeps it.
    await service.review({ siteId: site.id });
    expect(await stateOf(prisma, held.id)).toMatchObject({
      status: 'EXPIRED',
    });
  });

  it('AG-224 never closes an entry of another site, whatever ids it is given', async () => {
    const prisma = db();
    const { site, patient, lucia } = await context(prisma);
    const other = await createSite(prisma, 'Sede Sur');
    const foreign = await inscribe(prisma, {
      patientId: patient.id,
      siteId: other.id,
    });
    await priorCalls(prisma, foreign.id, lucia.userId, 1);
    const repository = new PrismaWaitlistRepository(
      prisma as unknown as PrismaService,
    );
    const closeAll = {
      entryIds: [foreign.id],
      decide: (locked: readonly { id: string }[]) => locked.map((e) => e.id),
    };

    expect(
      await repository.expireWaitlistEntries({ ...closeAll, siteId: site.id }),
    ).toBe(0);
    expect(await stateOf(prisma, foreign.id)).toMatchObject({
      status: 'CONTACTED',
    });

    // Positive control: the same call on its own site closes it.
    expect(
      await repository.expireWaitlistEntries({ ...closeAll, siteId: other.id }),
    ).toBe(1);
    expect(await stateOf(prisma, foreign.id)).toMatchObject({
      status: 'EXPIRED',
    });
  });
});
