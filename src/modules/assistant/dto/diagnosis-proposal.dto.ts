import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * AS-027, AS-036, AS-037. The contract of the CIE-10 the assistant proposes.
 * Responses are schemas so `clinica-web` types them from OpenAPI.
 */

const offeredCodeSchema = z.object({
  conceptId: z.uuid(),
  code: z.string(),
  display: z.string(),
});

const baselineCodeSchema = offeredCodeSchema.extend({
  /** Where it comes from: the patient's own history, or the clinic's frequency. */
  source: z.enum(['history', 'frequency']),
  times: z.number().int(),
  /** `YYYY-MM-DD`, in America/Guayaquil. */
  lastUsedOn: z.string(),
});

const problemSchema = z.object({
  id: z.uuid(),
  /** AS-495. In ámbar, and why; null when sure. */
  doubt: z
    .enum([
      'negation',
      'copied-with-more',
      'short-quote',
      'doubted',
      'suggested',
      'against-result',
    ])
    .nullable(),
  /** AS-601. Not named by the note: suggested by the assistant. */
  suggested: z.boolean(),
  /** AS-601. The sentences of the note that back a suggestion. */
  support: z.array(z.object({ quote: z.string(), section: z.string() })),
  /** AS-603. What a result of its tests says of it. */
  evidence: z
    .object({ line: z.string(), verdict: z.enum(['confirms', 'against']) })
    .nullable(),
  /** AS-603. The certainty the record is proposed with. */
  certainty: z.enum(['PRESUMPTIVE', 'DEFINITIVE']),
  /** AS-604. The ordered test that would confirm it. */
  confirmingTest: z.string().nullable(),
  /** AS-495. Ruled out in the note: seen, never recorded. */
  withdrawn: z.boolean(),
  problem: z.string(),
  /** The phrase of the note that states it (P2). */
  quote: z.string(),
  /** The key of the note's section the phrase is in. */
  section: z.string(),
  candidates: z.array(
    offeredCodeSchema.extend({
      /** Already recorded in this attention. */
      recorded: z.boolean(),
    }),
  ),
  /** AS-267. The symptoms this diagnosis explains, with their phrase: not codes. */
  symptoms: z.array(z.object({ problem: z.string(), quote: z.string() })),
  /**
   * AS-463. «Subsecuente» when the note presents it as a known disease
   * (control, seguimiento, estable); null leaves it to the chart (EN-184).
   */
  occurrence: z.enum(['SUBSEQUENT']).nullable(),
  status: z.enum([
    'PROPOSED',
    'ACCEPTED',
    'ACCEPTED_WITH_CHANGES',
    'DISCARDED',
  ]),
  diagnosisId: z.uuid().nullable(),
  /** AS-029. Written by the demonstration script, not by a model. */
  demo: z.boolean(),
});

export const diagnosisOverviewSchema = z.object({
  baseline: z.array(baselineCodeSchema),
  problems: z.array(problemSchema),
  readAt: z.iso.datetime().nullable(),
  /** AS-029. The demonstration mode is on: nothing here came from a model. */
  demo: z.boolean(),
});
/** Response of GET /encounters/:encounterId/assistant/diagnoses. */
export class DiagnosisOverviewDto extends createZodDto(
  diagnosisOverviewSchema,
) {}

export const diagnosisReadingSchema = diagnosisOverviewSchema.extend({
  /** AS-044. How many problems this reading proposed: 0 is said on screen. */
  found: z.number().int(),
  /** Problems the model named whose phrase is not in the note: dropped. */
  dropped: z.number().int(),
});
/** Response of POST /encounters/:encounterId/assistant/diagnoses/read. */
export class DiagnosisReadingDto extends createZodDto(diagnosisReadingSchema) {}

export const acceptDiagnosisProposalSchema = z.object({
  /** The diagnosis the physician recorded from the proposal (EN-040). */
  diagnosisId: z.uuid({ message: 'Indique el diagnóstico registrado' }),
  /** AS-495. The physician's own tap on a problem in ámbar. */
  confirmed: z.boolean().optional(),
});
/** Body of POST …/assistant/diagnoses/:suggestionId/accept. */
export class AcceptDiagnosisProposalDto extends createZodDto(
  acceptDiagnosisProposalSchema,
) {}
