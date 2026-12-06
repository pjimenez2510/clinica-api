import { NestFactory } from '@nestjs/core';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

import type { AppModule as AppModuleType } from '../src/app.module.ts';
import pg from 'pg';

import {
  ALLOW_SHARED_FLAG,
  branchDatabaseRefusal,
} from '../scripts/dev-api-target.mts';
import { installMovableClock } from '../scripts/evaluation/movable-clock.mts';
import { MAX_DEMO_DAYS } from '../scripts/demo/plan.mts';
import { seedDemo, type DemoServices } from '../scripts/demo/seeder.mts';

/**
 * `pnpm db:seed:demo [--dias N]` — a busy clinic to look at: ~200 invented
 * patients, N past days (120 by default) of appointments with every ending,
 * signed consultations with diagnoses, prescriptions, orders and results,
 * certificates and referrals, caja with several payers, balances and daily
 * closes; and today's board in every state. Plan: planes/feat-semilla-demo.md.
 *
 * ADDS TO WHAT IS THERE AND REPEATS WITHOUT DUPLICATING: a day already seeded
 * is skipped. Written through the application services of `dist/` (run
 * `pnpm build` first) with the clock moved to each instant.
 *
 * WHERE. A branch database (`clinica_<tema>`); main's `clinica_dev` only with
 * `--i-know-this-is-the-shared-db`, which is how the principal loads it once
 * merged; never a database of the thesis. Nothing leaves the machine: it
 * refuses `SRI_ALLOW_REMOTE=true`, and the assistant is off in its process.
 *
 * The vouchers are signed here at the end and sent by the API of that
 * database to the SRI its `.env` names — in a branch, the local double. Run
 * it with that API up, or the credit notes wait for nothing.
 */
if (process.env.NODE_ENV === 'production') {
  console.error('db:seed:demo es sólo de desarrollo.');
  process.exit(1);
}
const { values } = parseArgs({
  options: {
    dias: { type: 'string', default: '120' },
    'sin-hoy': { type: 'boolean', default: false },
    'firmar-con-el-certificado-activo': { type: 'boolean', default: false },
    // Seconds to wait for the SRI to authorise the invoices to credit.
    'espera-sri': { type: 'string', default: '90' },
    [ALLOW_SHARED_FLAG.slice(2)]: { type: 'boolean', default: false },
  },
  strict: true,
});
const days = Number(values.dias);
if (!Number.isInteger(days) || days < 0 || days > MAX_DEMO_DAYS) {
  console.error(`--dias debe ser un entero entre 0 y ${MAX_DEMO_DAYS}.`);
  process.exit(1);
}
const database = /\/([^/?]+)(?:\?|$)/.exec(process.env.DATABASE_URL ?? '')?.[1];
const shared = database === 'clinica_dev';
const refusal =
  !database ? 'DATABASE_URL no nombra una base.'
  : shared && !values[ALLOW_SHARED_FLAG.slice(2)] ? `«clinica_dev» es la base de main: sólo con ${ALLOW_SHARED_FLAG}.`
  : branchDatabaseRefusal(database, { allowShared: shared })
  ?? (process.env.SRI_ALLOW_REMOTE === 'true' ? 'SRI_ALLOW_REMOTE=true: la semilla no corre contra un SRI que no sea el doble local.' : null); // prettier-ignore
if (refusal) {
  console.error(`db:seed:demo: ${refusal}`);
  process.exit(1);
}
// This process is a writer, not an API: none of AppModule's background work
// runs here with the clock moved. The voucher queue stays with the API of the
// database (the seed only prepares and signs, at the real time, at the end);
// the assistant is off, and its switches that need it, too. Nothing it would
// say reaches the screens of that API: its live events go to a channel of
// their own.
Object.assign(process.env, {
  SRI_QUEUE_ENABLED: 'false',
  ASSISTANT_ENABLED: 'false',
  ASSISTANT_ALLOW_REMOTE: 'false',
  ASSISTANT_FINAL_PASS: 'false',
  ASSISTANT_FINAL_TURNS_READING: 'false',
  ASSISTANT_WHOLE_PASS: 'false',
  ASSISTANT_AUDIO_RETENTION: 'false',
  ASSISTANT_CONSULTATION_VITALS: 'false',
  ASSISTANT_CONSULTATION_VITALS_REMOTE: 'false',
  LIVE_EVENTS_CHANNEL: `clinica:live-events:seed-demo:${process.pid}`,
  // The services log every write; the summary at the end is what matters.
  LOG_LEVEL: 'warn',
});
// AS-619. The assistant's sweeps run in whichever process holds its lock.
// Held here for the run, if the API does not hold it already, so this process
// never becomes that one.
const assistantLock = new pg.Client({ connectionString: process.env.DATABASE_URL }); // prettier-ignore
await assistantLock.connect();
await assistantLock.query('SELECT pg_try_advisory_lock(hashtext($1))', [
  'clinica:assistant:singleton',
]);

const clock = installMovableClock();
const compiled = createRequire(import.meta.url);
const load = <T,>(path: string, name: string): T =>
  (compiled(`../dist/${path}.js`) as Record<string, T>)[name]!;
// AU-102 (D-439 §1). A writer with no person behind it: as `clinica_app`
// (DB_SESSION_ROLE of the development `.env`) with no site scope, the five
// tables of each site read empty and refuse its rows. It writes as the owner,
// like the seeds. Before AppModule is loaded: its configuration reads it then.
process.env.DB_SESSION_ROLE = '';
const AppModule = load<typeof AppModuleType>('app.module', 'AppModule');
const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] }); // prettier-ignore
const get = <T,>(path: string, name: string): T =>
  app.get(load<new (...args: never[]) => T>(path, name), { strict: false });

