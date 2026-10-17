import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import type { AppModule as AppModuleType } from '../src/app.module.ts';
import type { AgendaService as AgendaType } from '../src/modules/agenda/application/agenda.service.ts';
import type { NoKnownAllergiesService as NoAllergiesType } from '../src/modules/encounter/application/no-known-allergies.service.ts';
import type { PatientAllergyService as AllergiesType } from '../src/modules/encounter/application/patient-allergy.service.ts';
import type { PatientHistoryService as HistoryType } from '../src/modules/encounter/application/patient-history.service.ts';
import type { PatientsService as PatientsType } from '../src/modules/patients/application/patients.service.ts';
import type * as ClinicTime from '../src/shared/domain/clinic-time.ts';

import {
  RefusalError,
  type Span,
  birthDateFor,
  chooseScripts,
  codeOf,
  freeSlots,
  kitCedula,
  loadKit,
  scriptRecords,
} from './evaluation/kit-plan.mts';
import { SLOT_MINUTES } from './evaluation/plan.mts';
import { EVALUATION_MARK } from './evaluation/wipe-guard.mts';

/**
 * `pnpm evaluacion:citas --medico <correo> --fecha <AAAA-MM-DD> [--guiones L03,L12,…]`
 * (TM-033 to TM-036, REQ-190). Books the patients of the kit's scripts with
 * that doctor on that day, in a random order it keeps, inside the open
 * evaluation. Run again for the same doctor and day, it books nothing and
 * lists what is there. Only on a base `pnpm db:evaluacion` made.
 *
 * The patients and their charts go through the application services, as
 * `db:evaluacion` does (`evaluation/seed-history.mts`), so it needs `dist/`
 * (`pnpm build`); it runs inside the production container as it is.
 */
const { values } = (() => {
  try {
    return parseArgs({
      options: {
        medico: { type: 'string' },
        fecha: { type: 'string' },
        guiones: { type: 'string' },
        json: { type: 'boolean', default: false },
      },
      strict: true,
    });
  } catch {
    return fail(USAGE());
  }
})();

function USAGE(): string {
  return 'Uso: pnpm evaluacion:citas --medico <correo> --fecha <AAAA-MM-DD> [--guiones L03,L12,...]';
}

// The compiled application (`pnpm build`): its classes need more than strip-types.
// The walks build theirs elsewhere (`dist-e2e`) and say so.
const DIST = `../${process.env.EVALUATION_DIST_DIR ?? 'dist'}`;
const compiled = createRequire(import.meta.url);
const load = <T,>(path: string, name: string): T =>
  (compiled(`${DIST}/${path}.js`) as Record<string, T>)[name]!;
const clinicTime = compiled(`${DIST}/shared/domain/clinic-time.js`) as typeof ClinicTime; // prettier-ignore

