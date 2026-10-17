import { randomBytes } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * What the base guarantees for the task timings (TM-002, TM-004, TM-006,
 * TM-029), against PostgreSQL 18, each refusal next to its positive control.
 */
const MODULE_TABLES = [
  'task_timing_evaluation',
  'task_timing_arm',
  'task_timing',
  'task_timing_total',
];

/**
 * A person's name: short enough to fit every text column, so only the CHECK
 * can refuse it (a long sentence would be refused by the length alone, and
 * prove nothing about the CHECK).
 */
const PHRASE = 'Juan Pérez';

describe('the task timing tables', () => {
  const db = useDatabase();
  let prisma: PrismaClient;
  let now: Date;
  let ids: {
    adminId: string;
    userId: string;
    siteId: string;
    encounterId: string;
  };

  const refusal = (promise: Promise<unknown>) =>
    promise.then(
      () => 'accepted',
      (error: unknown) => String(error),
    );

  beforeEach(async () => {
    prisma = db();
    now = new Date();
    const admin = await createUser(prisma);
    const site = await createSite(prisma);
    const practitioner = await createPractitioner(prisma);
    const patient = await createPatient(prisma);
    const encounter = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    ids = {
      adminId: admin.id,
      userId: practitioner.userId,
      siteId: site.id,
      encounterId: encounter.id,
    };
  });

  const openEvaluation = async (): Promise<string> => {
    const [row] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO task_timing_evaluation (opened_at, opened_by, pseudonym_key)
      VALUES (${now}, ${ids.adminId}::uuid, ${randomBytes(32)})
      RETURNING id`;
    return row!.id;
  };

  const closeEvaluation = (id: string) => prisma.$executeRaw`
    UPDATE task_timing_evaluation
       SET closed_at = ${now}, closed_by = ${ids.adminId}::uuid, pseudonym_key = NULL
     WHERE id = ${id}::uuid`;

  const measure = (
    evaluationId: string,
    column: { task?: string; roleCode?: string; arm?: string | null } = {},
  ) => prisma.$executeRaw`
    INSERT INTO task_timing (evaluation_id, encounter_id, site_id, task, role_code,
                             actor_user_id, arm, assistant_available, assistant_used,
                             active_ms, elapsed_ms, closed_at)
    VALUES (${evaluationId}::uuid, ${ids.encounterId}::uuid, ${ids.siteId}::uuid,
            ${column.task ?? 'note'}, ${column.roleCode ?? 'MEDICO'}, ${ids.userId}::uuid,
            ${column.arm === undefined ? 'ASSISTED' : column.arm}, true, false,
            60000, 90000, ${now})`;

  const draw = (evaluationId: string, arm = 'ASSISTED') => prisma.$executeRaw`
    INSERT INTO task_timing_arm (encounter_id, evaluation_id, practitioner_user_id, arm, drawn_at)
    VALUES (${ids.encounterId}::uuid, ${evaluationId}::uuid, ${ids.userId}::uuid, ${arm}, ${now})`;

  const total = (evaluationId: string, arm: string) => prisma.$executeRaw`
    INSERT INTO task_timing_total (evaluation_id, site_id, task, arm, encounters,
                                   used_encounters, median_ms, p90_ms)
    VALUES (${evaluationId}::uuid, ${ids.siteId}::uuid, 'note', ${arm}, 3, 1, 60000, 90000)`;

  it('TM-002 holds every text column of the module to a CHECK, and nothing else is free text', async () => {
    const columns = await prisma.$queryRaw<
      { table: string; column: string; type: string; checked: boolean }[]
    >`
      SELECT c.table_name AS "table", c.column_name AS "column", c.data_type AS "type",
             EXISTS (
               SELECT 1
                 FROM pg_constraint k
                 JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
                WHERE k.contype = 'c'
                  AND k.conrelid = format('%I', c.table_name)::regclass
                  AND a.attname = c.column_name
             ) AS checked
        FROM information_schema.columns c
       WHERE c.table_schema = current_schema()
         AND c.table_name = ANY (${MODULE_TABLES})
       ORDER BY c.table_name, c.ordinal_position`;

    // Positive control: the four tables are there, so an empty list cannot pass.
    expect(new Set(columns.map((c) => c.table))).toEqual(
      new Set(MODULE_TABLES),
    );

    const text = columns.filter((c) =>
      ['character varying', 'text', 'character'].includes(c.type),
    );
    expect(text.map((c) => `${c.table}.${c.column}`).sort()).toEqual([
      'task_timing.arm',
      'task_timing.role_code',
      'task_timing.task',
      'task_timing_arm.arm',
      'task_timing_evaluation.design',
      'task_timing_total.arm',
      'task_timing_total.task',
    ]);
    expect(text.filter((c) => !c.checked)).toEqual([]);

    const allowed = new Set([
      'uuid',
      'integer',
      'boolean',
      'timestamp with time zone',
      'double precision',
      'bytea',
      'character varying',
    ]);
    expect(columns.filter((c) => !allowed.has(c.type))).toEqual([]);
  });

  it('TM-002 refuses a phrase in every text column, and keeps the well-formed measure', async () => {
    const evaluationId = await openEvaluation();

    await measure(evaluationId);
    expect(await prisma.taskTiming.count()).toBe(1);

    expect(await refusal(measure(evaluationId, { task: PHRASE }))).toContain(
      'task_timing_task_known',
    );
    expect(
      await refusal(measure(evaluationId, { roleCode: PHRASE })),
    ).toContain('task_timing_role_code_is_a_code');
    expect(await refusal(measure(evaluationId, { arm: PHRASE }))).toContain(
      'task_timing_arm_known',
    );
    expect(await refusal(draw(evaluationId, PHRASE))).toContain(
      'task_timing_arm_arm_known',
    );
    expect(await refusal(total(evaluationId, PHRASE))).toContain(
      'task_timing_total_arm_known',
    );
    expect(await prisma.taskTiming.count()).toBe(1);
  });

  it('TM-004 admits a single open evaluation, and a new one once the first is closed', async () => {
    const first = await openEvaluation();

    expect(await refusal(openEvaluation())).toContain(
      'task_timing_evaluation_one_open',
    );

    await closeEvaluation(first);
    await openEvaluation();
    expect(await prisma.taskTimingEvaluation.count()).toBe(2);
  });

  it('TM-004 keeps a 32-byte key on an open evaluation and none on a closed one', async () => {
    expect(
      await refusal(prisma.$executeRaw`
        INSERT INTO task_timing_evaluation (opened_at, opened_by, pseudonym_key)
        VALUES (${now}, ${ids.adminId}::uuid, ${randomBytes(8)})`),
    ).toContain('task_timing_evaluation_open_or_closed');

    const id = await openEvaluation();
    expect(
      await refusal(prisma.$executeRaw`
        UPDATE task_timing_evaluation SET closed_at = ${now}, closed_by = ${ids.adminId}::uuid
         WHERE id = ${id}::uuid`),
    ).toContain('task_timing_evaluation_open_or_closed');

    await closeEvaluation(id);
    const [closed] = await prisma.$queryRaw<{ key: Buffer | null }[]>`
      SELECT pseudonym_key AS key FROM task_timing_evaluation WHERE id = ${id}::uuid`;
    expect(closed!.key).toBeNull();
  });

  it('TM-006 draws an encounter once, and never changes the arm drawn', async () => {
    const evaluationId = await openEvaluation();

    await draw(evaluationId, 'UNASSISTED');
    expect(await refusal(draw(evaluationId, 'ASSISTED'))).toContain(
      'task_timing_arm_pkey',
    );
    expect(
      await refusal(prisma.$executeRaw`
        UPDATE task_timing_arm SET arm = 'ASSISTED' WHERE encounter_id = ${ids.encounterId}::uuid`),
    ).toContain('task_timing_arm_is_drawn_once');

    const [row] = await prisma.$queryRaw<{ arm: string }[]>`
      SELECT arm FROM task_timing_arm WHERE encounter_id = ${ids.encounterId}::uuid`;
    expect(row!.arm).toBe('UNASSISTED');
  });

  it('TM-029 refuses a measure and a draw of a closed evaluation, and takes them while open', async () => {
    const open = await openEvaluation();
    await measure(open);
    await draw(open);
    expect(await prisma.taskTiming.count()).toBe(1);

    await prisma.$executeRaw`DELETE FROM task_timing`;
    await prisma.$executeRaw`DELETE FROM task_timing_arm`;
    await closeEvaluation(open);

    expect(await refusal(measure(open))).toContain(
      'task_timing_evaluation_is_open',
    );
    expect(await refusal(draw(open))).toContain(
      'task_timing_evaluation_is_open',
    );
    expect(await prisma.taskTiming.count()).toBe(0);
  });

  it('TM-029 refuses to close an evaluation that still holds measures or draws', async () => {
    const open = await openEvaluation();
    await measure(open);

    expect(await refusal(closeEvaluation(open))).toContain(
      'task_timing_evaluation_detail_left',
    );

    await prisma.$executeRaw`DELETE FROM task_timing`;
    await closeEvaluation(open);
    expect(
      await prisma.taskTimingEvaluation.count({
        where: { closedAt: { not: null } },
      }),
    ).toBe(1);
  });

  it('TM-029 keeps totals with no person and no encounter in them', async () => {
    const evaluationId = await openEvaluation();
    await total(evaluationId, 'NONE');

    const columns = await prisma.$queryRaw<{ column: string }[]>`
      SELECT column_name AS "column" FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'task_timing_total'
       ORDER BY ordinal_position`;
    expect(columns.map((c) => c.column)).toEqual([
      'id',
      'evaluation_id',
      'site_id',
      'task',
      'arm',
      'encounters',
      'used_encounters',
      'median_ms',
      'p90_ms',
    ]);
    expect(await refusal(total(evaluationId, 'NONE'))).toContain(
      'task_timing_total_one_per_cell',
    );
  });
});
