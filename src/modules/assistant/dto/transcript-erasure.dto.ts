import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** AS-524. Absent: every site (AS-521). */
const storedQuerySchema = z.object({ siteId: z.uuid().optional() });

/** AS-520, AS-521. Absent: every site. */
const eraseSchema = z.object({ siteId: z.uuid().optional() });

/** AS-524. Numbers only: no text of the conversation. */
const storedSchema = z.object({
  /** Attentions with phrases or exchanges. */
  encounters: z.number().int(),
  /** Phrases of the consultation and of the preparation. */
  segments: z.number().int(),
  /** What the assistant sent and received. */
  exchanges: z.number().int(),
  /** The last erasure that reached this site, or null. */
  lastErasedAt: z.iso.datetime().nullable(),
});

/** AS-523. What was erased. */
const erasureSchema = z.object({
  id: z.uuid(),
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
