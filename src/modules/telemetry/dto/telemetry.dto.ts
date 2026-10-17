import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { MEASURED_TASKS } from '../../../shared/telemetry/measured-task';
import { EVALUATION_DESIGNS } from '../application/telemetry.store';

/**
 * REQ-188. The contract of the task-time evaluation.
 *
 * ⚠️ NO FIELD HERE CARRIES A PERSON, AN ENCOUNTER OR TEXT OF THE RECORD
 * (TM-022): evaluation ids and instants, site ids and names, task and arm
 * codes, counts and milliseconds. A field added here with a user or an
 * encounter is the leak TM-022 forbids, and the integration test that reads
 * every response for them fails.
 */

const instant = z.iso.datetime();

export const evaluationSchema = z.object({
  id: z.uuid(),
  openedAt: instant,
  closedAt: instant.nullable(),
  /** TM-031. */
  design: z.enum(EVALUATION_DESIGNS),
});
export class EvaluationDto extends createZodDto(evaluationSchema) {}
export type EvaluationResponse = z.infer<typeof evaluationSchema>;

export const evaluationsSchema = z.object({
  evaluations: z.array(evaluationSchema),
});
export class EvaluationsDto extends createZodDto(evaluationsSchema) {}
export type EvaluationsResponse = z.infer<typeof evaluationsSchema>;

/** TM-006, TM-009. */
export const encounterArmSchema = z.object({
  evaluationOpen: z.boolean(),
  arm: z.enum(['ASSISTED', 'UNASSISTED']).nullable(),
});
export class EncounterArmDto extends createZodDto(encounterArmSchema) {}
export type EncounterArmResponse = z.infer<typeof encounterArmSchema>;

/** TM-021. Optionally one site of the caller's scope. */
export const taskTimesQuerySchema = z.object({
  siteId: z.uuid('Elija una sede de la lista').optional(),
});
export class TaskTimesQueryDto extends createZodDto(taskTimesQuerySchema) {}

const count = z.number().int().nonnegative();

/** TM-021. One task in one arm. */
export const taskTimeFiguresSchema = z.object({
  task: z.enum(MEASURED_TASKS),
  arm: z.enum(['ASSISTED', 'UNASSISTED', 'NONE']),
  encounters: count,
  /** Null for the certificate, whose use cannot be told (TM-017). */
  usedEncounters: count.nullable(),
  medianMs: z.number().nonnegative(),
  p90Ms: z.number().nonnegative(),
});

/** TM-021, TM-022. */
export const taskTimesSchema = z.object({
  evaluation: evaluationSchema,
  siteId: z.uuid().nullable(),
  sites: z.array(z.object({ id: z.uuid(), name: z.string() })),
  ownOnly: z.boolean(),
  siteRequired: z.boolean(),
  rows: z.array(taskTimeFiguresSchema),
});
export class TaskTimesDto extends createZodDto(taskTimesSchema) {}
export type TaskTimesResponse = z.infer<typeof taskTimesSchema>;

/** TM-031. Without a design, the crossover of §3. */
export const openEvaluationSchema = z.object({
  design: z.enum(EVALUATION_DESIGNS).optional(),
});
export class OpenEvaluationDto extends createZodDto(
  // No body at all is the crossover, as opening always was.
  z.preprocess((body) => body ?? {}, openEvaluationSchema),
) {}
