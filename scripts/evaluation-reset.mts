import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { createGzip } from 'node:zlib';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { syncAuthorisation } from '../prisma/seed-authorisation.mts';
import { seedBilling } from '../prisma/seed-billing.mts';
import { seedClinicalCatalogues } from '../prisma/seed-clinical-catalogues.mts';
import { seedCountries } from '../prisma/seed-countries.mts';
import { seedRdacaa } from '../prisma/seed-rdacaa.mts';

import {
  checkedPassword,
  ensureAdmin,
  ensureClinic,
  ensureStaff,
  hashPassword,
} from './evaluation/clinic-staff.mts';
import {
  ADMIN_EMAIL,
  CLINIC,
  RESET_RUC,
  backupFileName,
  databaseOf,
  refusalToReset,
  type StaffAccount,
} from './evaluation/reset-plan.mts';

/**
 * `pnpm evaluacion:reiniciar [--si] [--clave=…]` — BACKS UP and then WIPES the
 * database in DATABASE_URL, leaving only the parametrisation (catalogues,
 * roles, tariff, templates, configuration), «Clínica 1» with one site and RUC
 * 2101031025001, the administrator and the staff numbered 1. No patients, no
 * agenda, no payments, no vouchers, no signing certificate.
 *
 * Guide: clinica-docs/REINICIO-EVALUACION.md.
 */
/** Set once the app was stopped, so a failure says how to switch it back on. */
let stoppedApp = false;

const { values } = (() => {
  try {
    return parseArgs({
      options: {
        si: { type: 'boolean', default: false },
        clave: { type: 'string' },
      },
      strict: true,
    });
  } catch {
    return fail('Uso: pnpm evaluacion:reiniciar [--si] [--clave=<clave inicial>]'); // prettier-ignore
  }
})();

const POSTGRES_CONTAINER = process.env.POSTGRES_CONTAINER ?? 'clinica-postgres';
const LOCAL = join(homedir(), 'clinica-local');
const BACKUPS = join(LOCAL, 'respaldos');

const url = process.env.DATABASE_URL;
const target = databaseOf(url);
if (!target) fail('DATABASE_URL no nombra una base.');
const dbUser = decodeURIComponent(new URL(url!).username || 'clinica');

// Refused before asking anything: a wrong target never reaches the prompt.
const early = refusalToReset({ ...target, sriEnvironment: process.env.SRI_ENVIRONMENT, confirmed: true }); // prettier-ignore
if (early) fail(early);

const started = Date.now();
const prompt = createInterface({
  input: process.stdin,
  output: process.stdout,
});
let password: string;
try {
  password = checkedPassword(
    values.clave ??
      process.env.EVALUACION_CLAVE ??
      (await prompt.question('Clave inicial de todas las cuentas (12 caracteres o más): ')), // prettier-ignore
  );
} catch (error) {
  prompt.close();
  fail((error as Error).message);
}
const confirmed =
  values.si ||
  (await prompt.question(`Esto BORRA la base «${target.database}» (tras respaldarla). Escriba BORRAR para seguir: `)) === 'BORRAR'; // prettier-ignore
prompt.close();
const refusal = refusalToReset({ ...target, sriEnvironment: process.env.SRI_ENVIRONMENT, confirmed }); // prettier-ignore
if (refusal) fail(refusal);

// The seeds refuse a production NODE_ENV to protect a real clinic's data; this
// base was just named, confirmed and backed up.
const childEnv = { ...process.env, NODE_ENV: 'development' };

// 0. The container that is backed up must be the server Prisma will wipe:
// a tunnel or another PostgreSQL on 5432 would back up one base and erase
// another.
await assertSameServer();

// 1. The backup, or nothing.
log('Respaldo');
const exists = databaseExists();
const empty = !exists || tableCount() === 0;
const backup = empty ? null : await backUp();
console.log(backup ? `  ${backup}` : '  La base no existe o está vacía: nada que respaldar.'); // prettier-ignore

// What this RUC already sent from point 001-001: the SRI keeps those numbers,
// and the new base must not issue them again (error 45, SRI-109).
const usedSequentials = empty ? new Map<string, number>() : lastSequentials();

// 2. The app stops only when it was running and serves this base.
const stopScript = join(LOCAL, 'apagar.sh');
const wasRunning =
  target.database === 'clinica' &&
  existsSync(stopScript) &&
  spawnSync('pgrep', ['-f', 'clinica-local/arrancar.sh']).status === 0;
if (wasRunning) {
  step('Apagar la clínica', [stopScript]);
  stoppedApp = true;
}

