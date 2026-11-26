import { Prisma, type PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';

import { seedPatients } from '../../prisma/seed-patients.mts';
import { formatMrn } from '../../src/modules/patients/domain/mrn';
import type { PatientSearchCriteria } from '../../src/modules/patients/domain/patient.repository';
import {
  PrismaPatientRepository,
  patientSearchSql,
} from '../../src/modules/patients/infrastructure/prisma-patient.repository';
import { chartScopeIds } from '../../src/shared/infrastructure/prisma/patient-chart-scope';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';

/**
 * PA-086. The `UNION` search against THE STATEMENT IT REPLACED.
 *
 * THE REFERENCE IS COPIED HERE, FROZEN, ON PURPOSE. It is the statement the
 * repository ran until 26-11-2026 (an `OR` of name, MRN and an `EXISTS` over
 * the documents, plus a separate `count(*)`), and its only job is to say which
 * charts, in which order and with which total the new one must keep returning.
 * "Fixed" together with the repository, this suite would compare nothing.
 */
const SPANISH = 'COLLATE "es-ES-x-icu"';
const LEGACY_SORT: Record<PatientSearchCriteria['sortBy'], readonly string[]> =
  {
    name: [`p.family_name ${SPANISH}`, `p.given_name ${SPANISH}`],
    mrn: ['p.mrn'],
    birthDate: ['p.birth_date'],
  };

function legacyMrn(query: string): string | null {
  const match = /^\s*(?:hc)?\s*0*(\d{1,10})\s*$/i.exec(query);
  return match ? formatMrn(Number(match[1])) : null;
}

function legacyName(query: string): Prisma.Sql {
  const words = query.split(/\s+/).filter((word) => word !== '');
  const fragments = (words.length > 0 ? words : ['']).map((word) => {
    const literal = word.replace(/[\\%_]/g, '\\$&');
    return Prisma.sql`p.search_name LIKE immutable_unaccent(lower(${`%${literal}%`}))`;
  });
  return Prisma.sql`(${Prisma.join(fragments, ' AND ')})`;
}

function legacySql(criteria: PatientSearchCriteria): {
  page: Prisma.Sql;
  count: Prisma.Sql;
} {
  const query = criteria.query?.trim() ?? '';
  const offset = (criteria.page - 1) * criteria.pageSize;
  const matches = Prisma.sql`p.merged_into_id IS NULL OR ${criteria.includeMerged}`;
  const motherFilter =
    criteria.motherId === undefined
      ? Prisma.empty
      : Prisma.sql`AND p.mother_patient_id IN ${chartScopeIds(criteria.motherId)}`;
  const idsFilter =
    criteria.ids === undefined
      ? Prisma.empty
      : Prisma.sql`AND p.id IN (${Prisma.join(criteria.ids.map((id) => Prisma.sql`${id}::uuid`))})`;
  const direction = criteria.sortDirection === 'desc' ? 'DESC' : 'ASC';
  const orderBy = [
    ...LEGACY_SORT[criteria.sortBy].map((column) => `${column} ${direction}`),
    `p.id ${direction}`,
  ].join(', ');
  const mrn = legacyMrn(query);
  const condiciones: Prisma.Sql[] = [legacyName(query)];
  if (mrn !== null) condiciones.push(Prisma.sql`p.mrn = ${mrn}`);
  if (/^[A-Za-z0-9-]{4,}$/.test(query)) {
    condiciones.push(Prisma.sql`EXISTS (
      SELECT 1 FROM patient_identifier pi
      WHERE pi.patient_id = p.id
        AND pi.valid_to IS NULL
        AND pi.value LIKE ${`${query}%`}
    )`);
  }
  const filter =
    query === ''
      ? Prisma.sql`TRUE`
      : Prisma.sql`(${Prisma.join(condiciones, ' OR ')})`;
  return {
    page: Prisma.sql`
      SELECT p.id FROM patient p
      WHERE (${matches}) AND ${filter} ${motherFilter} ${idsFilter}
      ORDER BY ${Prisma.raw(orderBy)}
      LIMIT ${criteria.pageSize} OFFSET ${offset}`,
    count: Prisma.sql`
      SELECT count(*) AS count FROM patient p
      WHERE (${matches}) AND ${filter} ${motherFilter} ${idsFilter}`,
  };
}

async function legacySearch(
  prisma: PrismaClient,
  criteria: PatientSearchCriteria,
): Promise<{ ids: string[]; total: number }> {
  const { page, count } = legacySql(criteria);
  const rows = await prisma.$queryRaw<{ id: string }[]>(page);
  const [{ total }] = await prisma.$queryRaw<[{ total: bigint }]>(
    Prisma.sql`SELECT count AS total FROM (${count}) AS c`,
  );
  return { ids: rows.map((r) => r.id), total: Number(total) };
}

/**
 * Every index the planner chose for `sql`. Sequential and plain index scans
 * are off because on a few hundred rows a full walk of any B-tree is cheaper
 * than the GIN index, and the plan would say nothing about 60 000 charts; with
 * only bitmap scans left, a branch can use the trigram index only if the
 * statement lets it.
 */
async function indexesOf(
  prisma: PrismaClient,
  sql: Prisma.Sql,
): Promise<string[]> {
  await prisma.$executeRawUnsafe('ANALYZE patient, patient_identifier');
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
    await tx.$executeRawUnsafe('SET LOCAL enable_indexscan = off');
    const [row] = await tx.$queryRaw<[{ 'QUERY PLAN': unknown }]>(
      Prisma.sql`EXPLAIN (FORMAT JSON) ${sql}`,
    );
    return [
      ...JSON.stringify(row['QUERY PLAN']).matchAll(/"Index Name":"([^"]+)"/g),
    ].map((m) => m[1]!);
  });
}

