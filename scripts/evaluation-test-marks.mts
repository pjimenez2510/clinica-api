import { userInfo } from 'node:os';
import { parseArgs } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { backUpDatabase } from './evaluation/backup.mts';
import { databaseOf } from './evaluation/reset-plan.mts';
import {
  type MarkableVersion,
  auditRowOf,
  describeVersion,
  osUserOf,
  parseReason,
  parseVersionIds,
  refusalOfMarker,
  refusalToAnnul,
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
 *
 * D-310. `--por` is an active ADMIN account (§4); the order keeps the
 * operating-system user that ran it and writes one `access_audit` row per
 * version in the same transaction; the base takes marks only once declared an
 * evaluation base (§5, `pnpm evaluacion:declarar-base`); `--anular` annuls
 * marks instead, with the same guards (§6, EN-315).
 */
const USAGE =
  'Uso: pnpm evaluacion:marcar-prueba --versiones=<id,id,…> --por=<correo de administración> --motivo="…" [--anular] [--aplicar]'; // prettier-ignore

const { values } = (() => {
  try {
    return parseArgs({
      options: {
        versiones: { type: 'string' },
        por: { type: 'string' },
        motivo: { type: 'string' },
        anular: { type: 'boolean', default: false },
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
const annulling = values.anular === true;
const osUser = (() => {
  try {
    return osUserOf(process.env, userInfo().username);
  } catch (error) {
    return fail((error as Error).message);
  }
})();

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
    select: {
      id: true,
      active: true,
      roleGrants: {
        where: { revokedAt: null, role: { active: true } },
        select: { role: { select: { code: true } } },
      },
    },
  });
  const refusedMarker = refusalOfMarker(
    email!,
    marker === null
      ? null
      : { active: marker.active, roles: marker.roleGrants.map((g) => g.role.code) }, // prettier-ignore
  );
  if (refusedMarker !== null) fail(refusedMarker);

  // Before the migrations reach this base the rows can still be SHOWN.
  const [probe] = await prisma.$queryRaw<
    { migrated: boolean; declared: boolean }[]
  >`
    SELECT to_regclass('public.record_version_test_mark_annulment') IS NOT NULL AS migrated,
           to_regclass('public.evaluation_database') IS NOT NULL
             AND EXISTS (SELECT 1 FROM evaluation_database WHERE database_name = current_database()) AS declared`; // prettier-ignore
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
  const marks = migrated
    ? await prisma.recordVersionTestMark.findMany({
        where: { recordVersionId: { in: ids } },
        select: { recordVersionId: true, annulment: { select: { recordVersionId: true } } }, // prettier-ignore
      })
    : [];
  const marked = new Set(marks.map((mark) => mark.recordVersionId));
  const annulled = new Set(
    marks.filter((mark) => mark.annulment !== null).map((mark) => mark.recordVersionId), // prettier-ignore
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
    annulled: annulled.has(row.id),
  }));

  console.log(`Base: ${target!.database}. Versiones pedidas: ${ids.length}.`);
  for (const version of versions) console.log(`  ${describeVersion(version)}`);
  console.log(`${annulling ? 'Anulación' : 'Marca'}: por ${email} (usuario del sistema ${osUser}), motivo «${reason}».`); // prettier-ignore

  const refusal = annulling
    ? refusalToAnnul(ids, versions)
    : refusalToMark(ids, versions);
  if (refusal !== null) fail(refusal);
  if (!migrated) {
    fail('Esta base aún no tiene la migración 20261028160100_test_mark_trail: aplique `pnpm db:deploy` antes de marcar. No se escribió nada.'); // prettier-ignore
  }
  if (probe?.declared !== true) {
    fail(`La base ${target!.database} no está declarada de evaluación: solo una base de evaluación admite marcas de prueba (pnpm evaluacion:declarar-base). No se escribió nada.`); // prettier-ignore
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

    const at = new Date();
    const action = annulling ? 'TEST_MARK_ANNULLED' : 'TEST_MARK';
    // The mark and its trail, or neither (EN-305).
    const [written] = await prisma.$transaction([
      annulling
        ? prisma.recordVersionTestMarkAnnulment.createMany({
            data: ids.map((recordVersionId) => ({
              recordVersionId,
              annulledById: marker!.id,
              annulledAt: at,
              reason,
              annulledFromOsUser: osUser,
            })),
          })
        : prisma.recordVersionTestMark.createMany({
            data: ids.map((recordVersionId) => ({
              recordVersionId,
              markedById: marker!.id,
              markedAt: at,
              reason,
              markedFromOsUser: osUser,
            })),
          }),
      prisma.accessAudit.createMany({
        data: ids.map((recordVersionId) => ({
          ...auditRowOf(action, { userId: marker!.id, recordVersionId, osUser }), // prettier-ignore
          occurredAt: at,
        })),
      }),
    ]);
    console.log(
      annulling
        ? `Marcas anuladas: ${written.count}. Esas correcciones vuelven a contar.`
        : `Versiones marcadas como corrección de prueba: ${written.count}. Las versiones no cambiaron.`, // prettier-ignore
    );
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
