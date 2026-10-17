import type { MeasuredSubject } from '../../../shared/telemetry/measured-task';
import type { Arm, ArmOrNone, Task } from '../domain/task-timing';
import type { TaskTimeFigures } from '../domain/task-times';

/**
 * What the task-time evaluation needs from the base. The adapter reads
 * `encounter`, `practitioner`, `prescription`, `service_order`, `site` and
 * `ai_run` by SQL, so this module imports none of their modules.
 */

/** TM-031. `CROSSOVER`: the draw of §3; `ASSISTED_ONLY`: every case with the assistant. */
export const EVALUATION_DESIGNS = ['CROSSOVER', 'ASSISTED_ONLY'] as const;
export type EvaluationDesign = (typeof EVALUATION_DESIGNS)[number];

export interface Evaluation {
  id: string;
  openedAt: Date;
  closedAt: Date | null;
  design: EvaluationDesign;
}

/** What the open evaluation pseudonymises people and encounters with (TM-023). */
export interface OpenEvaluation extends Evaluation {
  pseudonymKey: Buffer;
}

/** The encounter a draw is asked for (TM-006, TM-008). */
export interface ArmSubject {
  siteId: string;
  practitionerUserId: string;
  /** Open or on hold: the encounter can still be worked on, and measured. */
  inCourse: boolean;
}

/** The encounter of a closed task, resolved from the route (TM-015). */
export interface ClosedTaskSubject {
  encounterId: string;
  siteId: string;
  arm: Arm | null;
}

/** TM-001. Exactly what a measure keeps. */
export interface TaskMeasure {
  evaluationId: string;
  encounterId: string;
  siteId: string;
  task: Task;
  roleCode: string | null;
  actorUserId: string;
  arm: Arm | null;
  assistantAvailable: boolean;
  assistantUsed: boolean | null;
  activeMs: number;
  elapsedMs: number;
  closedAt: Date;
}

/**
 * Which measures count (TM-022): the sites in scope, optionally one of them,
 * and with only `assistant:use`, those the caller closed.
 */
export interface MeasureFilter {
  sites: 'all' | string[];
  siteId: string | null;
  actorUserId: string | null;
}

/** TM-023. One encounter's task by one person, before pseudonymising. */
export interface TaskTimeDetail {
  actorUserId: string;
  clinicalDate: string;
  siteName: string;
  task: Task;
  roleCode: string | null;
  arm: ArmOrNone;
  available: boolean;
  used: boolean | null;
  activeMs: number;
  elapsedMs: number;
  closes: number;
}

export interface TelemetryStore {
  /** TM-004. Null when none is open. */
  openEvaluation(): Promise<OpenEvaluation | null>;
  /** TM-004. Throws `TelemetryEvaluationAlreadyOpenError` if one is open. */
  createEvaluation(input: {
    openedBy: string;
    openedAt: Date;
    pseudonymKey: Buffer;
    design: EvaluationDesign;
  }): Promise<Evaluation>;
  evaluations(): Promise<Evaluation[]>;
  evaluation(id: string): Promise<Evaluation | null>;

  /** TM-006. The encounter's site and practitioner, or null if it is not there. */
  armSubject(encounterId: string): Promise<ArmSubject | null>;
  armOf(encounterId: string): Promise<Arm | null>;
  /**
   * TM-006, TM-007. Draws the encounter's arm once, holding the practitioner's
   * block while `decide` reads their earlier arms in order; returns the arm
   * already drawn if there is one.
   */
  drawArm(
    input: {
      evaluationId: string;
      encounterId: string;
      practitionerUserId: string;
      drawnAt: Date;
    },
    decide: (drawn: readonly Arm[]) => Arm,
  ): Promise<Arm>;

  /** TM-015. Null when the closed thing has no encounter to measure against. */
  closedTaskSubject(
    subject: MeasuredSubject,
    id: string,
  ): Promise<ClosedTaskSubject | null>;
  /** TM-017. Whether the encounter had an attempt of these purposes before `before`. */
  attempted(
    encounterId: string,
    purposes: readonly string[],
    before: Date,
  ): Promise<boolean>;
  /** TM-010. Throws `TelemetryNoOpenEvaluationError`-free: the base refuses a closed one. */
  record(measure: TaskMeasure): Promise<void>;

  /** TM-021. Of an open evaluation, from its measures. */
  figures(
    evaluationId: string,
    filter: MeasureFilter,
  ): Promise<TaskTimeFigures[]>;
  /** TM-021, TM-028. Of a closed evaluation, its totals for one site or the clinic (null). */
  totals(
    evaluationId: string,
    siteId: string | null,
  ): Promise<TaskTimeFigures[]>;
  /** TM-023. The detail of an open evaluation, one row per encounter, task and person. */
  detail(
    evaluationId: string,
    sites: 'all' | string[],
  ): Promise<TaskTimeDetail[]>;
  /**
   * TM-027, TM-048. In one transaction: the totals per site and for the
   * clinic, the measures, draws and everything of the kit deleted, the key
   * erased, who and when. Throws
   * `TelemetryNoOpenEvaluationError` if it is not open by the time it locks it.
   */
  close(evaluationId: string, closedBy: string, closedAt: Date): Promise<void>;

  /** The sites the report offers to choose from. */
  sites(scope: 'all' | string[]): Promise<{ id: string; name: string }[]>;
}

export const TELEMETRY_STORE = Symbol('TelemetryStore');

/** The application's clock: the e2e move it, PostgreSQL's `now()` they do not. */
export type TelemetryClock = () => Date;
export const TELEMETRY_CLOCK = Symbol('TelemetryClock');

/** A number in [0, 1), for the draw (TM-007); replaced in tests. */
export type TelemetryRandom = () => number;
export const TELEMETRY_RANDOM = Symbol('TelemetryRandom');

/** TM-004, TM-023. Makes keys and turns a person's id into a pseudonym with them. */
export interface Pseudonymiser {
  newKey(): Buffer;
  pseudonym(userId: string, key: Buffer): string;
}
export const PSEUDONYMISER = Symbol('Pseudonymiser');