// 3. Empty base with the migrations. Never `migrate dev` nor `db push`; a
// base with no tables only needs `deploy`. The job queue lives outside
// `public` and would keep retrying vouchers that no longer exist.
step(
  'Base desde cero (migraciones)',
  ['pnpm', 'exec', 'prisma', 'migrate', ...(empty ? ['deploy'] : ['reset', '--force'])], // prettier-ignore
);
psql(target.database, 'DROP SCHEMA IF EXISTS pgboss CASCADE');

// 4. Parametrisation only.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); // prettier-ignore
try {
  log('Roles y permisos, países, RDACAA, tarifario, exámenes y catálogos clínicos'); // prettier-ignore
  await syncAuthorisation(prisma);
  await seedCountries(prisma);
  await seedRdacaa(prisma);
  await seedBilling(prisma);
  await seedClinicalCatalogues(prisma);
} finally {
  await prisma.$disconnect();
}
const seeds: [string, string[]][] = [
  ['DPA (provincias, cantones, parroquias)', ['seed-dpa.mts']],
  ['CIE-10', ['seed-cie10.mts']],
  ['Especialidades', ['seed-specialties.mts']],
  ['Consultas de cada especialidad en el tarifario', ['seed-billing.mts']],
  ['Feriados y parámetros', ['seed-configuration.mts']],
];
for (const [label, args] of seeds) {
  step(label, ['node', '--experimental-strip-types', `prisma/${args[0]}`, ...args.slice(1)]); // prettier-ignore
}

// 5. The clinic, the administrator and staff 1.
let staff: StaffAccount[] = [];
const clinic = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); // prettier-ignore
try {
  log(`${CLINIC.name}, su sede y el personal 1`);
  const { siteId } = await ensureClinic(clinic);
  const passwordHash = await hashPassword(password);
  await ensureAdmin(clinic, passwordHash);
  staff = await ensureStaff(clinic, 1, siteId, passwordHash, new Date());
  await carrySequentials(clinic, siteId, usedSequentials);
} finally {
  await clinic.$disconnect();
}

// 6. What needs the administrator as its publisher.
step('Plantillas de documentos', ['node', '--experimental-strip-types', 'prisma/seed-document-templates.mts']); // prettier-ignore
step('Aviso de privacidad (texto de prueba)', ['node', '--experimental-strip-types', 'prisma/seed-privacy.mts']); // prettier-ignore

console.log(`
Listo en ${Math.round((Date.now() - started) / 1000)} s. Base «${target.database}»:
  ${CLINIC.name} · ${CLINIC.siteName} · RUC ${RESET_RUC} · SRI en pruebas · punto 001-001
  Próxima factura: ${(usedSequentials.get('01') ?? 0) + 1} · próxima nota de crédito: ${(usedSequentials.get('04') ?? 0) + 1}${usedSequentials.size > 0 ? ' (continúa lo que esta base ya mandó al SRI)' : ''}
  Cuentas (todas con la clave que escribió):
    ${ADMIN_EMAIL.padEnd(26)} Administración
${staff.map((a) => `    ${a.email.padEnd(26)} ${a.firstName} ${a.lastName}`).join('\n')}
  Más personal para otra clínica:  pnpm evaluacion:personal 2
  Falta, en Administración: cargar el certificado de firma, declarar el perfil fiscal
  (contabilidad/RIMPE) y la razón social, y la dirección de la sede (dicen «${'COMPLETAR'}»).
  Falta, en Personal: el registro ACESS de cada médico. Sin él no se emite receta.
  ${backup ? `Respaldo: ${backup}` : ''}`);

if (stoppedApp) {
  const startScript = join(LOCAL, 'arrancar.sh');
  if (existsSync(startScript)) {
    log('Encender la clínica (Ctrl+C la apaga)');
    spawnSync(startScript, [], { stdio: 'inherit' });
  }
}

/** Runs one statement in the container; fails loudly instead of guessing. */
function psql(database: string, sql: string): string {
  const result = spawnSync('docker', ['exec', POSTGRES_CONTAINER, 'psql', '-U', dbUser, '-d', database, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], { encoding: 'utf8' }); // prettier-ignore
  if (result.status !== 0) fail(`PostgreSQL en ${POSTGRES_CONTAINER} respondió con error: ${result.stderr.trim()}`); // prettier-ignore
  return result.stdout.trim();
}

function databaseExists(): boolean {
  return psql('postgres', `SELECT 1 FROM pg_database WHERE datname = '${target!.database}'`) === '1'; // prettier-ignore
}

