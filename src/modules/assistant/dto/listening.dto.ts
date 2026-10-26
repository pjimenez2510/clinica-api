import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * AS-045, AS-056. The contract of the listening. The audio channel itself is
 * not HTTP and is not in OpenAPI: its messages are described in
 * `listening.gateway.ts`.
 */

const ticketSchema = z.object({
  /** Single use, sent as the first message of the channel; never in a URL. */
  ticket: z.string(),
  expiresAt: z.iso.datetime(),
});

const sessionSchema = z.object({
  state: z.enum(['LISTENING', 'PAUSED', 'STOPPED']),
  /** The clock of the consultation, in ms. */
  offsetMs: z.number().int(),
  /** Why the system paused it, as a code; null when nobody but the physician did. */
  reason: z
    .enum(['device-lost', 'recognizer-failed', 'store-failed'])
    .nullable(),
  device: z.string(),
  /** Whether a channel is capturing right now. */
  capturing: z.boolean(),
  startedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const listeningSchema = z.object({
  session: sessionSchema.nullable(),
  segments: z.array(
    z.object({
      startMs: z.number().int(),
      endMs: z.number().int(),
      text: z.string(),
      /** AS-315. Who said it, by the voiceprint; null without one. */
      speaker: z.enum(['PROFESSIONAL', 'PATIENT']).nullable().optional(),
      /** AS-317. `PROFESSIONAL` once corrected by hand. */
      speakerSource: z.enum(['MODEL', 'PROFESSIONAL']).nullable().optional(),
      /**
       * AS-529. Who was listening when it was heard —whose voiceprint labels
       * it «PROFESSIONAL»—, by name; null on lines kept before it was known.
       */
      heardBy: z
        .object({ firstName: z.string(), lastName: z.string() })
        .nullable()
        .optional(),
    }),
  ),
  /** AS-167. The patient has the authorization to record standing. */
  recordingAuthorized: z.boolean(),
  /** AS-525. When its transcript was last erased by hand; null if never. */
  erasedAt: z.iso.datetime().nullable(),
});

/** AS-168. What registering the authorization from the attention answers. */
const recordingAuthorizationSchema = z.object({
  recordingAuthorized: z.boolean(),
});

/** AS-317. Who said the line, as the professional says. */
const lineSpeakerSchema = z.object({
  speaker: z.enum(['PROFESSIONAL', 'PATIENT']),
});

export class LineSpeakerDto extends createZodDto(lineSpeakerSchema) {}
export class ListeningTicketDto extends createZodDto(ticketSchema) {}
export class ListeningDto extends createZodDto(listeningSchema) {}
export class RecordingAuthorizationDto extends createZodDto(
  recordingAuthorizationSchema,
) {}
