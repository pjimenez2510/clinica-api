import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import {
  DOSAGE_FORM_CODES,
  DOSE_UNIT_CODES,
  FREQUENCY_CODES,
  MEDICATION_ROUTE_CODES,
} from '../../../shared/clinical/prescription-vocabulary';

/**
 * AS-063 to AS-076. The contract of the receta the assistant proposes.
 * Responses are schemas so `clinica-web` types them from OpenAPI. No
 * medicine name of the model's travels: only the cuadro's (AS-065).
 */

const code = <T extends string>(codes: readonly T[]) =>
  z.enum(codes as [T, ...T[]]).nullable();

const fieldsSchema = z.object({
  form: code(DOSAGE_FORM_CODES),
  concentration: z.string().nullable(),
  route: code(MEDICATION_ROUTE_CODES),
  doseAmount: z.number().nullable(),
  doseUnit: code(DOSE_UNIT_CODES),
  frequency: code(FREQUENCY_CODES),
  frequencyText: z.string().nullable(),
  durationDays: z.number().int().nullable(),
  /** AS-503, PR-123. «Uso continuo»: no days, and the quantity left to the physician. */
  continuousUse: z.boolean(),
  quantity: z.number().nullable(),
});

/** AS-065, AS-071, AS-072, AS-487. Why it cannot go to the receta now. */
const blockSchema = z
  .enum([
    'withdrawn',
    'not-in-cnmb',
    'controlled',
    'already-prescribed',
    'allergy-exact',
    'allergy-check-failed',
  ])
  .nullable();

const lineSchema = z.object({
  id: z.uuid(),
  /** The note's own sentence (P2). */
  quote: z.string(),
  section: z.string(),
  /** The medicine of the cuadro; null shows only the sentence (AS-065). */
  medicine: z
    .object({ conceptId: z.uuid(), code: z.string(), display: z.string() })
    .nullable(),
  fields: fieldsSchema,
  instructions: z.string().nullable(),
  /** AS-067. The fields nobody wrote: «Nadie lo dijo». */
  unsaid: z.array(z.enum(['presentation', 'route', 'dose', 'quantity'])),
  /** AS-068. The dose was written by weight: nothing was calculated. */
  doseByWeight: z.boolean(),
  /** AS-069. Null without a medicine; `failed` when it could not be checked. */
  allergy: z.enum(['exact', 'class', 'none', 'failed']).nullable(),
  /** AS-065, AS-071, AS-072. Why it cannot go to the receta now. */
  block: blockSchema,
  status: z.enum([
    'PROPOSED',
    'ACCEPTED',
    'ACCEPTED_WITH_CHANGES',
    'DISCARDED',
  ]),
  prescriptionId: z.uuid().nullable(),
  /** AS-275. Linked and still in the receta; false once taken out; null undecided. */
  inPrescription: z.boolean().nullable(),
  /** AS-270. Why the medicine went without presentation. */
  presentationGap: z.enum(['none', 'several']).nullable(),
  /** AS-029. Written by the demonstration script, not by a model. */
  demo: z.boolean(),
  /**
   * AS-486 to AS-488. Ámbar: why (null when the only doubt is which medicine
   * of the cuadro), the word the note says, and what else was said with it.
   */
  doubt: z
    .object({
      reason: z
        .enum([
          'misheard',
          'not-in-cnmb',
          'choose',
          'copied-with-more',
          'negative-in-sentence',
          'keep-taking',
          'said-after',
        ]) // prettier-ignore
        .nullable(),
      heard: z.string(),
      after: z.string().nullable(),
    })
    .nullable(),
  /** AS-486. The candidates of the cuadro to choose from, in order (1-based at confirming). */
  options: z.array(
    z.object({
      medicine: z.object({ conceptId: z.uuid(), code: z.string(), display: z.string() }), // prettier-ignore
      controlled: z.boolean(),
      fields: fieldsSchema,
      unsaid: z.array(z.enum(['presentation', 'route', 'dose', 'quantity'])),
      doseByWeight: z.boolean(),
      presentationGap: z.enum(['none', 'several']).nullable(),
      text: z.string(),
      allergy: z.enum(['exact', 'class', 'none', 'failed']),
      block: blockSchema,
    }),
  ),
  /** AS-487 to AS-489. Named in the note, not for prescribing: never confirmed. */
  withdrawn: z.boolean(),
});

