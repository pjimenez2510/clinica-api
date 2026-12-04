import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { CHART_DOUBTS } from '../domain/chart-background';

/**
 * AS-263 to AS-265. The contract of the proposals of the chart in
 * Antecedentes. Responses are schemas so `clinica-web` types them from
 * OpenAPI; every kind carries every field, null where it does not apply.
 */
/** AS-593, AS-665. A stretch the pass jumped without hearing it. */
const unheardStretchSchema = z.object({
  startMs: z.number().int(),
  endMs: z.number().int(),
});

const chartProposalSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['chart-no-allergy', 'chart-allergy', 'chart-history']),
  /** What would be recorded, as one line: «Hipertensión arterial · Madre». */
  text: z.string(),
  /** AS-263 (P2). Its line of the conversation, and the stretch of it. */
  quote: z.string(),
  fromMs: z.number().int(),
  toMs: z.number().int(),
  /** `chart-allergy`: what `POST /patients/:id/allergies` receives. */
  substance: z.string().nullable(),
  /** EN-084. The CNMB medicine the substance is, when it is one. */
  substanceConceptId: z.uuid().nullable(),
  reaction: z.string().nullable(),
  /** `chart-history`: what `POST /patients/:id/history` receives. */
  history: z.enum(['PERSONAL', 'FAMILY']).nullable(),
  description: z.string().nullable(),
  relative: z.string().nullable(),
  /** AS-264. «Sin alergias» with an active allergy on the chart: not recorded as is. */
  conflict: z.enum(['active-allergy']).nullable(),
  /** AS-292. The chart already has it in these words: not recorded as new. */
  alreadyAs: z.string().nullable(),
  /** AS-497. In ámbar, and why; null when the rule backs it. Accepting it asks `confirmed: true`. */
  doubt: z.enum(CHART_DOUBTS).nullable(),
  /** AS-497. Denied or ruled out in its line («¿…penicilina? No.»): seen, never accepted. */
  withdrawn: z.boolean(),
  /** AS-497. Whether it may be accepted: false for a denied one and for «sin alergias» not backed. */
  registrable: z.boolean(),
  /** AS-029. Written by the demonstration script, not by a model. */
  demo: z.boolean(),
  /** AS-626. Which listening heard it: «Dicho en la preparación» (AS-628). */
  scope: z.enum(['CONSULTATION', 'PREPARATION']),
  /** AS-624. Who said its line, as the listening heard it; null when unknown. */
  speaker: z.enum(['PROFESSIONAL', 'PATIENT']).nullable(),
});

export const chartOverviewSchema = z.object({
  proposals: z.array(chartProposalSchema),
  /** AS-029. The demonstration mode is on: nothing here came from a model. */
  demo: z.boolean(),
  /**
   * AS-665. What the current reading of each listening did not hear, in its
   * own clock: «Faltan N s de la conversación (min MM:SS)» (AS-668).
   */
  unheard: z.object({
    consultation: z.array(unheardStretchSchema),
    preparation: z.array(unheardStretchSchema),
  }),
  /**
   * AS-674. Each listening's last run settled on the transcript without
   * voices: what it proposes says so.
   */
  voiceless: z.object({ consultation: z.boolean(), preparation: z.boolean() }),
});
/** Response of GET and of accepting or discarding a proposal of the chart. */
export class ChartOverviewDto extends createZodDto(chartOverviewSchema) {}

/** AS-265. Body of accepting: the record just made by the chart's own route. */
export const acceptChartProposalSchema = z
  .object({
    recordId: z.uuid({ message: 'Indique el registro de la ficha' }),
    /** AS-497. The physician's own confirmation of a proposal in ámbar. */
    confirmed: z.boolean().optional(),
  })
  .strict();
export class AcceptChartProposalDto extends createZodDto(
  acceptChartProposalSchema,
) {}
