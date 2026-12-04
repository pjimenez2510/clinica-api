import { NestFactory } from '@nestjs/core';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

import type { AppModule as AppModuleType } from '../src/app.module.ts';
import {
  ALLOW_SHARED_FLAG,
  THESIS_DATABASES,
} from '../scripts/dev-api-target.mts';
import { installMovableClock } from '../scripts/evaluation/movable-clock.mts';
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
 * refuses `SRI_ALLOW_REMOTE=true`, and no AI service is ever called (the
 * process turns `ASSISTANT_ALLOW_REMOTE` off for itself all the same).
 *
 * After the run, the API of that database signs the invoices' vouchers and
 * sends them to the SRI its `.env` names — in a branch, the local double.
 */
if (process.env.NODE_ENV === 'production') {
  console.error('db:seed:demo es sólo de desarrollo.');
  process.exit(1);
}
const { values } = parseArgs({
  options: {
    dias: { type: 'string', default: '120' },
    'sin-hoy': { type: 'boolean', default: false },
    // Seconds to wait for the SRI to authorise the invoices to credit.
    'espera-sri': { type: 'string', default: '90' },
    [ALLOW_SHARED_FLAG.slice(2)]: { type: 'boolean', default: false },
  },
  strict: true,
});
const days = Number(values.dias);
if (!Number.isInteger(days) || days < 0 || days > 400) {
  console.error('--dias debe ser un entero entre 0 y 400.');
  process.exit(1);
}
const database = /\/([^/?]+)(?:\?|$)/.exec(process.env.DATABASE_URL ?? '')?.[1];
const refusal =
  !database ? 'DATABASE_URL no nombra una base.'
  : THESIS_DATABASES.includes(database) ? `«${database}» es una base de la tesis (PROYECTO/): nada de CLINICA la toca.`
  : database === 'clinica_dev' && !values[ALLOW_SHARED_FLAG.slice(2)] ? `«clinica_dev» es la base de main: sólo con ${ALLOW_SHARED_FLAG}.`
  : !/^clinica_[a-z0-9_]+$/.test(database) ? `«${database}» no es una base de desarrollo (clinica_<tema>).`
  : process.env.SRI_ALLOW_REMOTE === 'true' ? 'SRI_ALLOW_REMOTE=true: la semilla no corre contra un SRI que no sea el doble local.'
  : null; // prettier-ignore
if (refusal) {
  console.error(`db:seed:demo: ${refusal}`);
  process.exit(1);
}
process.env.ASSISTANT_ALLOW_REMOTE = 'false';
// The services log every write; the summary at the end is what matters here.
process.env.LOG_LEVEL = 'warn';

// The queues and timers of the context see the moved clock and schedule
// themselves days ahead; node warns once per timer. Nothing to act on.
process.removeAllListeners('warning');
process.on('warning', (warning) => {
  if (warning.name !== 'TimeoutOverflowWarning') console.warn(warning);
});

const clock = installMovableClock();
const compiled = createRequire(import.meta.url);
const load = <T,>(path: string, name: string): T =>
  (compiled(`../dist/${path}.js`) as Record<string, T>)[name]!;
const AppModule = load<typeof AppModuleType>('app.module', 'AppModule');
const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] }); // prettier-ignore
const get = <T,>(path: string, name: string): T =>
  app.get(load<new (...args: never[]) => T>(path, name), { strict: false });

const services: DemoServices = {
  prisma: get('shared/infrastructure/prisma/prisma.service', 'PrismaService'),
  money: load('modules/billing/domain/money', 'Money'),
  agenda: get('modules/agenda/application/agenda.service', 'AgendaService'),
  board: get('modules/agenda/application/board.service', 'BoardService'),
  encounters: get('modules/encounter/application/encounter.service', 'EncounterService'), // prettier-ignore
  exits: get('modules/encounter/application/encounter-exit.service', 'EncounterExitService'), // prettier-ignore
  notes: get('modules/encounter/application/clinical-note.service', 'ClinicalNoteService'), // prettier-ignore
  coding: get('modules/encounter/application/clinical-coding.service', 'ClinicalCodingService'), // prettier-ignore
  screening: get('modules/encounter/application/violence-screening.service', 'ViolenceScreeningService'), // prettier-ignore
  allergies: get('modules/encounter/application/patient-allergy.service', 'PatientAllergyService'), // prettier-ignore
  noAllergies: get('modules/encounter/application/no-known-allergies.service', 'NoKnownAllergiesService'), // prettier-ignore
  histories: get('modules/encounter/application/patient-history.service', 'PatientHistoryService'), // prettier-ignore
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
}