const email = values.medico?.trim().toLowerCase();
const date = values.fecha?.trim();
if (!email || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(USAGE());
const asked = values.guiones?.split(',').map((code) => code.trim()).filter(Boolean); // prettier-ignore

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

try {
  // TM-035. Everything checked before anything is written.
  const [mark] = await prisma.$queryRaw<{ mark: string | null }[]>`
    SELECT shobj_description(oid, 'pg_database') AS mark FROM pg_database WHERE datname = current_database()`; // prettier-ignore
  if (mark?.mark !== EVALUATION_MARK) refuse('Esta base no la preparó «pnpm db:evaluacion»: aquí no se crean pacientes de guion.'); // prettier-ignore
  const evaluation = await prisma.taskTimingEvaluation.findFirst({ where: { closedAt: null }, select: { id: true, design: true } }); // prettier-ignore
  if (!evaluation) refuse('No hay una evaluación abierta. Ábrala en Reportes › Tiempo por tarea, en «solo con asistente».'); // prettier-ignore
  // A crossover evaluation would draw manual cases, and the report would put
  // their measured time beside an estimate of the same manual time.
  if (evaluation.design !== 'ASSISTED_ONLY') refuse('La evaluación abierta no es «solo con asistente»: ciérrela y ábrala de nuevo eligiendo ese modo.'); // prettier-ignore
  // The same facts `db:evaluacion` refuses to wipe (wipe-guard.mts): a base
  // that became a clinic's keeps the mark, but not these.
  if ((process.env.SRI_ENVIRONMENT ?? '1') !== '1') refuse('SRI_ENVIRONMENT no es 1: esto no es una base de evaluación.'); // prettier-ignore
  const [real] = await prisma.$queryRaw<{ certificates: number; vouchers: number }[]>`
    SELECT (SELECT count(*)::int FROM signing_certificate) AS certificates,
           (SELECT count(*)::int FROM electronic_voucher WHERE status = 'AUTHORISED') AS vouchers`; // prettier-ignore
  if ((real?.certificates ?? 0) > 0 || (real?.vouchers ?? 0) > 0) refuse('La base tiene un certificado de firma o comprobantes autorizados por el SRI: aquí no se crean pacientes de guion.'); // prettier-ignore
  const doctor = await prisma.practitioner.findFirst({
    where: { user: { email } },
    select: { id: true, userId: true },
  });
  if (!doctor) refuse(`${email} no es la cuenta de un profesional.`);

  const clinicalDate = new Date(`${date}T00:00:00Z`);
  const existing = await prisma.evaluationCase.findMany({
    where: { evaluationId: evaluation.id, practitionerUserId: doctor.userId, clinicalDate }, // prettier-ignore
    orderBy: { position: 'asc' },
    select: { position: true, scriptCode: true, practice: true, agendaEntryId: true }, // prettier-ignore
  });
  if (existing.length > 0) {
    // TM-034. Idempotent: what is there, in its order.
    console.log(`${email} ya tiene ${existing.length} casos el ${date}; no se crea nada.`); // prettier-ignore
    await list(existing.map((c) => c.agendaEntryId));
    process.exit(0);
  }

  const kit = loadKit();
  const records = scriptRecords(kit);
  const chosen = (() => {
    try {
      return chooseScripts(kit, asked, Math.random);
    } catch (error) {
      if (error instanceof RefusalError) return refuse(error.message);
      throw error;
    }
  })();

  // The doctor's hours that weekday, and what is booked already.
  const weekday = ((clinicalDate.getUTCDay() + 6) % 7) + 1;
  const rules = await prisma.practitionerScheduleRule.findMany({
    where: { practitionerId: doctor.id, weekday, active: true, validFrom: { lte: clinicalDate }, OR: [{ validTo: null }, { validTo: { gte: clinicalDate } }] }, // prettier-ignore
    select: { siteId: true, startTime: true, endTime: true },
    orderBy: { startTime: 'asc' },
  });
  if (rules.length === 0) refuse(`${email} no tiene horario el ${date}.`);
  const siteId = rules[0]!.siteId;
  const minutesOf = (time: Date) => time.getUTCHours() * 60 + time.getUTCMinutes(); // prettier-ignore
  const hours: Span[] = rules.filter((r) => r.siteId === siteId).map((r) => ({ start: minutesOf(r.startTime), end: minutesOf(r.endTime) })); // prettier-ignore
  const dayStart = wallClock(date, 0);
  const booked = await prisma.agendaEntry.findMany({
    where: { practitionerId: doctor.id, startsAt: { gte: dayStart, lt: new Date(dayStart.getTime() + 86_400_000) }, cancelledAt: null, enteredInErrorAt: null }, // prettier-ignore
    select: { startsAt: true, endsAt: true },
  });
  const taken = booked.map((b) => ({ start: (b.startsAt.getTime() - dayStart.getTime()) / 60_000, end: (b.endsAt.getTime() - dayStart.getTime()) / 60_000 })); // prettier-ignore
  // TM-035. The agenda refuses a booking in the past: today, from the next slot on.
  const minutesNow = (Date.now() - dayStart.getTime()) / 60_000;
  if (minutesNow >= 24 * 60) refuse(`El ${date} ya pasó: elija hoy o un día que venga.`); // prettier-ignore
  const slots = freeSlots(hours, taken, chosen.length, SLOT_MINUTES, Math.max(0, minutesNow + 5)); // prettier-ignore
  if (!slots) refuse(`No caben ${chosen.length} citas de ${SLOT_MINUTES} min en el horario libre de ${email} el ${date}.`); // prettier-ignore

  // From here on, writes.
  const AppModule = load<typeof AppModuleType>('app.module', 'AppModule');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] }); // prettier-ignore
  const get = <T,>(path: string, name: string): T =>
    app.get(load<new (...args: never[]) => T>(path, name), { strict: false });
  const patients = get<PatientsType>('modules/patients/application/patients.service', 'PatientsService'); // prettier-ignore
  const agenda = get<AgendaType>('modules/agenda/application/agenda.service', 'AgendaService'); // prettier-ignore
  const allergies = get<AllergiesType>('modules/encounter/application/patient-allergy.service', 'PatientAllergyService'); // prettier-ignore
  const noAllergies = get<NoAllergiesType>('modules/encounter/application/no-known-allergies.service', 'NoKnownAllergiesService'); // prettier-ignore
  const histories = get<HistoryType>('modules/encounter/application/patient-history.service', 'PatientHistoryService'); // prettier-ignore

  const reception = await prisma.user.findFirst({ where: { email: 'recepcion@clinica.ec' }, select: { id: true } }); // prettier-ignore
  const registrar = reception?.id ?? doctor.userId;
  const as = { userId: doctor.userId, sites: 'all' as const, signSites: 'all' as const }; // prettier-ignore
  const service = await prisma.service.findUnique({ where: { code: 'CONS-MG-PV' }, select: { id: true } }); // prettier-ignore
  const parish = await prisma.catalogConcept.findFirst({ where: { system: { code: 'DPA' }, code: { startsWith: '1701' }, validTo: null }, select: { id: true }, orderBy: { code: 'asc' } }); // prettier-ignore
  let serial = await prisma.evaluationCase.count();

  // TM-036. A script already in use keeps its key facts: the verdicts given
  // are one per fact, in order, and a changed libreto would shift them.
  for (const pick of chosen) {
    const record = records.get(pick.id)!;
    const kept = await prisma.evaluationScript.findUnique({ where: { code: record.code }, select: { facts: true } }); // prettier-ignore
    const inUse = await prisma.evaluationCase.count({ where: { evaluationId: evaluation.id, scriptCode: record.code } }); // prettier-ignore
    if (kept && inUse > 0 && JSON.stringify(kept.facts) !== JSON.stringify(record.facts)) refuse(`El libreto ${record.code} cambió sus datos clave y ya tiene casos en esta evaluación: no se mezclan.`); // prettier-ignore
  }

  const entries: string[] = [];
  const createdCases: string[] = [];
  try {
    for (const [index, pick] of chosen.entries()) {
      const sheet = kit.scripts[pick.id]!;
      const record = records.get(pick.id)!;
      const script = { title: record.title, facts: record.facts, expected: record.expected, scenario: record.scenario }; // prettier-ignore
      await prisma.evaluationScript.upsert({
        where: { code: record.code },
        create: { code: record.code, ...script },
        update: script,
      });
      let cedula = kitCedula(serial++);
      while (await prisma.patientIdentifier.findFirst({ where: { value: cedula }, select: { id: true } })) cedula = kitCedula(serial++); // prettier-ignore
      const p = sheet.patient;
      const created = await patients.create(
        {
          familyName: p.familyName,
          secondFamilyName: p.secondFamilyName || undefined,
          givenName: p.givenName,
          secondGivenName: p.secondGivenName || undefined,
          sex: p.sex,
          birthDate: new Date(`${birthDateFor(p.age, date)}T00:00:00Z`),
          birthDateEstimated: false,
          phone: `09${cedula.slice(2, 10)}`,
          residenceAddressLine: 'Paciente simulado de la evaluación',
          residenceParishConceptId: parish?.id,
          countryOfNationalityCode: 'ECU',
          identifier: { type: 'CEDULA', issuingCountry: 'ECU', value: cedula },
        } as Parameters<PatientsType['create']>[0],
        { userId: registrar },
        new Date(),
      );
      if (sheet.chart.allergies === null) {
        await noAllergies.assertNoKnownAllergies(created.id, as);
      } else {
        for (const a of sheet.chart.allergies) await allergies.record({ patientId: created.id, substanceText: a.substance, reaction: a.reaction, criticality: a.criticality }, as); // prettier-ignore
      }
      for (const h of sheet.chart.history) await histories.record({ patientId: created.id, kind: h.kind, description: h.description, relative: h.relative } as Parameters<HistoryType['record']>[0], as); // prettier-ignore
      const startsAt = wallClock(date, slots[index]!);
      const { entry } = await agenda.book(
        { siteId, practitionerId: doctor.id, patientId: created.id, startsAt, endsAt: new Date(startsAt.getTime() + SLOT_MINUTES * 60_000), bookingChannel: 'PHONE', serviceId: service?.id, reason: sheet.card } as Parameters<AgendaType['book']>[0], // prettier-ignore
        { userId: registrar } as Parameters<AgendaType['book']>[1],
      );
      entries.push(entry.id);
      const evaluationCase = await prisma.evaluationCase.create({
        data: { evaluationId: evaluation.id, practitionerUserId: doctor.userId, clinicalDate, scriptCode: record.code, position: index + 1, practice: pick.practice, patientId: created.id, agendaEntryId: entry.id }, // prettier-ignore
      });
      createdCases.push(evaluationCase.id);
    }
  } catch (error) {
    // A day half booked could not be completed: a rerun would find cases and
    // create nothing (TM-034). Undo the cases and their appointments; the
    // simulated patients stay, harmless.
    await prisma.evaluationCase.deleteMany({ where: { id: { in: createdCases } } }); // prettier-ignore
    await prisma.agendaEntry.deleteMany({ where: { id: { in: entries } } }).catch(() => undefined); // prettier-ignore
    await app.close();
    console.error(`No se pudieron crear todas las citas; se deshicieron las ${entries.length} creadas. Corra el comando otra vez.`); // prettier-ignore
    throw error;
  }
  await app.close();
  console.log(`${chosen.length} casos para ${email} el ${date} (${chosen.map((c) => codeOf(c.id)).join(', ')}):`); // prettier-ignore
  await list(entries);
} finally {
  await prisma.$disconnect();
}

