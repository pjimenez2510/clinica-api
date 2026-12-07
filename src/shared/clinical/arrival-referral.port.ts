/**
 * AS-536 (D-306 §4, D-307 §8). What the assistant reads of the referral an
 * attention was born from (AG-201): the establishment of origin and the
 * reason written at the counter.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY A SHARED PORT
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The referral is `agenda`'s and the attention `encounter`'s, and no module
 * imports another: `assistant` reads it through here, like the coding
 * context (`coding-context.port.ts`). The reader lives in `encounter`
 * (`EncounterContextModule`, audit A2).
 *
 * ⚠️ NOTHING OF THE SHEET, BY TYPE. There is no reader of documents (D-307
 * §8): the sheet never travels to a provider, nor its name, nor its type. It
 * is not a field here, so no caller can pass it on.
 *
 * ⚠️ IT READS AND IT NEVER WRITES. The referral is recorded with the arrival.
 */

/** AS-536. The referral of the arrival, as the assistant may read it. */
export interface EncounterArrivalReferral {
  origin: string;
  /** What the counter wrote; `null` when nothing. Health data: never logged. */
  reason: string | null;
}

export interface ArrivalReferralReader {
  /**
   * AS-536. The referral of the arrival the attention was born from, or
   * `null` when the attention has no appointment or it came unreferred.
   */
  referralOfEncounter(
    encounterId: string,
  ): Promise<EncounterArrivalReferral | null>;
}

export const ARRIVAL_REFERRAL_READER = Symbol('ARRIVAL_REFERRAL_READER');
