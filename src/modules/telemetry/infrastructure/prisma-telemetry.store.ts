import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { CLINIC_TIME_ZONE } from '../../../shared/domain/clinic-time';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { MeasuredSubject } from '../../../shared/telemetry/measured-task';
import {
  EVALUATION_DESIGNS,
  type ArmSubject,
  type ClosedTaskSubject,
  type Evaluation,
  type EvaluationDesign,
  type MeasureFilter,
  type OpenEvaluation,
  type TaskMeasure,
  type TaskTimeDetail,
  type TelemetryStore,
} from '../application/telemetry.store';
import {
  TelemetryEvaluationAlreadyOpenError,
  TelemetryNoOpenEvaluationError,
} from '../domain/telemetry.errors';
import type { Arm, ArmOrNone, Task } from '../domain/task-timing';
import type { TaskTimeFigures } from '../domain/task-times';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface FigureRow {
  task: Task;
  arm: ArmOrNone;
  encounters: number;
  used_encounters: number | null;
  median_ms: number;
  p90_ms: number;
}

/**
 * REQ-188. The task timings in SQL. Reads the encounter, its practitioner,
 * the prescription, the order, the site and `ai_run` directly: this module
 * imports none of theirs (CLAUDE.md §3), and only ids, codes and numbers come
 * out of those tables — never a word of the record (TM-001).
 */
@Injectable()
export class PrismaTelemetryStore implements TelemetryStore {
  constructor(private readonly prisma: PrismaService) {}

  async openEvaluation(): Promise<OpenEvaluation | null> {
    const row = await this.prisma.taskTimingEvaluation.findFirst({
      where: { closedAt: null },
    });
    if (!row || row.pseudonymKey === null) return null;
    return {
      id: row.id,
      openedAt: row.openedAt,
      closedAt: null,
      design: designOf(row.design),
      pseudonymKey: Buffer.from(row.pseudonymKey),
    };
  }

  /**
   * TM-004. `ON CONFLICT` on the partial unique index: two admins opening at
   * once get one evaluation and one refusal, never two open.
   */
  async createEvaluation(input: {
    openedBy: string;
    openedAt: Date;
    pseudonymKey: Buffer;
    design: EvaluationDesign;
  }): Promise<Evaluation> {
    const [row] = await this.prisma.$queryRaw<
      { id: string; opened_at: Date }[]
    >`
      INSERT INTO task_timing_evaluation (opened_at, opened_by, pseudonym_key, design)
      VALUES (${input.openedAt}, ${input.openedBy}::uuid, ${input.pseudonymKey}, ${input.design})
      ON CONFLICT ((closed_at IS NULL)) WHERE closed_at IS NULL DO NOTHING
      RETURNING id, opened_at`;
    if (!row) throw new TelemetryEvaluationAlreadyOpenError();
    return {
      id: row.id,
      openedAt: row.opened_at,
      closedAt: null,
      design: input.design,
    };
  }

  async evaluations(): Promise<Evaluation[]> {
    const rows = await this.prisma.taskTimingEvaluation.findMany({
      select: { id: true, openedAt: true, closedAt: true, design: true },
      orderBy: { openedAt: 'desc' },
    });
    return rows.map((row) => ({ ...row, design: designOf(row.design) }));
  }

  async evaluation(id: string): Promise<Evaluation | null> {
    if (!UUID.test(id)) return null;
    const row = await this.prisma.taskTimingEvaluation.findUnique({
      where: { id },
      select: { id: true, openedAt: true, closedAt: true, design: true },
    });
    return row && { ...row, design: designOf(row.design) };
  }

  async armSubject(encounterId: string): Promise<ArmSubject | null> {
    const [row] = await this.prisma.$queryRaw<
      { site_id: string; user_id: string; in_course: boolean }[]
    >`
      SELECT e.site_id, p.user_id, e.status IN ('OPEN', 'ON_HOLD') AS in_course
        FROM encounter e
        JOIN practitioner p ON p.id = e.practitioner_id
       WHERE e.id = ${encounterId}::uuid`;
    return row
      ? {
          siteId: row.site_id,
          practitionerUserId: row.user_id,
          inCourse: row.in_course,
        }
      : null;
  }

  async armOf(encounterId: string): Promise<Arm | null> {
    const row = await this.prisma.taskTimingArm.findUnique({
      where: { encounterId },
      select: { arm: true },
    });
    return (row?.arm as Arm | undefined) ?? null;
  }

