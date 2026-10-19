import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** AS-408. Up to 2000 characters a section, as the table bounds it. */
const section = z.string().max(2000);

/**
 * AS-408. The four sections the physician writes, and the revision read.
 * `strict`: a body naming the medicines is refused, not ignored — they are
 * the receta's (AS-406).
 */
export const patientInstructionsWriteSchema = z
  .object({
    condition: section,
    avoid: section,
    warningSigns: section,
    returnWhen: section,
    /** 0 while nothing was saved. */
    revision: z.number().int().min(0),
  })
  .strict();

export class PatientInstructionsWriteDto extends createZodDto(
  patientInstructionsWriteSchema,
) {}

/** AS-410. Handing the sheet over, from the revision read. */
export const patientInstructionsDeliverySchema = z
  .object({ revision: z.number().int().min(0) })
  .strict();

export class PatientInstructionsDeliveryDto extends createZodDto(
  patientInstructionsDeliverySchema,
) {}

const medication = z.object({
  drug: z.string(),
  dose: z.string().nullable(),
  frequency: z.string().nullable(),
  route: z.string().nullable(),
  days: z.string().nullable(),
  total: z.string().nullable(),
  instructions: z.string().nullable(),
});

/** AS-405, AS-406, AS-409. The sheet, its five sections in order. */
export const patientInstructionsSchema = z.object({
  encounterId: z.string().uuid(),
  patientName: z.string(),
  practitionerName: z.string(),
  /** The day of the attention, `YYYY-MM-DD` in `America/Guayaquil`. */
  clinicalDate: z.string(),
  sections: z.object({
    condition: z.string(),
    medications: z.array(medication),
    avoid: z.string(),
    warningSigns: z.string(),
    returnWhen: z.string(),
  }),
  /** AS-409. Null when the sheet has no word to measure. */
  readability: z
    .object({
      fernandezHuerta: z.number(),
      sol: z.number(),
      words: z.number().int(),
      sentences: z.number().int(),
      aboveSixthGrade: z.boolean(),
    })
    .nullable(),
  revision: z.number().int(),
  /** D-273 §2. Whether the caller may save and deliver it. */
  editable: z.boolean(),
  deliveredAt: z.string().datetime().nullable(),
  /** AS-418. The recetas changed after delivering: deliver it again. */
  outdated: z.boolean(),
  /** AS-446. The telephone and address of the attention's site, each null when it has none. */
  contact: z.object({ phone: z.string().nullable(), address: z.string().nullable() }), // prettier-ignore
  /** AS-446, AS-451. The lines printed under the warning signs, as the PDF says them. */
  contactLines: z.array(z.string()),
  /** AS-449, AS-451. Colloquial words of the list in the saved text, for the physician to change. */
  colloquial: z.array(z.string()),
});

export class PatientInstructionsDto extends createZodDto(
  patientInstructionsSchema,
) {}

/** AS-411, AS-414. The four prose sections proposed, and how many sentences fell. */
export const patientInstructionsProposalSchema = z.object({
  condition: z.string(),
  avoid: z.string(),
  warningSigns: z.string(),
  returnWhen: z.string(),
  dropped: z.number().int(),
  /** AS-448. Sentences that said again what their section said. */
  repeated: z.number().int(),
  /** AS-452. Sentences past the cap of a section (the warning signs have none). */
  beyond: z.number().int(),
  /** AS-452. Warning signs of the receta the proposal left out, added as written at the end. */
  addedSigns: z.number().int(),
  /** AS-449. Colloquial words of the list the proposal says, for the physician to change. */
  colloquial: z.array(z.string()),
});

export class PatientInstructionsProposalDto extends createZodDto(
  patientInstructionsProposalSchema,
) {}
