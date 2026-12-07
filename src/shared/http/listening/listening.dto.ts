import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * AS-045, AS-056. The contract of the listening. The audio channel itself is
 * not HTTP and is not in OpenAPI: its messages are described in
 * `listening.gateway.ts`.
 *
 * In `shared/http` since the third cut of A11: the listening's controller and
 * the preparation's (`assistant`) publish the same `ListeningDto`, and one
 * class is one schema in the OpenAPI document.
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
  /** AS-167. The patient has the authorization to record standing. */
  recordingAuthorized: z.boolean(),
  /** AS-525. When its transcript was last erased by hand; null if never. */
  erasedAt: z.iso.datetime().nullable(),
  /**
   * AS-593, AS-644. The transcript, in turns: only with
   * `ASSISTANT_FINAL_PASS` on; off, absent (and nothing is listened to).
   */
  final: z
    .object({
      state: z.enum(['pending', 'complete', 'incomplete']),
      reason: z
        .enum([
          'audio-missing',
          'service-unavailable',
          'attention-closed',
          'revoked',
        ]) // prettier-ignore
        .nullable(),
      /** On the clock of the listening: the live lines go on from here. */
      confirmedUntilMs: z.number().int(),
      /**
       * AS-593. Stretches the final pass jumped (audio missing, refused by
       * clinica-ai): only heard live, so their live lines stay on screen.
       */
      unheard: z.array(
        z.object({ startMs: z.number().int(), endMs: z.number().int() }),
      ),
      /**
       * AS-673. Who said each word: known once the whole pass named the
       * voices (`available`), still to come (`pending`), or not to be
       * known for this run (`unavailable`).
       */
      voices: z.enum(['pending', 'available', 'unavailable']),
      /**
       * AS-638. The transcript of the last run made again over its whole
       * audio at «Detener»: preparing, ready (the turns are it) or failed
       * (the turns are the final pass's); null when it was not asked.
       */
      whole: z.enum(['preparing', 'ready', 'failed']).nullable(),
      /** AS-636. Why it failed. */
      wholeReason: z
        .enum([
          'service-unavailable',
          'attention-closed',
          'revoked',
          'assistant-off',
          'listening-resumed',
          'too-thin',
          'audio-missing',
        ])
        .nullable(),
      /**
       * AS-646. Which transcript the last run settled on: C6's (`whole`) or
       * the final pass's (`listening`); null until nothing will change it.
       */
      settled: z.enum(['whole', 'listening']).nullable(),
      /**
       * AS-681. The run settled, `<from>-<until>` in ms of the listening's
       * clock; null while nothing is settled. A screen that did not press
       * «Detener» reads what it did not read yet.
       */
      run: z.string().nullable(),
      /**
       * AS-648. It may still change: listening, its closing pass on the way
       * (for 2 minutes at most) or C6 being made. Readings by hand answer 409.
       */
      settling: z.boolean(),
      turns: z.array(
        z.object({
          order: z.number().int(),
          voice: z
            .enum(['professional', 'other-1', 'other-2', 'other-3', 'other-4'])
            .nullable(),
          startMs: z.number().int(),
          endMs: z.number().int(),
          text: z.string(),
          /** AS-592. Where the voice was not clear; `from`/`to` index `text`. */
          unsure: z.array(
            z.object({
              startMs: z.number().int(),
              endMs: z.number().int(),
              from: z.number().int(),
              to: z.number().int(),
            }),
          ),
        }),
      ),
    })
    .optional(),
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