  /**
   * TM-006, TM-007. A transaction-scoped advisory lock on the practitioner's
   * block: two encounters opened at once by the same practitioner are drawn
   * one after the other, so the second sees the first and completes the pair.
   */
  async drawArm(
    input: {
      evaluationId: string;
      encounterId: string;
      practitionerUserId: string;
      drawnAt: Date;
    },
    decide: (drawn: readonly Arm[]) => Arm,
  ): Promise<Arm> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`task-timing-arm:${input.evaluationId}:${input.practitionerUserId}`}, 0))`;
      const existing = await tx.taskTimingArm.findUnique({
        where: { encounterId: input.encounterId },
        select: { arm: true },
      });
      if (existing) return existing.arm as Arm;

      const earlier = await tx.taskTimingArm.findMany({
        where: {
          evaluationId: input.evaluationId,
          practitionerUserId: input.practitionerUserId,
        },
        select: { arm: true },
      });
      const arm = decide(earlier.map((row) => row.arm as Arm));
      await tx.taskTimingArm.create({
        data: {
          encounterId: input.encounterId,
          evaluationId: input.evaluationId,
          practitionerUserId: input.practitionerUserId,
          arm,
          drawnAt: input.drawnAt,
        },
      });
      return arm;
    });
  }

  async closedTaskSubject(
    subject: MeasuredSubject,
    id: string,
  ): Promise<ClosedTaskSubject | null> {
    if (!UUID.test(id)) return null;
    const through =
      'prescription' in subject
        ? Prisma.sql`JOIN prescription x ON x.encounter_id = e.id WHERE x.id = ${id}::uuid`
        : 'order' in subject
          ? Prisma.sql`JOIN service_order x ON x.encounter_id = e.id WHERE x.id = ${id}::uuid`
          : Prisma.sql`WHERE e.id = ${id}::uuid`;
    const [row] = await this.prisma.$queryRaw<
      { encounter_id: string; site_id: string; arm: Arm | null }[]
    >`
      SELECT e.id AS encounter_id, e.site_id, a.arm
        FROM encounter e
        LEFT JOIN task_timing_arm a ON a.encounter_id = e.id
        ${through}`;
    return row
      ? { encounterId: row.encounter_id, siteId: row.site_id, arm: row.arm }
      : null;
  }

  async attempted(
    encounterId: string,
    purposes: readonly string[],
    before: Date,
  ): Promise<boolean> {
    const [row] = await this.prisma.$queryRaw<{ attempted: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM ai_run
         WHERE encounter_id = ${encounterId}::uuid
           AND purpose = ANY (${[...purposes]}::text[])
           AND started_at <= ${before}
      ) AS attempted`;
    return row?.attempted === true;
  }

  async record(measure: TaskMeasure): Promise<void> {
    await this.prisma.taskTiming.create({ data: measure });
  }

  async figures(
    evaluationId: string,
    filter: MeasureFilter,
  ): Promise<TaskTimeFigures[]> {
    const rows = await this.prisma.$queryRaw<FigureRow[]>`
      WITH per_encounter AS (${this.perEncounter(evaluationId, filter)})
      SELECT task, arm, ${FIGURES}
        FROM per_encounter
       GROUP BY task, arm`;
    return rows.map(toFigures);
  }

  async totals(
    evaluationId: string,
    siteId: string | null,
  ): Promise<TaskTimeFigures[]> {
    const rows = await this.prisma.taskTimingTotal.findMany({
      where: { evaluationId, siteId },
    });
    return rows.map((row) => ({
      task: row.task as Task,
      arm: row.arm as ArmOrNone,
      encounters: row.encounters,
      usedEncounters: row.usedEncounters,
      medianMs: row.medianMs,
      p90Ms: row.p90Ms,
    }));
  }

  async detail(
    evaluationId: string,
    sites: 'all' | string[],
  ): Promise<TaskTimeDetail[]> {
    const rows = await this.prisma.$queryRaw<
      {
        encounter_id: string;
        actor_user_id: string;
        clinical_date: string;
        site_name: string;
        task: Task;
        role_code: string | null;
        arm: ArmOrNone;
        available: boolean;
        used: boolean | null;
        active_ms: number;
        elapsed_ms: number;
        closes: number;
      }[]
    >`
      SELECT t.encounter_id, t.actor_user_id,
             to_char(max(t.closed_at) AT TIME ZONE ${CLINIC_TIME_ZONE}, 'YYYY-MM-DD') AS clinical_date,
             s.name AS site_name, t.task, max(t.role_code) AS role_code,
             COALESCE(t.arm, 'NONE') AS arm,
             bool_or(t.assistant_available) AS available,
             CASE WHEN t.task = 'certificate' THEN NULL ELSE bool_or(t.assistant_used) END AS used,
             sum(t.active_ms)::int AS active_ms, sum(t.elapsed_ms)::int AS elapsed_ms,
             count(*)::int AS closes
        FROM task_timing t
        JOIN encounter e ON e.id = t.encounter_id
        JOIN site s ON s.id = t.site_id
       WHERE t.evaluation_id = ${evaluationId}::uuid
         AND e.status <> 'ENTERED_IN_ERROR'
         ${sitesIn(sites)}
       GROUP BY t.encounter_id, t.actor_user_id, s.name, t.task, COALESCE(t.arm, 'NONE')
       ORDER BY clinical_date, s.name, t.encounter_id, t.task`;
    return rows.map((row) => ({
      actorUserId: row.actor_user_id,
      clinicalDate: row.clinical_date,
      siteName: row.site_name,
      task: row.task,
      roleCode: row.role_code,
      arm: row.arm,
      available: row.available,
      used: row.used,
      activeMs: row.active_ms,
      elapsedMs: row.elapsed_ms,
      closes: row.closes,
    }));
  }

  /**
   * TM-027, TM-028. The totals come from the very aggregation the report
   * runs, per site and for the whole clinic (`GROUPING SETS`), so a closed
   * evaluation says exactly what the open one said before closing.
   */
  async close(
    evaluationId: string,
    closedBy: string,
    closedAt: Date,
  ): Promise<void> {
    const all = { sites: 'all', siteId: null, actorUserId: null } as const;
    await this.prisma.$transaction(async (tx) => {
      // Two closes at once: the second waits here, then finds it closed and
      // is refused, instead of rewriting who closed it and when.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM task_timing_evaluation
         WHERE id = ${evaluationId}::uuid AND closed_at IS NULL
           FOR UPDATE`;
      if (locked.length === 0) throw new TelemetryNoOpenEvaluationError();
      await tx.$executeRaw`
        INSERT INTO task_timing_total
               (evaluation_id, site_id, task, arm, encounters, used_encounters, median_ms, p90_ms)
        WITH per_encounter AS (${this.perEncounter(evaluationId, all)})
        SELECT ${evaluationId}::uuid, site_id, task, arm, ${FIGURES}
          FROM per_encounter
         GROUP BY GROUPING SETS ((site_id, task, arm), (task, arm))`;
      await tx.$executeRaw`DELETE FROM task_timing WHERE evaluation_id = ${evaluationId}::uuid`;
      await tx.$executeRaw`DELETE FROM task_timing_arm WHERE evaluation_id = ${evaluationId}::uuid`;
      // TM-048. The kit's rows are per person too; the reviews go with their case.
      await tx.$executeRaw`DELETE FROM evaluation_case WHERE evaluation_id = ${evaluationId}::uuid`;
      await tx.$executeRaw`DELETE FROM evaluation_typing_test WHERE evaluation_id = ${evaluationId}::uuid`;
      await tx.$executeRaw`DELETE FROM evaluation_questionnaire WHERE evaluation_id = ${evaluationId}::uuid`;
      await tx.$executeRaw`
        UPDATE task_timing_evaluation
           SET closed_at = ${closedAt}, closed_by = ${closedBy}::uuid, pseudonym_key = NULL
         WHERE id = ${evaluationId}::uuid AND closed_at IS NULL`;
    });
  }

  async sites(
    scope: 'all' | string[],
  ): Promise<{ id: string; name: string }[]> {
    return this.prisma.site.findMany({
      where: scope === 'all' ? {} : { id: { in: [...scope] } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * TM-021. The unit summarised: the time of a task in an encounter, the sum
   * of its measures. An annulled encounter does not count.
   */
  private perEncounter(
    evaluationId: string,
    filter: MeasureFilter,
  ): Prisma.Sql {
    return Prisma.sql`
      SELECT t.site_id, t.encounter_id, t.task, COALESCE(t.arm, 'NONE') AS arm,
             sum(t.active_ms)::double precision AS active_ms,
             bool_or(t.assistant_used) AS used
        FROM task_timing t
        JOIN encounter e ON e.id = t.encounter_id
       WHERE t.evaluation_id = ${evaluationId}::uuid
         AND e.status <> 'ENTERED_IN_ERROR'
         ${sitesIn(filter.sites)}
         ${filter.siteId === null ? Prisma.empty : Prisma.sql`AND t.site_id = ${filter.siteId}::uuid`}
         ${filter.actorUserId === null ? Prisma.empty : Prisma.sql`AND t.actor_user_id = ${filter.actorUserId}::uuid`}
       GROUP BY t.site_id, t.encounter_id, t.task, COALESCE(t.arm, 'NONE')`;
  }
}

/** TM-021. Encounters, how many used the assistant, median and p90. */
const FIGURES = Prisma.sql`
  count(*)::int AS encounters,
  CASE WHEN task = 'certificate' THEN NULL
       ELSE (count(*) FILTER (WHERE used))::int END AS used_encounters,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY active_ms) AS median_ms,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY active_ms) AS p90_ms`;

function sitesIn(sites: 'all' | string[]): Prisma.Sql {
  return sites === 'all'
    ? Prisma.empty
    : Prisma.sql`AND t.site_id = ANY (${[...sites]}::uuid[])`;
}

function toFigures(row: FigureRow): TaskTimeFigures {
  return {
    task: row.task,
    arm: row.arm,
    encounters: row.encounters,
    usedEncounters: row.used_encounters,
    medianMs: Number(row.median_ms),
    p90Ms: Number(row.p90_ms),
  };
}

/** TM-031. The base admits only the two designs; anything else is a bug here. */
function designOf(value: string): EvaluationDesign {
  const design = EVALUATION_DESIGNS.find((known) => known === value);
  if (!design) throw new Error('Unknown evaluation design');
  return design;
}
