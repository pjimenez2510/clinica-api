import { createHmac, randomBytes } from 'node:crypto';

import type { Pseudonymiser } from '../application/telemetry.store';

/**
 * TM-004, TM-023 (D-270 §4). A person or an encounter in the CSV is the HMAC
 * of its id with the open evaluation's key: the same within the evaluation,
 * so the analysis can pair an encounter's tasks and a practitioner's cases,
 * and unlinkable to the id without the key, which is erased on closing.
 *
 * Ten hexadecimal characters (40 bits): a collision among the few hundred
 * people and encounters of an evaluation is negligible, and a short key reads
 * better in a spreadsheet.
 */
export class HmacPseudonymiser implements Pseudonymiser {
  newKey(): Buffer {
    return randomBytes(32);
  }

  pseudonym(prefix: 'P' | 'C', id: string, key: Buffer): string {
    const digest = createHmac('sha256', key)
      .update(`${prefix}:${id}`)
      .digest('hex');
    return `${prefix}-${digest.slice(0, 10)}`;
  }
}
