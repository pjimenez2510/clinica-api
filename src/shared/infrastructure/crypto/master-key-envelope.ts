import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  type ScryptOptions,
} from 'node:crypto';
import { readFile } from 'node:fs/promises';

/**
 * ADR-004 «Custodia», ADR-019. AES-256-GCM under a key derived by scrypt from
 * a master passphrase that lives in a FILE outside the database. What a
 * certificate of the establishment (SRI-023) and a practitioner's .p12
 * (DOC-135) are sealed with: one secret to keep and to rotate.
 *
 * WHY NOT VAULT, WHY NOT AN ENV VAR. ADR-004 weighed both: Vault still needs a
 * root secret of its own and only moves the problem; an environment variable
 * leaks through `docker inspect`, crash dumps and error reports. A Docker
 * secret is a file, so the setting is the file's PATH (SRI-024).
 *
 * THE PASSPHRASE IS READ AT THE POINT OF USE, never cached: rotating the
 * secret file takes effect without a restart, and nothing holds it in memory
 * between two signatures (SRI-025).
 *
 * Envelope: `iv (12) ‖ tag (16) ‖ ciphertext`. GCM authenticates, so a
 * tampered row fails to open instead of decrypting into garbage.
 */
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

/** A passphrase shorter than this is a misconfiguration, not a passphrase. */
const MIN_PASSPHRASE_LENGTH = 16;

/** OWASP's floor for scrypt (N=2^17 is the stronger profile; 2^15 is the minimum). */
const SCRYPT: ScryptOptions = {
  N: 2 ** 15,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024,
};

/**
 * The master passphrase, or `null` when the file is not set, cannot be read
 * or is too short to resist an offline attack on a stolen dump. Each caller
 * turns `null` into its own module's error.
 */
export async function readMasterPassphrase(
  path: string | undefined,
): Promise<string | null> {
  if (!path) return null;
  let passphrase: string;
  try {
    passphrase = (await readFile(path, 'utf8')).trim();
  } catch {
    return null;
  }
  return passphrase.length < MIN_PASSPHRASE_LENGTH ? null : passphrase;
}

export function newEnvelopeSalt(): Buffer {
  return randomBytes(SALT_BYTES);
}

export async function sealEnvelope(
  plain: Buffer,
  salt: Buffer,
  passphrase: string,
): Promise<Buffer> {
  const key = await deriveKey(passphrase, salt);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  key.fill(0);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

/**
 * Opens envelopes sealed with the same salt with ONE scrypt derivation (about
 * 32 MB and tens of milliseconds apiece, on the pool the login's password
 * hashing also uses).
 */
export async function openEnvelopes(
  sealed: readonly Buffer[],
  salt: Buffer,
  passphrase: string,
): Promise<Buffer[]> {
  const key = await deriveKey(passphrase, salt);
  const opened: Buffer[] = [];
  try {
    for (const envelope of sealed) {
      const iv = envelope.subarray(0, IV_BYTES);
      const tag = envelope.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      opened.push(
        Buffer.concat([
          decipher.update(envelope.subarray(IV_BYTES + TAG_BYTES)),
          decipher.final(),
        ]),
      );
    }
    return opened;
  } catch (error) {
    // SRI-025. What opened before a later envelope failed does not outlive
    // the failure.
    for (const plain of opened) plain.fill(0);
    throw error;
  } finally {
    key.fill(0);
  }
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, KEY_BYTES, SCRYPT, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}
