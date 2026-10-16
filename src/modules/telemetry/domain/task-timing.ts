import type { MeasuredTaskName } from '../../../shared/telemetry/measured-task';

/**
 * The rules of a task timing, pure: what the screen may send (TM-012), the arm
 * an encounter falls in (TM-007), and which assistant attempts belong to which
 * task (TM-017).
 */

export type Task = MeasuredTaskName;

/** The order the report and the CSV list tasks in: the note first (D-270 §3). */
export const TASK_ORDER: readonly Task[] = [
  'note',
  'preparation',
  'diagnosis',
  'prescription',
  'order',
  'certificate',
];

export const ARMS = ['ASSISTED', 'UNASSISTED'] as const;
export type Arm = (typeof ARMS)[number];

/** A measure taken before the encounter was drawn, or of one never drawn. */
export type ArmOrNone = Arm | 'NONE';

/** A day: the longest a task may take before its timing is not believed. */
export const MAX_TASK_MS = 86_400_000;

export interface TaskTiming {
  activeMs: number;
  elapsedMs: number;
  /**
   * The encounter whose task the screen timed. A prescription or an order is
   * issued by its own id, and is measured only if it belongs to this one: the
   * screen never credits its stopwatch to another encounter (TM-015).
   */
  encounterId: string;
}

/**
 * Ported from SIGMAI's `safeMeasures`, made stricter: the header is exactly
 * two integers and an encounter id, and nothing else, so no word of a
 * consultation or a name can travel in it. Anything else is ignored (null),
 * never echoed (TM-012).
 */
const HEADER =
  /^active=(\d{1,8});elapsed=(\d{1,8});encounter=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function parseTaskTiming(
  header: string | string[] | undefined,
): TaskTiming | null {
  if (typeof header !== 'string') return null;
  const match = HEADER.exec(header);
  if (!match) return null;
  const activeMs = Number(match[1]);
  const elapsedMs = Number(match[2]);
  if (activeMs > elapsedMs || elapsedMs > MAX_TASK_MS) return null;
  return { activeMs, elapsedMs, encounterId: match[3]! };
}

/**
 * TM-007. Blocks of two per practitioner: the first of each pair at random,
 * the second the other arm. Every practitioner ends with half the encounters
 * in each arm, in an order nobody can foresee (D-270 §3).
 *
 * `drawn` is the practitioner's arms in this evaluation, in any order;
 * `random` returns a number in [0, 1).
 */
export function nextArm(drawn: readonly Arm[], random: () => number): Arm {
  if (drawn.length % 2 === 1) {
    // Counted, not read from the last one: two draws of the same instant have
    // no order, and the arm with fewer is the one the pair is missing.
    const assisted = drawn.filter((arm) => arm === 'ASSISTED').length;
    return assisted * 2 < drawn.length ? 'ASSISTED' : 'UNASSISTED';
  }
  return random() < 0.5 ? 'ASSISTED' : 'UNASSISTED';
}

/**
 * TM-017. The `ai_run.purpose` values that belong to each task. The
 * certificate is proposed by rules, with no attempt, so whether the assistant
 * was used in it cannot be told (null).
 */
const PURPOSES: Record<Task, readonly string[] | null> = {
  preparation: ['preparation-reading'],
  note: ['note-draft', 'note-questions'],
  diagnosis: ['cie10-problems', 'cie10-codes'],
  prescription: ['prescription-lines', 'prescription-mapping'],
  order: ['order-exams'],
  certificate: null,
};

export function purposesOf(task: Task): readonly string[] | null {
  return PURPOSES[task];
}