/** AS-466. A proposed «Signos de alarma» or «Recomendaciones no farmacológicas». */
const adviceSchema = z.object({
  id: z.uuid(),
  field: z.enum(['warningSigns', 'recommendations']),
  /** What goes into the field: the note's phrases, as written. */
  text: z.string(),
  /** Each phrase and the section of the note it is in (P2). */
  quotes: z.array(z.object({ quote: z.string(), section: z.string() })),
  status: z.enum(['PROPOSED', 'ACCEPTED', 'ACCEPTED_WITH_CHANGES', 'DISCARDED']), // prettier-ignore
  prescriptionId: z.uuid().nullable(),
  demo: z.boolean(),
});

export const prescriptionOverviewSchema = z.object({
  lines: z.array(lineSchema),
  advice: z.array(adviceSchema),
  /** AS-069, AS-070. Said once, above the lines. */
  allergies: z.object({
    checked: z.boolean(),
    uncoded: z.boolean(),
    notAsked: z.boolean(),
  }),
  readAt: z.iso.datetime().nullable(),
  demo: z.boolean(),
});
/** Response of GET /encounters/:encounterId/assistant/prescription. */
export class PrescriptionProposalOverviewDto extends createZodDto(
  prescriptionOverviewSchema,
) {}

export const prescriptionReadingSchema = prescriptionOverviewSchema.extend({
  /** AS-081, AS-466. How many lines and fields this reading proposed: 0 is said on screen. */
  found: z.number().int(),
  /** Lines the model read whose phrase is not in the note: dropped. */
  dropped: z.number().int(),
});
/** Response of POST …/assistant/prescription/read. */
export class PrescriptionProposalReadingDto extends createZodDto(
  prescriptionReadingSchema,
) {}

export const confirmPrescriptionProposalSchema = z.object({
  /** AS-073. The lines the physician accepted. */
  suggestionIds: z
    .array(z.uuid())
    .min(1, 'Acepte al menos un medicamento')
    .max(20, 'Una receta no puede llevar más de 20 medicamentos'),
  /**
   * AS-490. The physician's own tap on each line in ámbar, with the
   * candidate chosen (1-based) when it has them.
   */
  confirmed: z
    .array(
      z.object({
        suggestionId: z.uuid(),
        option: z.number().int().positive().nullable().optional(),
      }),
    )
    .max(20)
    .optional(),
});
/** Body of POST …/assistant/prescription/confirm. */
export class ConfirmPrescriptionProposalDto extends createZodDto(
  confirmPrescriptionProposalSchema,
) {}

export const confirmedLinesSchema = z.object({
  items: z.array(
    fieldsSchema.omit({ form: true, route: true }).extend({
      suggestionId: z.uuid(),
      conceptId: z.uuid(),
      dosageForm: code(DOSAGE_FORM_CODES),
      routeCode: code(MEDICATION_ROUTE_CODES),
      instructions: z.string().nullable(),
    }),
  ),
});
/** Response of POST …/assistant/prescription/confirm: nothing was written. */
export class ConfirmedPrescriptionLinesDto extends createZodDto(
  confirmedLinesSchema,
) {}

export const linkPrescriptionProposalSchema = z
  .object({
    /** The receta the draft was saved as (PR-001, PR-100). */
    prescriptionId: z.uuid({ message: 'Indique la receta guardada' }),
    lines: z
      .array(
        z.object({
          suggestionId: z.uuid(),
          /** 1-based, the receta's own order. */
          line: z.number().int().min(1).max(20),
          /** AS-490. The physician's own tap on a line in ámbar. */
          confirmed: z.boolean().optional(),
          /** AS-490. The candidate chosen (1-based), when the line had them. */
          option: z.number().int().positive().nullable().optional(),
        }),
      )
      .max(20),
    /** AS-466. The proposed fields the draft was saved with. */
    advice: z.array(z.uuid()).max(2).default([]),
  })
  .refine((body) => body.lines.length + body.advice.length > 0, {
    message: 'Indique qué propuestas fueron a la receta',
    path: ['lines'],
  });
/** Body of POST …/assistant/prescription/link. */
export class LinkPrescriptionProposalDto extends createZodDto(
  linkPrescriptionProposalSchema,
) {}
