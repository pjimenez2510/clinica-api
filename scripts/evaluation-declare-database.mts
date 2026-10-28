import { userInfo } from 'node:os';
import { parseArgs } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { databaseOf } from './evaluation/reset-plan.mts';
import { osUserOf, refusalToDeclare } from './evaluation/test-marks.mts';

/**
 * EN-316 (D-310 §5). `pnpm evaluacion:declarar-base --si-evaluacion=<base>` —
 * declares THIS base an evaluation base, the only kind that takes test marks
 * (`pnpm evaluacion:marcar-prueba`). Once in the base's life: the row is
 * insert-only and keeps who declared it, from which operating-system user and
 * when. `pnpm db:evaluacion` declares the base it seeds; this order is for a
 * base that was not seeded by it, like the author's own.
 *
 * It does NOT grant the licence to wipe (`COMMENT ON DATABASE`): a declared
 * base still refuses `pnpm db:evaluacion` while it holds patients.
 */
const USAGE = 'Uso: pnpm evaluacion:declarar-base --si-evaluacion=<nombre de la base>'; // prettier-ignore

const { values } = (() => {
  try {
    return parseArgs({
      options: { 'si-evaluacion': { type: 'string' } },
      strict: true,
    });
  } catch {
    return fail(USAGE);
  }
})();

const url = process.env.DATABASE_URL;
const target = databaseOf(url);
if (
  !target ||
  !['localhost', '127.0.0.1', '::1'].includes(target.host) ||
  !/^clinica(_[a-z0-9_]+)?$/.test(target.database)
) {
  fail('DATABASE_URL no es una base de la clínica en esta máquina.');
}
const osUser = (() => {
  try {
    return osUserOf(process.env, userInfo().username, process.getuid?.() ?? -1);
  } catch (error) {
    return fail((error as Error).message);
  }
})();

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: url }),
});
try {
  const [probe] = await prisma.$queryRaw<{ migrated: boolean }[]>`
    SELECT to_regclass('public.evaluation_database') IS NOT NULL AS migrated`;
  if (probe?.migrated !== true) {
    fail('Esta base aún no tiene la migración 20261028160100_test_mark_trail: aplique `pnpm db:deploy`. No se escribió nada.'); // prettier-ignore
  }
  const declared = await prisma.evaluationDatabase.findFirst({
    select: { databaseName: true },
  });
  const refusal = refusalToDeclare({
    database: target!.database,
    confirmed: values['si-evaluacion'],
    declared: declared?.databaseName ?? null,
  });
  if (refusal !== null) fail(refusal);

  await prisma.evaluationDatabase.create({
    data: { databaseName: target!.database, declaredFromOsUser: osUser },
  });
  console.log(`La base ${target!.database} queda declarada de evaluación (usuario del sistema ${osUser}): admite marcas de corrección de prueba.`); // prettier-ignore
} catch (error) {
  fail((error as Error).message);
} finally {
  await prisma.$disconnect();
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