function tableCount(): number {
  return Number(psql(target!.database, "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")); // prettier-ignore
}

/** Same start time through the container and through DATABASE_URL, or stop. */
async function assertSameServer(): Promise<void> {
  const viaContainer = psql('postgres', 'SELECT pg_postmaster_start_time()::text'); // prettier-ignore
  const server = new URL(url!);
  server.pathname = '/postgres';
  const probe = new PrismaClient({ adapter: new PrismaPg({ connectionString: server.toString() }) }); // prettier-ignore
  try {
    const [row] = await probe.$queryRawUnsafe<{ t: string }[]>('SELECT pg_postmaster_start_time()::text AS t'); // prettier-ignore
    if (row?.t !== viaContainer) {
      fail(`DATABASE_URL no apunta al PostgreSQL del contenedor ${POSTGRES_CONTAINER}: no se respalda una base para borrar otra.`); // prettier-ignore
    }
  } finally {
    await probe.$disconnect();
  }
}

/**
 * The largest sequential per voucher type this RUC used from 001-001, read
 * from the access keys (positions 11-23 RUC, 25-30 series, 31-39 sequential).
 */
function lastSequentials(): Map<string, number> {
  const has = psql(target!.database, "SELECT to_regclass('public.electronic_voucher') IS NOT NULL"); // prettier-ignore
  if (has !== 't') return new Map();
  const rows = psql(target!.database, `SELECT document_type || '|' || max(substring(access_key, 31, 9)::int) FROM electronic_voucher WHERE substring(access_key, 11, 13) = '${RESET_RUC}' AND substring(access_key, 25, 6) = '001001' GROUP BY document_type`); // prettier-ignore
  return new Map(
    rows
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [type, last] = line.split('|');
        return [type!, Number(last)] as const;
      }),
  );
}

/** BI-308, BI-309: the new point starts after what the SRI already holds. */
async function carrySequentials(
  db: PrismaClient,
  siteId: string,
  used: Map<string, number>,
): Promise<void> {
  if (used.size === 0) return;
  const point = await db.emissionPoint.findUniqueOrThrow({ where: { siteId_code: { siteId, code: '001' } } }); // prettier-ignore
  const admin = await db.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } }); // prettier-ignore
  for (const [documentType, last] of used) {
    await db.emissionPointNumbering.create({
      data: {
        emissionPointId: point.id,
        documentType,
        nextSequential: last + 1,
        previousSystemLast: last,
        reason: 'Reinicio de evaluación: continúa los secuenciales ya enviados al SRI de pruebas', // prettier-ignore
        changedById: admin.id,
        changedAt: new Date(),
      },
    });
  }
}

/** `pg_dump` inside the PostgreSQL container, gzipped and checked whole. */
async function backUp(): Promise<string> {
  mkdirSync(BACKUPS, { recursive: true });
  const file = join(BACKUPS, backupFileName(target!.database, new Date()));
  const dump = spawn('docker', ['exec', POSTGRES_CONTAINER, 'pg_dump', '-U', dbUser, '--clean', '--if-exists', '--no-owner', '-d', target!.database], { stdio: ['ignore', 'pipe', 'inherit'] }); // prettier-ignore
  const exited = new Promise<number | null>((resolve) => dump.on('close', resolve)); // prettier-ignore
  await pipeline(
    dump.stdout,
    createGzip(),
    createWriteStream(file, { flags: 'wx' }),
  );
  // A dump that stopped half way still gzips fine: its last line says so.
  const tail = spawnSync('sh', ['-c', 'gzip -cd "$1" | tail -c 200', 'sh', file], { encoding: 'utf8' }); // prettier-ignore
  if (
    (await exited) !== 0 ||
    tail.status !== 0 ||
    !tail.stdout.includes('PostgreSQL database dump complete')
  ) {
    // prettier-ignore
    fail(`El respaldo falló (${file}): no se borró nada.`);
  }
  return file;
}

function step(label: string, command: string[]): void {
  log(label);
  const result = spawnSync(command[0]!, command.slice(1), { stdio: 'inherit', env: childEnv }); // prettier-ignore
  if (result.status !== 0) fail(`Falló: ${label}`);
}

function log(label: string): void {
  console.log(`\n▶ ${label}  (${Math.round((Date.now() - started) / 1000)} s)`);
}

function fail(message: string): never {
  console.error(message);
  if (stoppedApp) console.error('La clínica quedó apagada: enciéndala con ~/clinica-local/arrancar.sh'); // prettier-ignore
  process.exit(1);
}
