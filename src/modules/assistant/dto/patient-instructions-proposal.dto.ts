import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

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