const services: DemoServices = {
  prisma: get('shared/infrastructure/prisma/prisma.service', 'PrismaService'),
  money: load('modules/billing/domain/money', 'Money'),
  booking: get('modules/agenda/application/booking.service', 'BookingService'),
  agenda: get(
    'modules/agenda/application/agenda-flow.service',
    'AgendaFlowService',
  ),
  board: get('modules/agenda/application/board.service', 'BoardService'),
  encounters: get('modules/encounter/application/encounter.service', 'EncounterService'), // prettier-ignore
  exits: get('modules/encounter/application/encounter-exit.service', 'EncounterExitService'), // prettier-ignore
  notes: get('modules/encounter/application/clinical-note.service', 'ClinicalNoteService'), // prettier-ignore
  coding: get('modules/encounter/application/clinical-coding.service', 'ClinicalCodingService'), // prettier-ignore
  screening: get('modules/encounter/application/violence-screening.service', 'ViolenceScreeningService'), // prettier-ignore
  allergies: get('modules/clinical-record/application/patient-allergy.service', 'PatientAllergyService'), // prettier-ignore
  noAllergies: get('modules/clinical-record/application/no-known-allergies.service', 'NoKnownAllergiesService'), // prettier-ignore
  histories: get('modules/clinical-record/application/patient-history.service', 'PatientHistoryService'), // prettier-ignore
  referrals: get('modules/encounter/application/referral.service', 'ReferralService'), // prettier-ignore
  prescriptions: get('modules/prescription/application/prescription.service', 'PrescriptionService'), // prettier-ignore
  orders: get('modules/orders/application/service-order.service', 'ServiceOrderService'), // prettier-ignore
  reports: get('modules/orders/application/diagnostic-report.service', 'DiagnosticReportService'), // prettier-ignore
  certificates: get('modules/certificates/application/certificate.service', 'CertificateService'), // prettier-ignore
  checkout: get('modules/billing/application/encounter-checkout.service', 'EncounterCheckoutService'), // prettier-ignore
  invoicing: get('modules/billing/application/invoicing.service', 'InvoicingService'), // prettier-ignore
  accounts: get('modules/billing/application/patient-account.service', 'PatientAccountService'), // prettier-ignore
  cash: get('modules/billing/application/cash.service', 'CashService'),
  creditNotes: get('modules/billing/application/credit-note.service', 'CreditNoteService'), // prettier-ignore
  dispatch: get('modules/sri/application/voucher-dispatch.service', 'VoucherDispatchService'), // prettier-ignore
  patients: get('modules/patients/application/patients.service', 'PatientsService'), // prettier-ignore
};

const started = performance.now();
const elapsed = () => `${Math.round((performance.now() - started) / 1000)} s`;
try {
  console.log(`Semilla de demostración en «${database}»: ${days} días hacia atrás${values['sin-hoy'] ? '' : ' y hoy'}.`); // prettier-ignore
  const summary = await seedDemo(services, {
    days,
    clock,
    today: !values['sin-hoy'],
    signWithActiveCertificate: values['firmar-con-el-certificado-activo'],
    passwordHashing: { UNUSABLE_PASSWORD_HASH: load<string>('modules/auth/domain/password-hashing', 'UNUSABLE_PASSWORD_HASH') }, // prettier-ignore
    attendance: { ATTEND_PERMISSION: load('shared/authorisation/attendance', 'ATTEND_PERMISSION'), canAttendAt: load('shared/authorisation/attendance', 'canAttendAt') }, // prettier-ignore
    // Test-only (test/integration/seed-demo.spec.ts): run as if on a later day.
    shiftMs: Number(process.env.DEMO_SHIFT_DAYS ?? 0) * 86_400_000,
    authorisationWaitMs: Math.max(0, Number(values['espera-sri']) || 0) * 1000,
    log: (line) => console.log(`  · ${line} (${elapsed()})`),
  });
  const list = (record: Record<string, number>) =>
    Object.entries(record).map(([k, n]) => `${n} ${k}`).join(', ') || 'nada'; // prettier-ignore
  console.log(`\nPacientes nuevos: ${summary.patientsCreated}. Días sembrados: ${summary.daysSeeded} (ya estaban: ${summary.daysSkipped}).`); // prettier-ignore
  console.log(`Citas pasadas: ${list(summary.visits)}.`);
  console.log(`Firmadas ${summary.signed} · facturas ${summary.invoices} · pagos ${summary.payments} · resultados ${summary.results} · certificados ${summary.certificates} · referencias ${summary.referrals} · cierres de caja ${summary.cashCloses} · notas de crédito ${summary.creditNotes}.`); // prettier-ignore
  console.log(`Hoy: ${list(summary.today)}.`);
  if (Object.keys(summary.omitted).length > 0) {
    console.log(
      '\nLo que la aplicación no admitió (la visita siguió sin ello, o no se hizo):',
    );
    for (const [reason, n] of Object.entries(summary.omitted)) console.log(`  - ${n} × ${reason}`); // prettier-ignore
  }
  if (summary.refused > 0) {
    console.log(`\nLa aplicación rechazó ${summary.refused}; las primeras:`);
    for (const r of summary.refusals) console.log(`  - ${r}`);
  }
  console.log(`\nListo en ${elapsed()}. Los comprobantes los firma y envía la API de esta base.`); // prettier-ignore
} finally {
  clock.uninstall();
  await app.close();
  await assistantLock.end();
}
