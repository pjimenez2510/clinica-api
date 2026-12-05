import { createHmac, randomBytes } from 'node:crypto';

/** AU-097. A key lives at most this long. */
export const LIVE_REF_ROTATION_MS = 86_400_000;

/** `<key id>.<mac>`: 8 and 22 base64url characters (6 and 16 bytes). */
export const LIVE_REF_PATTERN = /^[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{22}$/;

/** The key a reference was made with: two of different keys cannot be compared. */
export function keyOfRef(ref: string): string {
  return ref.slice(0, ref.indexOf('.'));
}

interface Key {
  id: string;
  secret: Buffer;
  createdAt: number;
}

/**
 * AU-097, EN-336 (D-361 §7). THE ATTENTION AN `encounter` EVENT IS ABOUT,
 * WITHOUT SAYING WHICH.
 *
 * A screen that read an attention got its reference (`liveRef`); an event
 * that carries the same one is about it. To anybody else the reference is
 * noise: an HMAC of the identifier under a random key that never leaves this
 * process.
 *
 * THE KEY ROTATES at most every `LIVE_REF_ROTATION_MS`, and at every start, so
 * a reference does not follow an attention beyond its day. Its id travels in
 * the reference: a screen holding one of another key cannot tell, and reads
 * again —which brings it the new one—. In memory and not in the `.env`: with
 * one instance (D-361 §6) that is enough, and with several a reference of
 * another instance only makes a screen read, as before.
 *
 * `now` is a function so tests move it; the app's clock otherwise, which the
 * walkthroughs move too (a clock that went back renews the key as well).
 */
export class LiveEventRefs {
  private key: Key | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  refOf(encounterId: string): string {
    const key = this.currentKey();
    const mac = createHmac('sha256', key.secret)
      .update(encounterId)
      .digest()
      .subarray(0, 16)
      .toString('base64url');
    return `${key.id}.${mac}`;
  }

  private currentKey(): Key {
    const now = this.now();
    const key = this.key;
    if (
      key &&
      now >= key.createdAt &&
      now - key.createdAt < LIVE_REF_ROTATION_MS
    ) {
      return key;
    }
    this.key = {
      id: randomBytes(6).toString('base64url'),
      secret: randomBytes(32),
      createdAt: now,
    };
    return this.key;
  }
}
