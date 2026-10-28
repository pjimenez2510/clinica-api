import { spawnSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { parseArgs } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';

import { PASSWORD_HASHING } from '../src/modules/auth/domain/password-hashing.ts';

import { passwordsFor, type Passwords } from './evaluation/passwords.mts';
import { osUserOf } from './evaluation/test-marks.mts';
import {
  EVALUATION_MARK,
  refusalToWipe,
  type DatabaseFacts,
} from './evaluation/wipe-guard.mts';

/**
 * `pnpm db:evaluacion --si-borrar=<base>` — WIPES the database in DATABASE_URL and
 * loads everything a clinic needs to be evaluated with doctors: catalogues,
 * sites, staff, the establishment with the author's RUC, ~40 patients with
 * months of signed history, and today's and this week's agenda.
 *
 * Guide: clinica-docs/DATOS-EVALUACION.md. The history is seeded through the
 * application services (`evaluation/seed-history.mts`), so it needs `dist/`
 * (`pnpm build`).
 *
 * Passwords (`evaluation/passwords.mts`): in production a random one per
 * account, printed once; locally `--clave-desarrollo` or EVALUACION_CLAVE.
 */
const { values } = (() => {
  try {
    return parseArgs({
      options: {
        'si-borrar': { type: 'string' },
        'clave-desarrollo': { type: 'boolean', default: false },
      },
      strict: true,
    });
  } catch {
    return fail(
      'Uso: pnpm db:evaluacion --si-borrar=<nombre de la base> [--clave-desarrollo]',
    );
  }
})();

/** The SRI's RUC for the clinic's invoices (author, 16-10-2026). */
export const EVALUATION_RUC = '2101031025001';
const TO_COMPLETE = 'COMPLETAR';

const database = /\/([^/?]+)(?:\?|$)/.exec(process.env.DATABASE_URL ?? '')?.[1];
if (!database) fail('DATABASE_URL no nombra una base.');
// Decided before anything is wiped: a refused option leaves the base intact.
const production = process.env.NODE_ENV === 'production';
try {
  passwordsFor([], {
    production,
    development: values['clave-desarrollo'],
    shared: process.env.EVALUACION_CLAVE,
  });
} catch (error) {
  fail((error as Error).message);
}

const started = Date.now();
// The seeds refuse a production NODE_ENV to protect a real clinic's data. Here
// the operator has just named this database to be wiped, and wipe-guard
// checked it holds nothing real.
const childEnv = {
  ...process.env,
  NODE_ENV: 'development',
  SEED_AGENDA_SAMPLE: 'off',
};

// What the base holds, read before anything is touched (wipe-guard.mts).
const probe = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const count = (sql: string) =>
  probe.$queryRawUnsafe<{ n: number }[]>(sql).then((rows) => rows[0]?.n ?? 0, () => 0); // prettier-ignore
const facts: DatabaseFacts = {
  tables: await count(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`), // prettier-ignore
  clinicalRows: (await count('SELECT count(*)::int AS n FROM patient')) + (await count('SELECT count(*)::int AS n FROM encounter')), // prettier-ignore
  mark: await probe.$queryRaw<{ mark: string | null }[]>`SELECT shobj_description(oid, 'pg_database') AS mark FROM pg_database WHERE datname = current_database()`.then((rows) => rows[0]?.mark ?? null), // prettier-ignore
  signingCertificates: await count(
    'SELECT count(*)::int AS n FROM signing_certificate',
  ),
  authorisedVouchers: await count(`SELECT count(*)::int AS n FROM electronic_voucher WHERE status = 'AUTHORISED'`), // prettier-ignore
};
await probe.$disconnect();
const refusal = refusalToWipe(
  { database, confirmed: values['si-borrar'], sriEnvironment: process.env.SRI_ENVIRONMENT }, // prettier-ignore
  facts,
);
if (refusal) fail(refusal);
const tables = facts.tables;
step(
  tables === 0 ? 'Base vacía: migraciones' : 'Base desde cero (borra y migra)',
  [
    'pnpm',
    'exec',
    'prisma',
    'migrate',
    tables === 0 ? 'deploy' : 'reset',
    ...(tables === 0 ? [] : ['--force']),
  ],
);
const seeds: [string, string][] = [
  [
    'Usuarios, roles, países, RDACAA, tarifario y catálogos clínicos',
    'seed.mts',
  ],
  ['DPA (provincias, cantones, parroquias)', 'seed-dpa.mts'],
  ['CIE-10', 'seed-cie10.mts'],
  ['Sedes, consultorios, profesionales y horarios', 'seed-agenda.mts'],
  ['Establecimiento y puntos de emisión', 'seed-organization.mts'],
  ['Personal (ACESS, especialidades, duraciones)', 'seed-staff.mts'],
  ['Especialidades', 'seed-specialties.mts'],
  ['Tarifario', 'seed-billing.mts'],
  ['Configuración', 'seed-configuration.mts'],
  ['Privacidad', 'seed-privacy.mts'],
  ['Plantillas de documentos', 'seed-document-templates.mts'],
  ['Identidad', 'seed-identity.mts'],
];
for (const [label, file] of seeds) {
  step(label, ['node', '--experimental-strip-types', `prisma/${file}`]);
}

let passwords: Passwords | undefined;
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
try {
  log('Establecimiento con el RUC de facturación');
  // Fiscal data the author has not given yet are marked, not invented; the
  // fiscal profile stays undeclared so the administrator states it on screen.
  await prisma.establishment.updateMany({
    data: {
      ruc: EVALUATION_RUC,
      legalName: `${TO_COMPLETE} razón social`,
      headOfficeAddress: `${TO_COMPLETE} dirección matriz`,
      fiscalProfileDeclaredAt: null,
    },
  });
} finally {
  await prisma.$disconnect();
}

step('Pacientes, historia y agenda (por los casos de uso)', [
  'node',
  '--experimental-strip-types',
  'scripts/evaluation/seed-history.mts',
]);

// The passwords last: if anything above failed, no account was left with a
// password nobody saw. Then the mark that lets this command wipe it again.
const accounts = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
try {
  const users = await accounts.user.findMany({ select: { id: true, email: true }, orderBy: { email: 'asc' } }); // prettier-ignore
  passwords = passwordsFor(
    users.map((u) => u.email),
    { production, development: values['clave-desarrollo'], shared: process.env.EVALUACION_CLAVE }, // prettier-ignore
  );
  log(`Claves: ${{ random: 'aleatorias, una por cuenta', shared: 'EVALUACION_CLAVE', development: 'la de desarrollo' }[passwords.kind]}`); // prettier-ignore
  for (const user of users) {
    const passwordHash = await argon2.hash(passwords.byEmail.get(user.email)!, {
      type: argon2.argon2id,
      memoryCost: PASSWORD_HASHING.memoryCost,
      timeCost: PASSWORD_HASHING.timeCost,
      parallelism: PASSWORD_HASHING.parallelism,
    });
    await accounts.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });
  }
  await accounts.$executeRawUnsafe(`COMMENT ON DATABASE "${database}" IS '${EVALUATION_MARK}'`); // prettier-ignore
  // EN-316 (D-310 §5). The base this command seeds is an evaluation base: its
  // corrections of vital signs may be marked as tests.
  await accounts.evaluationDatabase.create({
    data: { databaseName: database, declaredFromOsUser: osUserOf(process.env, userInfo().username, process.getuid?.() ?? -1) }, // prettier-ignore
  });
} finally {
  await accounts.$disconnect();
}

if (passwords?.kind === 'random') {
  // Printed ONCE: they are stored nowhere else. Copy them now.
  console.log(
    '\nClaves iniciales (se muestran una sola vez; guárdelas ahora):',
  );
  for (const [email, value] of passwords.byEmail) console.log(`  ${email.padEnd(24)} ${value}`); // prettier-ignore
}
console.log(`\nListo en ${Math.round((Date.now() - started) / 1000)} s.`);

function step(label: string, command: string[]): void {
  log(label);
  const result = spawnSync(command[0]!, command.slice(1), {
    stdio: 'inherit',
    env: childEnv,
  });
  if (result.status !== 0) fail(`Falló: ${label}`);
}

function log(label: string): void {
  console.log(`\n▶ ${label}  (${Math.round((Date.now() - started) / 1000)} s)`);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
