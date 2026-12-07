import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { PREPARATION_FIELDS } from '../domain/preparation-reading';

/**
 * AS-427 (D-286). The contract of the consultation read for Signos: the
 * preparation's (AS-245), each value with who said it by the voiceprint.
 */
const field = z.enum(PREPARATION_FIELDS);
/** AS-431. `PHYSICIAN` by the voiceprint only; null otherwise, never guessed. */
const voice = z.enum(['PHYSICIAN']).nullable();

const proposed = z.object({
  value: z.number(),
  startMs: z.number().int().nullable(),
  quote: z.string().nullable(),
  voice,
});

export const consultationVitalsReadingSchema = z.object({
  /** AS-432. `rules` when the assistant did not read: only the physician's voice. */
  reader: z.enum(['assistant', 'rules']),
  demo: z.boolean(),
  /** AS-429. The values measured now on this patient, by the taking's field. */
  values: z.partialRecord(field, proposed),
  heightPosition: z
    .object({
      value: z.enum(['STANDING', 'LYING']),
      startMs: z.number().int().nullable(),
      quote: z.string().nullable(),
    })
    .nullable(),
  /** Named, but not proposed: typed by hand. */
  unclear: z.array(field),
  /** AS-295. Proposed apart: the phrase names another sign. */
  doubtful: z.array(
    z.object({
      field,
      value: z.number(),
      startMs: z.number().int(),
      quote: z.string(),
      named: field,
      voice,
    }),
  ),
  /** AS-434. Said with two values or more: each with its phrase; nobody chose one. */
  repeated: z.array(
    z.object({
      field,
      said: z.array(
        z.object({
          value: z.number(),
          startMs: z.number().int(),
          quote: z.string(),
          voice,
        }),
      ),
    }),
  ),
  upToMs: z.number().int(),
  /**
   * AS-666. The stretches the reading did not hear, in the listening's clock:
   * «Faltan N s de la conversación (min MM:SS)» beside the proposal (AS-668).
   */
  unheard: z.array(z.object({ startMs: z.number().int(), endMs: z.number().int() })), // prettier-ignore
});

export class ConsultationVitalsReadingDto extends createZodDto(
  consultationVitalsReadingSchema,
) {}
