import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { databaseOf } from './evaluation/reset-plan.mts';
import {
  checkedPassword,
  clinicSite,
  ensureStaff,
  hashPassword,
} from './evaluation/clinic-staff.mts';

/**
 * `pnpm evaluacion:personal N [--clave=…]` — adds «Médico N», «Enfermero N»,
 * «Recepción N» and «Caja N» to the site of Clínica 1, WITHOUT deleting
 * anything: the next clinic that evaluates gets its own accounts. Run it again
 * with the same N to reset those four accounts' password.
 */
const { values, positionals } = (() => {
  try {
    return parseArgs({
      options: { clave: { type: 'string' } },
      allowPositionals: true,
      strict: true,
    });
  } catch {
    return fail('Uso: pnpm evaluacion:personal <N> [--clave=<clave inicial>]');
  }
})();

const n = Number(positionals[0]);
if (positionals.length !== 1 || !Number.isInteger(n) || n < 1) {
  fail('Uso: pnpm evaluacion:personal <N> [--clave=<clave inicial>]  (N = 2, 3, …)'); // prettier-ignore
}

// It deletes nothing, but it writes accounts: only into a clinic base here.
const target = databaseOf(process.env.DATABASE_URL);
if (
  !target ||
  !['localhost', '127.0.0.1', '::1'].includes(target.host) ||
  !/^clinica(_[a-z0-9_]+)?$/.test(target.database)
) {
  fail('DATABASE_URL no es una base de la clínica en esta máquina.');
}

let password: string;
try {
  let typed = values.clave ?? process.env.EVALUACION_CLAVE;
  if (typed === undefined) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout }); // prettier-ignore
    typed = await prompt.question(`Clave inicial del personal ${n} (12 caracteres o más): `); // prettier-ignore
    prompt.close();
  }
  password = checkedPassword(typed);
} catch (error) {
  fail((error as Error).message);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
try {
  const siteId = await clinicSite(prisma);
  const accounts = await ensureStaff(prisma, n, siteId, await hashPassword(password), new Date()); // prettier-ignore
  console.log(`Personal ${n} listo en la misma sede (no se borró nada):`);
  for (const a of accounts) console.log(`  ${a.email.padEnd(26)} ${a.firstName} ${a.lastName}`); // prettier-ignore
  console.log(`Falta, en Personal: el registro ACESS de Médico ${n}. Sin él no se emite receta.`); // prettier-ignore
} catch (error) {
  fail((error as Error).message);
} finally {
  await prisma.$disconnect();
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
