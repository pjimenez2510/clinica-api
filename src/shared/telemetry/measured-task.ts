import { SetMetadata } from '@nestjs/common';

/**
 * TM-003, TM-011 (REQ-188). The route that closes a task of the encounter says
 * so here, and only here: the task is decided by the route, never by the
 * request. Ported from SIGMAI's `task.decorator`.
 *
 * In `shared/` because the closing routes belong to four modules (`encounter`,
 * `prescription`, `orders`, `certificates`) and `telemetry`, which times them,
 * may not import any of them. The marker changes nothing in the route: the
 * global interceptor of `telemetry` reads it after the route answered.
 */
export const MEASURED_TASKS = [
  'preparation',
  'note',
  'diagnosis',
  'prescription',
  'order',
  'certificate',
] as const;

export type MeasuredTaskName = (typeof MEASURED_TASKS)[number];

/**
 * Where the encounter of the closed task is found: the route parameter that
 * holds it, and what that parameter identifies. A prescription or an order is
 * issued by its own id (TM-015), and its encounter is read from the base.
 */
export type MeasuredSubject =
  { encounter: string } | { prescription: string } | { order: string };

export interface MeasuredTaskMetadata {
  task: MeasuredTaskName;
  subject: MeasuredSubject;
}

export const MEASURED_TASK_KEY = 'telemetry:measured-task';

/** TM-020. The header the screen sends the timing in; lower-case, as Node reads it. */
export const TASK_TIMING_HEADER = 'x-task-timing';

export const MeasuredTask = (
  task: MeasuredTaskName,
  subject: MeasuredSubject,
): MethodDecorator =>
  SetMetadata(MEASURED_TASK_KEY, {
    task,
    subject,
  } satisfies MeasuredTaskMetadata);
