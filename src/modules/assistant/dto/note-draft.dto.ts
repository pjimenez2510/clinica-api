import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { DRAFT_DOUBTS } from '../domain/note-draft';

/**
 * AS-086, AS-094, AS-096. The contract of the draft of the note. Responses
 * are schemas so `clinica-web` types them from OpenAPI.
 */

const phraseSchema = z.object({
  text: z.string(),
  /** The stretch of the conversation that says it; null when nothing does. */
  fromMs: z.number().int().nullable(),
  toMs: z.number().int().nullable(),
  /** AS-089. «Nadie lo dijo». */
  unsaid: z.boolean(),
  /** AS-480. Heard in Signos (the preparation's listening), with no minute of the conversation. */
  heardIn: z.enum(['preparation']).nullable(),
  /**
   * AS-499. Why the phrase is amber: `not-said` (no line backs it, or its
   * line does not say more than one of a figure, a side and a period),
   * `impression`, `chart-only` (only the chart says it), `date` (a date nobody
   * said), `signos` (heard in Signos outside the reason); AS-568: `figure`,
   * `side` or `period` (its line does not say that one thing); null when said.
   */
  doubt: z.enum(DRAFT_DOUBTS).nullable(),
});

const sectionSchema = z.object({
  id: z.uuid(),
  /** The key of the note's section (`clinical_note.content`). */
  section: z.string(),
  title: z.string(),
  /** What «Aceptar» writes into the section. */
  text: z.string(),
  phrases: z.array(phraseSchema),
  status: z.enum([
    'PROPOSED',
    'ACCEPTED',
    'ACCEPTED_WITH_CHANGES',
    'DISCARDED',
  ]),
  /** AS-090, AS-101. The text accepted earlier for this section: swapped, not added twice. */
  acceptedBefore: z.string().nullable(),
  /** AS-029, AS-099. Written by the demonstration's script, not by a model. */
  demo: z.boolean(),
});

export const noteDraftOverviewSchema = z.object({
  /** The newest draft asked for; null when none was. */
  draft: z
    .object({
      id: z.uuid(),
      status: z.enum(['QUEUED', 'RUNNING', 'DONE', 'FAILED']),
      upToMs: z.number().int(),
      /**
       * AS-649, AS-655. Which transcript it read: C6's (`whole`) or the final
       * pass's (`listening`), when C6 could not be made.
       */
      source: z.enum(['whole', 'listening']).nullable(),
      /** AS-093. The error code of a failed draft. */
      failureCode: z.string().nullable(),
      requestedAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  /** How far the sections shown go, in the listening's clock. */
  coveredUpToMs: z.number().int(),
  transcriptUpToMs: z.number().int(),
  /**
   * AS-662. The stretches the pass did not hear that the last finished draft
   * read, in order: the note says what is missing.
   */
  unheard: z.array(
    z.object({ startMs: z.number().int(), endMs: z.number().int() }),
  ),
  sections: z.array(sectionSchema),
  /** AS-029. The demonstration mode is on. */
  demo: z.boolean(),
});
/** Response of GET and POST /encounters/:encounterId/assistant/note-draft. */
export class NoteDraftOverviewDto extends createZodDto(
  noteDraftOverviewSchema,
) {}

export const acceptDraftSectionSchema = z.object({
  /** The note the screen saved the section into, with `If-Match` (EN-281). */
  noteId: z.uuid({ message: 'Indique la nota en que se guardó la sección' }),
});
/** Body of POST …/note-draft/sections/:suggestionId/accept. */
export class AcceptDraftSectionDto extends createZodDto(
  acceptDraftSectionSchema,
) {}

/**
 * AS-549. «Aceptar las N»: the note as the screen leaves it, with `If-Match`,
 * and the sections it accepts into it. The content's shape is the one
 * `PATCH …/notes/:noteId` takes (EN-023): text by section, and
 * «niega antecedentes» as the only `true`.
 */
export const acceptDraftSectionsSchema = z.object({
  noteId: z.uuid({ message: 'Indique la nota en que se guardan las secciones' }), // prettier-ignore
  content: z
    .object({ backgroundDenied: z.literal(true).optional() })
    .catchall(z.string({ error: 'Cada sección del formulario es texto' })),
  suggestionIds: z
    .array(z.uuid())
    .min(1, { message: 'Indique las secciones que acepta' })
    .max(20),
});
/** Body of POST …/note-draft/sections/accept. */
export class AcceptDraftSectionsDto extends createZodDto(
  acceptDraftSectionsSchema,
) {}

export const acceptedDraftSectionsSchema = z.object({
  /** EN-281. The note's revision after the write: the screen's next `If-Match`. */
  revision: z.number().int(),
  draft: noteDraftOverviewSchema,
});
/** Response of POST …/note-draft/sections/accept. */
export class AcceptedDraftSectionsDto extends createZodDto(
  acceptedDraftSectionsSchema,
) {}
