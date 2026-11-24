import { HttpStatus } from '@nestjs/common';
import type { Response } from 'express';

/**
 * SERVING A FILE, the same way from every route (audit B10). These lived in
 * `documents.controller.ts` and three other controllers imported them from
 * there; a controller is not a library of other controllers.
 *
 * The shapes are structural on purpose: `shared/` imports no module, and any
 * rendered or stored artefact that has these fields is served alike.
 */

/** A document composed in this request. */
export interface RenderedFile {
  content: Buffer;
  mimeType: string;
  fileName: string;
}

/** An archived artefact, served exactly as stored. */
export interface StoredFile {
  id: string;
  kind: string;
  content: Buffer;
  mimeType: string;
  byteSize: number;
  sha256: string;
}

/**
 * `inline` and not `attachment`: the ordinary act is «ver e imprimir», and a
 * forced download puts a PDF of somebody's chart in the Downloads folder of
 * every machine in the clinic.
 */
export function sendPdf(res: Response, rendered: RenderedFile): void {
  res
    .status(HttpStatus.OK)
    .setHeader('Content-Type', rendered.mimeType)
    .setHeader('Content-Length', rendered.content.byteLength)
    .setHeader('Content-Disposition', `inline; filename="${rendered.fileName}"`)
    // The chart of a person: never in a shared cache, never on disk.
    .setHeader('Cache-Control', 'no-store, private')
    .end(rendered.content);
}

/**
 * DOC-006. Serves an archived artefact exactly as stored, inline and uncached
 * like `sendPdf`. `Content-Length` is the stored `byte_size`, which DOC-004
 * keeps equal to the bytes.
 */
export function sendStored(res: Response, stored: StoredFile): void {
  res
    .status(HttpStatus.OK)
    .setHeader('Content-Type', stored.mimeType)
    .setHeader('Content-Length', stored.byteSize)
    .setHeader(
      'Content-Disposition',
      `inline; filename="${stored.kind.toLowerCase().replace(/_/g, '-')}-${stored.id}.pdf"`,
    )
    // An immutable artefact: the hash IS the validator, and it never changes.
    .setHeader('ETag', `"${stored.sha256}"`)
    .setHeader('Cache-Control', 'no-store, private')
    .end(stored.content);
}
