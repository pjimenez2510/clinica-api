import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AS-575, AS-576. The audio is encrypted in this process before it reaches
 * the bucket: the store never sees it in the clear. AES-256-GCM with a nonce
 * of its own per chunk and the version and the chunk's name as authenticated
 * data, so a chunk cannot be passed off as another one, nor read as another
 * version.
 *
 * Layout: version (1 byte) ‖ nonce (12) ‖ tag (16) ‖ ciphertext.
 */
const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + NONCE_BYTES + TAG_BYTES;

export function sealAudio(key: Buffer, name: string, pcm: Buffer): Buffer {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(authenticated(name));
  const body = Buffer.concat([cipher.update(pcm), cipher.final()]);
  return Buffer.concat([
    Buffer.from([VERSION]),
    nonce,
    cipher.getAuthTag(),
    body,
  ]);
}

/** Throws when the chunk was changed, renamed, or sealed with another key. */
export function openAudio(key: Buffer, name: string, sealed: Buffer): Buffer {
  if (sealed.length < HEADER_BYTES || sealed[0] !== VERSION) {
    throw new Error('listening audio: unknown seal');
  }
  const nonce = sealed.subarray(1, 1 + NONCE_BYTES);
  const tag = sealed.subarray(1 + NONCE_BYTES, HEADER_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(authenticated(name));
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(sealed.subarray(HEADER_BYTES)),
    decipher.final(),
  ]);
}

function authenticated(name: string): Buffer {
  return Buffer.concat([Buffer.from([VERSION]), Buffer.from(name, 'utf8')]);
}