/** The appointments in their order, with the card the doctor reads. */
async function list(entryIds: string[]): Promise<void> {
  const cases = await prisma.evaluationCase.findMany({
    where: { agendaEntryId: { in: entryIds } },
    orderBy: { position: 'asc' },
    select: { position: true, scriptCode: true, practice: true, agendaEntryId: true }, // prettier-ignore
  });
  const rows = [];
  for (const c of cases) {
    const entry = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: c.agendaEntryId }, select: { siteId: true, startsAt: true, reason: true, patient: { select: { givenName: true, familyName: true } } } }); // prettier-ignore
    const time = entry.startsAt.toLocaleTimeString('es-EC', { timeZone: 'America/Guayaquil', hour: '2-digit', minute: '2-digit' }); // prettier-ignore
    const patientName = `${entry.patient?.givenName ?? ''} ${entry.patient?.familyName ?? ''}`; // prettier-ignore
    console.log(`  ${c.position}. ${time}  ${c.scriptCode}${c.practice ? ' (práctica)' : ''}  ${patientName} — ${entry.reason ?? ''}`); // prettier-ignore
    rows.push({ ...c, siteId: entry.siteId, startsAt: entry.startsAt.toISOString(), patientName }); // prettier-ignore
  }
  // For the walks (`--json`): one line they can read among the logs.
  if (values.json) console.log(`KIT-JSON ${JSON.stringify(rows)}`);
}

/** A wall-clock minute of a clinical date, in America/Guayaquil. */
function wallClock(day: string, minutes: number): Date {
  return clinicTime.atWallClock(
    clinicTime.parseClinicalDate(day),
    clinicTime.WallClockTime.of(Math.floor(minutes / 60), minutes % 60),
  );
}

function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
