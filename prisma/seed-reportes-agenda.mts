import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { branchDatabaseRefusal } from '../scripts/dev-api-target.mts';

/**
 * DEVELOPMENT ONLY. Six past weeks of appointments at Sede Norte to look at
 * Inasistencia and Llegadas tardías by hand (D-363, AG-208 to AG-211):
 *
 *   - every weekday, a handful of appointments of three specialties (through
 *     their consultation service), some of them without a service;
 *   - outcomes in a pattern that moves week to week: attended, no-show, left
 *     without being seen, cancelled;
 *   - arrivals from 10 minutes early to 45 late, and one admitted late.
 *
 * Run after `db:seed`, `db:seed:specialties`, `db:seed:patients` and
 * `db:seed:agenda`:
 *
 *   node --env-file=.env --experimental-strip-types prisma/seed-reportes-agenda.mts
 *
 * Idempotent: rows carry the reason «seed-reportes-agenda» and are not added twice.
 */

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const databaseName = new URL(process.env.DATABASE_URL!).pathname.slice(1);
const refusal = branchDatabaseRefusal(databaseName);
if (refusal !== null) throw new Error(`seed-reportes-agenda: ${refusal}`);

const MARK = 'seed-reportes-agenda';
const DAY_MS = 24 * 3_600_000;
const MINUTE_MS = 60_000;

/** `days` ago, at `hour`:`minute` in Guayaquil (UTC−5, no DST on the mainland). */
function daysAgoAt(days: number, hour: number, minute = 0): Date {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
  }).format(new Date());
  const midnight = new Date(`${today}T00:00:00-05:00`).getTime();
  return new Date(
    midnight - days * DAY_MS + hour * 3_600_000 + minute * MINUTE_MS,
  );
}
const weekday = (instant: Date) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    weekday: 'short',
  }).format(instant);

type Outcome =
  'FULFILLED' | 'NO_SHOW' | 'LEFT_WITHOUT_BEING_SEEN' | 'CANCELLED';
/** Deterministic: the same seed draws the same clinic. */
const OUTCOMES: Outcome[] = ['FULFILLED', 'FULFILLED', 'NO_SHOW', 'FULFILLED', 'FULFILLED', 'CANCELLED', 'FULFILLED', 'NO_SHOW', 'FULFILLED', 'LEFT_WITHOUT_BEING_SEEN', 'FULFILLED', 'FULFILLED']; // prettier-ignore
const DELAYS = [-10, -2, 0, 3, 4, 8, 12, 18, 25, 2, 35, 45, 1, 6];

async function main(): Promise<void> {
  if ((await prisma.agendaEntry.count({ where: { reason: MARK } })) > 0) {
    console.log('Reportes de agenda: ya sembrados.');
    return;
  }
  const site = await prisma.site.findFirstOrThrow({
    where: { name: 'Sede Norte' },
  });
  const practitioners = await prisma.practitionerSite.findMany({
    where: { siteId: site.id },
    select: { practitionerId: true },
  });
  const patients = await prisma.patient.findMany({ take: 12, select: { id: true } }); // prettier-ignore
  const services = await prisma.service.findMany({
    where: { kind: 'CONSULTATION', specialtyId: { not: null } },
    distinct: ['specialtyId'],
    take: 3,
    select: { id: true },
  });
  const reception = await prisma.user.findUniqueOrThrow({
    where: { email: 'recepcion@clinica.ec' },
  });
  if (
    practitioners.length === 0 ||
    patients.length === 0 ||
    services.length < 3
  ) {
    throw new Error('seed-reportes-agenda: run db:seed, db:seed:specialties, db:seed:patients and db:seed:agenda first'); // prettier-ignore
  }

  let n = 0;
  for (let days = 42; days >= 1; days -= 1) {
    const day = daysAgoAt(days, 0);
    if (['Sat', 'Sun'].includes(weekday(day))) continue;
    // More appointments early in the week; the outcome pattern shifts weekly.
    const perDay = 3 + (days % 3);
    for (let slot = 0; slot < perDay; slot += 1) {
      const startsAt = daysAgoAt(days, 8 + slot, (days * 7) % 3 === 0 ? 0 : 30);
      const outcome = OUTCOMES[(n + Math.floor(days / 7)) % OUTCOMES.length]!;
      const delay = DELAYS[n % DELAYS.length]!;
      const arrived = outcome === 'FULFILLED' || outcome === 'LEFT_WITHOUT_BEING_SEEN'; // prettier-ignore
      const arrivedAt = new Date(startsAt.getTime() + delay * MINUTE_MS);
      const released = outcome !== 'FULFILLED';
      await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          siteId: site.id,
          practitionerId:
            practitioners[n % practitioners.length]!.practitionerId,
          patientId: patients[n % patients.length]!.id,
          // Every fifth without a service: the appointments before ADR-013.
          serviceId: n % 5 === 4 ? null : services[n % services.length]!.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 20 * MINUTE_MS),
          status: outcome,
          bookingChannel: n % 4 === 0 ? 'WEB' : 'PHONE',
          reason: MARK,
          createdById: reception.id,
          releasedAt: released ? startsAt : null,
          ...(outcome === 'CANCELLED' ? { cancelledAt: new Date(startsAt.getTime() - DAY_MS) } : {}), // prettier-ignore
          ...(outcome === 'NO_SHOW' ? { noShowAt: new Date(startsAt.getTime() + 30 * MINUTE_MS) } : {}), // prettier-ignore
          ...(arrived
            ? {
                checkedInAt: arrivedAt,
                emergencyAssessedAt: arrivedAt,
                emergencyAssessedById: reception.id,
                ...(delay > 30 ? { lateAdmissionAt: arrivedAt, lateAdmissionById: reception.id } : {}), // prettier-ignore
              }
            : {}),
          ...(outcome === 'LEFT_WITHOUT_BEING_SEEN'
            ? {
                subjectStatus: 'DEPARTED' as const,
                subjectStatusAt: new Date(arrivedAt.getTime() + 40 * MINUTE_MS),
                leftWithoutBeingSeenAt: new Date(
                  arrivedAt.getTime() + 40 * MINUTE_MS,
                ),
              }
            : {}),
        },
      });
      n += 1;
    }
  }
  console.log(`Reportes de agenda: ${n} citas de seis semanas en Sede Norte.`);
}

await main().finally(() => prisma.$disconnect());
