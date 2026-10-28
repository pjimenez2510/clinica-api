import { parseArgs } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { backUpDatabase } from './evaluation/backup.mts';
import { databaseOf } from './evaluation/reset-plan.mts';
import {
  type MarkableVersion,
  describeVersion,
  parseReason,
  parseVersionIds,
  refusalToMark,
} from './evaluation/test-marks.mts';

/**
 * EN-305 (D-306 §8). `pnpm evaluacion:marcar-prueba --versiones=<id,…>
 * --por=<correo> --motivo="…" [--aplicar]` — marks corrections made to try the
 * system, so they count in no figure. The versions themselves are not touched:
 * the mark goes beside them, and the base keeps it as it keeps them.
 *
 * Without `--aplicar` it only SHOWS the rows. With it, it backs the base up
 * first and writes every mark in one transaction, or none.
 */
const USAGE =
  'Uso: pnpm evaluacion:marcar-prueba --versiones=<id,id,…> --por=<correo> --motivo="…" [--aplicar]'; // prettier-ignore

const { values } = (() => {
  try {
    return parseArgs({
      options: {
        versiones: { type: 'string' },
        por: { type: 'string' },
        motivo: { type: 'string' },
        aplicar: { type: 'boolean', default: false },
      },
      strict: true,
    });
  } catch {
    return fail(USAGE);
  }
})();

let ids: string[];
let reason: string;
try {
  ids = parseVersionIds(values.versiones);
  reason = parseReason(values.motivo);
} catch (error) {
  fail(`${(error as Error).message}\n${USAGE}`);
}
const email = values.por?.trim().toLowerCase();
if (!email) fail(`Falta --por=<correo>: quién marca.\n${USAGE}`);

// Only a clinic base on this machine.
const url = process.env.DATABASE_URL;
const target = databaseOf(url);
if (
  !target ||
  !['localhost', '127.0.0.1', '::1'].includes(target.host) ||
  !/^clinica(_[a-z0-9_]+)?$/.test(target.database)
) {
  fail('DATABASE_URL no es una base de la clínica en esta máquina.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: url }),
});
try {
  const marker = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (marker === null) fail(`No hay ninguna cuenta ${email}.`);

  // Before the migration reaches this base the rows can still be SHOWN.
  const [probe] = await prisma.$queryRaw<{ migrated: boolean }[]>`
    SELECT to_regclass('public.record_version_test_mark') IS NOT NULL AS migrated`;
  const migrated = probe?.migrated === true;

  const rows = await prisma.$queryRaw<
    {
      id: string;
      resource_type: string;
      resource_id: string;
      version: number;
      changed_at: Date;
      changed_by: string;
      data: Record<string, unknown>;
      next: Record<string, unknown> | null;
    }[]
  >`
    SELECT rv.id, rv.resource_type, rv.resource_id, rv.version, rv.changed_at,
           u.email AS changed_by, rv.data,
           (SELECT n.data FROM record_version n
             WHERE n.resource_type = rv.resource_type
               AND n.resource_id = rv.resource_id
               AND n.version = rv.version + 1) AS next
      FROM record_version rv
      JOIN app_user u ON u.id = rv.changed_by
     WHERE rv.id = ANY(${ids}::uuid[])
     ORDER BY rv.resource_type, rv.resource_id, rv.version`;
  const marked = new Set(
    migrated
      ? (
          await prisma.recordVersionTestMark.findMany({
            where: { recordVersionId: { in: ids } },
            select: { recordVersionId: true },
          })
        ).map((mark) => mark.recordVersionId)
      : [],
  );
  // The last version's correction wrote the CURRENT row, which is not a version.
  const current = new Map<string, Record<string, unknown>>();
  for (const row of rows.filter(
    (r) => r.next === null && r.resource_type === 'encounter_vitals',
  )) {
    // prettier-ignore
    const [taking] = await prisma.$queryRaw<{ data: Record<string, unknown> }[]>`
      SELECT to_jsonb(v) AS data FROM encounter_vitals v WHERE v.encounter_id = ${row.resource_id}::uuid`; // prettier-ignore
    if (taking) current.set(row.resource_id, taking.data);
  }
  const versions: MarkableVersion[] = rows.map((row) => ({
    id: row.id,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    version: row.version,
    changedAt: row.changed_at,
    changedBy: row.changed_by,
    data: row.data,
    next: row.next ?? current.get(row.resource_id) ?? null,
    marked: marked.has(row.id),
  }));

  console.log(`Base: ${target!.database}. Versiones pedidas: ${ids.length}.`);
  for (const version of versions) console.log(`  ${describeVersion(version)}`);
  console.log(`Marca: por ${email}, motivo «${reason}».`);

  const refusal = refusalToMark(ids, versions);
  if (refusal !== null) fail(refusal);
  if (!migrated) {
    fail('Esta base aún no tiene la migración 20261028042217_record_version_test_mark: aplique `pnpm db:deploy` antes de marcar. No se escribió nada.'); // prettier-ignore
  }

  if (!values.aplicar) {
    console.log('No se escribió nada. Para marcar, repita la orden con --aplicar.'); // prettier-ignore
  } else {
    const backup = await backUpDatabase({
      container: process.env.POSTGRES_CONTAINER ?? 'clinica-postgres',
      user: decodeURIComponent(new URL(url!).username || 'clinica'),
      database: target!.database,
      now: new Date(),
    });
    if (!backup.complete) fail(`El respaldo falló (${backup.file}): no se marcó nada.`); // prettier-ignore
    console.log(`Respaldo: ${backup.file}`);

    const markedAt = new Date();
    const written = await prisma.recordVersionTestMark.createMany({
      data: ids.map((recordVersionId) => ({
        recordVersionId,
        markedById: marker!.id,
        markedAt,
        reason,
      })),
    });
    console.log(`Versiones marcadas como corrección de prueba: ${written.count}. Las versiones no cambiaron.`); // prettier-ignore
  }
} catch (error) {
  fail((error as Error).message);
} finally {
  await prisma.$disconnect();
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
