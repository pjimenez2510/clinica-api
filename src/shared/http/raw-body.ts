import type { Request } from 'express';

/**
 * The raw body `express.raw` captured, or the module's own refusal (audit
 * B10: this was written twice, in agenda and in documents).
 *
 * An absent buffer means the `Content-Type` did not match what `express.raw`
 * was mounted for, or a JSON body the JSON parser took first. That is the
 * same answer as a file of the wrong format, and deliberately so: telling the
 * two apart would only teach somebody to relabel a file. So the caller hands
 * in the error of a wrong file, and this returns it.
 */
export function rawBodyOf(req: Request, refuse: () => Error): Buffer {
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body)) throw refuse();
  return body;
}