describe('PA-086 la búsqueda de pacientes por sus índices', () => {
  const db = useDatabase();
  let repository: PrismaPatientRepository;
  /** A seeded cedula, searched for by its first digits. */
  let cedula: string;
  let absorbedId: string;
  let survivorId: string;
  let babyIds: string[];

  beforeEach(async () => {
    const prisma = db();
    repository = new PrismaPatientRepository(
      prisma as unknown as PrismaService,
    );
    await seedPatients(prisma, 240);

    const [first] = await prisma.patientIdentifier.findMany({
      where: { type: 'CEDULA' },
      orderBy: { value: 'asc' },
      select: { value: true },
      take: 1,
    });
    cedula = first!.value;

    /**
     * A RETIRED document (`valid_to`) unlike any other: the old statement did
     * not find it and neither may the new one.
     */
    const retired = await prisma.patient.findUniqueOrThrow({
      where: { mrn: formatMrn(10) },
      select: { id: true },
    });
    await prisma.patientIdentifier.create({
      data: {
        patientId: retired.id,
        type: 'PASSPORT',
        issuingCountry: 'COL',
        value: 'ZZRETIRADO1',
        validTo: new Date(),
      },
    });

    /**
     * PA-020, and PA-009 with PA-055: an absorbed chart named like other seeded
     * ones, and two newborns hanging from it and from its survivor.
     */
    const survivor = await prisma.patient.findUniqueOrThrow({
      where: { mrn: formatMrn(4) },
      select: { id: true, familyName: true, givenName: true },
    });
    survivorId = survivor.id;
    const absorbed = await prisma.patient.findUniqueOrThrow({
      where: { mrn: formatMrn(5) },
      select: { id: true },
    });
    absorbedId = absorbed.id;
    babyIds = [];
    for (const [index, motherId] of [absorbedId, survivorId].entries()) {
      const baby = await prisma.patient.create({
        data: {
          mrn: formatMrn(900 + index),
          familyName: survivor.familyName,
          givenName: 'Recién nacido',
          sex: 'MALE',
          birthDate: new Date(),
          isProvisional: true,
          motherPatientId: motherId,
        },
        select: { id: true },
      });
      babyIds.push(baby.id);
    }
    await prisma.patient.update({
      where: { id: absorbedId },
      data: { mergedIntoId: survivorId, mergedAt: new Date() },
    });
  });

  const base: PatientSearchCriteria = {
    page: 1,
    pageSize: 20,
    includeMerged: false,
    sortBy: 'name',
    sortDirection: 'asc',
  };

  it('PA-086 devuelve las mismas fichas, en el mismo orden y con el mismo total que la consulta anterior', async () => {
    const prisma = db();
    const survivor = await prisma.patient.findUniqueOrThrow({
      where: { id: survivorId },
      select: { familyName: true, givenName: true },
    });
    const twoIds = (
      await prisma.patient.findMany({
        where: { mrn: { in: [formatMrn(1), formatMrn(5)] } },
        select: { id: true },
      })
    ).map((p) => p.id);

    const cases: Array<[string, Partial<PatientSearchCriteria>]> = [
      ['un apellido', { query: survivor.familyName }],
      ['un apellido en minúsculas y sin tildes', { query: 'alvarez' }],
      [
        'apellido y nombre en otro orden',
        { query: `${survivor.givenName} ${survivor.familyName}` },
      ],
      ['un fragmento corto', { query: 'an' }],
      ['el prefijo de una cédula', { query: cedula.slice(0, 6) }],
      ['una cédula entera', { query: cedula }],
      ['la historia dictada', { query: '12' }],
      ['la historia impresa', { query: formatMrn(12) }],
      ['la historia con hc', { query: 'hc0012' }],
      ['un documento retirado', { query: 'ZZRETIRADO1', expectEmpty: true }],
      [
        'fusionadas incluidas',
        { query: survivor.familyName, includeMerged: true },
      ],
      ['por la madre fusionada', { motherId: survivorId }],
      ['por la madre absorbida', { motherId: absorbedId }],
      ['por la madre, con texto', { motherId: survivorId, query: 'nacido' }],
      ['por ids', { ids: twoIds }],
      ['por ids con texto', { ids: twoIds, query: 'a' }],
      ['sin texto', {}],
      ['sin texto, página 3', { page: 3 }],
      [
        'por historia descendente',
        { query: 'a', sortBy: 'mrn', sortDirection: 'desc' },
      ],
      ['por nacimiento', { query: 'a', sortBy: 'birthDate' }],
      [
        'por nacimiento descendente',
        { query: 'e', sortBy: 'birthDate', sortDirection: 'desc' },
      ],
      [
        'por nombre descendente, página 2',
        { query: 'a', sortDirection: 'desc', page: 2 },
      ],
      ['más allá del final', { query: 'a', page: 400, expectEmpty: true }],
      ['nada que encontrar', { query: 'qqqxxq', expectEmpty: true }],
      ['comodines escritos', { query: '%_', expectEmpty: true }],
    ].map(([label, c]) => [
      label as string,
      c as Partial<PatientSearchCriteria>,
    ]);

    for (const [label, partial] of cases) {
      const { expectEmpty, ...rest } =
        partial as Partial<PatientSearchCriteria> & {
          expectEmpty?: boolean;
        };
      const criteria = { ...base, ...rest };
      const before = await legacySearch(prisma, criteria);
      const after = await repository.search(criteria);

      // Positive control: every case that must find something does, so the
      // equality never holds just because both sides are empty.
      if (expectEmpty) {
        expect(before.ids, label).toEqual([]);
      } else {
        expect(before.ids.length, label).toBeGreaterThan(0);
      }
      expect(
        { ids: after.items.map((p) => p.id), total: after.total },
        label,
      ).toEqual(before);
    }

    // And the newborns themselves, which the reference also returns.
    const byMother = await repository.search({ ...base, motherId: survivorId });
    expect(byMother.items.map((p) => p.id).sort()).toEqual([...babyIds].sort());
  });

  it('PA-086 la búsqueda con texto pasa por el índice trigram, y la anterior no', async () => {
    const prisma = db();
    const criteria = { ...base, query: cedula.slice(0, 6) };

    const legacy = await indexesOf(prisma, legacySql(criteria).page);
    const current = await indexesOf(prisma, patientSearchSql(criteria).page);

    // Control: the old statement cannot combine the trigram index with the
    // document lookup even when nothing else is left (audit A7, Q2e).
    expect(legacy).not.toContain('patient_search_name_trgm');
    expect(current).toContain('patient_search_name_trgm');
    expect(current).toContain('patient_identifier_value_btree');
  });
});
