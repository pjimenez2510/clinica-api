import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * AS-524. `todas` for every site (AS-521), said on purpose: a missing or
 * misspelt site is a 422, never «every site» (review).
 */
const storedQuerySchema = z.object({
  siteId: z.union([z.uuid(), z.literal('todas')]),
});

/**
 * AS-520, AS-521. `null` is every site, and it has to be written: an empty
 * body or an unknown key is a 422, never the widest erasure (review).
 */
const eraseSchema = z.strictObject({ siteId: z.uuid().nullable() });

/** AS-524. Numbers only: no text of the conversation. */
const storedSchema = z.object({
  /** Attentions with phrases or exchanges. */
  encounters: z.number().int(),
  /** Phrases of the consultation and of the preparation. */
  segments: z.number().int(),
  /** What the assistant sent and received. */
  exchanges: z.number().int(),
  /** AS-598. Words of the definitive transcript. */
  words: z.number().int(),
  /** AS-530. Attentions in progress: their text is not erased now. */
  inProgress: z.number().int(),
  /** The last erasure that reached this site, or null. */
  lastErasedAt: z.iso.datetime().nullable(),
});

/** AS-523. What was erased. */
const erasureSchema = z.object({
  /** Null when there was nothing to erase: then nothing is recorded. */
  id: z.uuid().nullable(),
  erasedAt: z.iso.datetime(),
  encounters: z.number().int(),
  segments: z.number().int(),
  exchanges: z.number().int(),
});

export class StoredTranscriptsQueryDto extends createZodDto(
  storedQuerySchema,
) {}
export class EraseTranscriptsDto extends createZodDto(eraseSchema) {}
export class StoredTranscriptsDto extends createZodDto(storedSchema) {}
export class TranscriptErasureDto extends createZodDto(erasureSchema) {}
