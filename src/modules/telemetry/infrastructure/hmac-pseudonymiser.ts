import { createHmac, randomBytes } from 'node:crypto';

import type { Pseudonymiser } from '../application/telemetry.store';

/**
 * TM-004, TM-023 (D-270 §4). A person in the CSV is the HMAC of their id with
 * the open evaluation's key: the same within the evaluation, so the analysis
 * can pair a practitioner's cases with and without the assistant (D-270 §3),
 * and unlinkable to the id without the key, which is erased on closing.
 *
 * Ten hexadecimal characters (40 bits): a collision among the people of an
 * evaluation is negligible, and a short key reads better in a spreadsheet.
 */
export class HmacPseudonymiser implements Pseudonymiser {
  newKey(): Buffer {
    return randomBytes(32);
  }

  pseudonym(userId: string, key: Buffer): string {
    const digest = createHmac('sha256', key).update(userId).digest('hex');
    return `P-${digest.slice(0, 10)}`;
  }
}
