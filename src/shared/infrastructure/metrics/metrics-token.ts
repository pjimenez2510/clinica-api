import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * AU-087. Whether `Authorization: Bearer <token>` carries the metrics token.
 *
 * Both sides are hashed before the comparison so it is constant-time whatever
 * the presented length: `timingSafeEqual` refuses buffers of different sizes,
 * and returning early on the length would tell how long the token is.
 */
export function bearerMatches(
  authorization: string | undefined,
  token: string,
): boolean {
  const presented = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '')?.[1];
  if (presented === undefined) return false;
  const digest = (value: string): Buffer =>
    createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(presented), digest(token));
}
