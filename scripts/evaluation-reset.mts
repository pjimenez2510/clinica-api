import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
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

// 1. The backup, or nothing.
log('Respaldo');
const backup = await backUp();
console.log(backup ? `  ${backup}` : '  La base no existe o está vacía: nada que respaldar.'); // prettier-ignore

// 2. The app stops only when the base is the one it serves.
const stopScript = join(LOCAL, 'apagar.sh');
const stopped = target.database === 'clinica' && existsSync(stopScript);
if (stopped) step('Apagar la clínica', [stopScript]);

// 3. Empty base with the migrations. Never `migrate dev` nor `db push`; a
// base with no tables only needs `deploy`.
const empty = tableCount() === 0;
step(
  'Base desde cero (migraciones)',
  ['pnpm', 'exec', 'prisma', 'migrate', ...(empty ? ['deploy'] : ['reset', '--force'])], // prettier-ignore
);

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
} finally {
  await clinic.$disconnect();
}

// 6. What needs the administrator as its publisher.
step('Plantillas de documentos', ['node', '--experimental-strip-types', 'prisma/seed-document-templates.mts']); // prettier-ignore
step('Aviso de privacidad (texto de prueba)', ['node', '--experimental-strip-types', 'prisma/seed-privacy.mts']); // prettier-ignore

console.log(`
Listo en ${Math.round((Date.now() - started) / 1000)} s. Base «${target.database}»:
  ${CLINIC.name} · ${CLINIC.siteName} · RUC ${RESET_RUC} · SRI en pruebas · punto 001-001, secuenciales desde 1
  Cuentas (todas con la clave que escribió):
    ${ADMIN_EMAIL.padEnd(26)} Administración
${staff.map((a) => `    ${a.email.padEnd(26)} ${a.firstName} ${a.lastName}`).join('\n')}
  Más personal para otra clínica:  pnpm evaluacion:personal 2
  Falta, en Administración: cargar el certificado de firma, declarar el perfil fiscal
  (contabilidad/RIMPE) y la razón social, y la dirección de la sede (dicen «${'COMPLETAR'}»).
  ${backup ? `Respaldo: ${backup}` : ''}`);

if (stopped) {
  const startScript = join(LOCAL, 'arrancar.sh');
  if (existsSync(startScript)) {
    log('Encender la clínica (Ctrl+C la apaga)');
    spawnSync(startScript, [], { stdio: 'inherit' });
  }
}

/** Tables in the public schema; 0 also when the base does not exist yet. */
function tableCount(): number {
  const result = spawnSync('docker', ['exec', POSTGRES_CONTAINER, 'psql', '-U', dbUser, '-d', target!.database, '-tAc', "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"], { encoding: 'utf8' }); // prettier-ignore
  return result.status === 0 ? Number(result.stdout.trim()) : 0;
}

/** `pg_dump` inside the PostgreSQL container, gzipped; null when the base does not exist or is empty. */
async function backUp(): Promise<string | null> {
  const exists = spawnSync('docker', ['exec', POSTGRES_CONTAINER, 'psql', '-U', dbUser, '-d', 'postgres', '-tAc', `SELECT 1 FROM pg_database WHERE datname = '${target!.database}'`], { encoding: 'utf8' }); // prettier-ignore
  if (exists.status !== 0) fail(`No se pudo consultar PostgreSQL en el contenedor ${POSTGRES_CONTAINER}: ${exists.stderr}`); // prettier-ignore
  if (exists.stdout.trim() !== '1' || tableCount() === 0) return null;

  mkdirSync(BACKUPS, { recursive: true });
  const file = join(BACKUPS, backupFileName(target!.database, new Date()));
  const dump = spawn('docker', ['exec', POSTGRES_CONTAINER, 'pg_dump', '-U', dbUser, '--clean', '--if-exists', '--no-owner', '-d', target!.database], { stdio: ['ignore', 'pipe', 'inherit'] }); // prettier-ignore
  const exited = new Promise<number | null>((resolve) => dump.on('close', resolve)); // prettier-ignore
  await pipeline(
    dump.stdout,
    createGzip(),
    createWriteStream(file, { flags: 'wx' }),
  );
  if ((await exited) !== 0 || statSync(file).size === 0) {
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
  process.exit(1);
}
