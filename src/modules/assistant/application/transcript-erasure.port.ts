/**
 * AS-520 to AS-525 (D-294 §3). «Borrar ahora las transcripciones»: what is
 * kept of the conversation of a site, counted and erased at once.
 *
 * `siteId: null` is EVERY site (AS-521), never «no site»: it also takes the
 * exchanges of attempts without an attention.
 */

/** AS-524. What a site keeps, in numbers only. */
export interface StoredTranscripts {
  /** Attentions with phrases or exchanges. */
  encounters: number;
  /** Phrases of the consultation and of the preparation. */
  segments: number;
  /** `ai_exchange` rows: what the assistant sent and received. */
  exchanges: number;
  /** The last erasure of this site (or of every site), if any. */
  lastErasedAt: Date | null;
}

/** AS-523. One erasure, as the trail keeps it. */
export interface TranscriptErasure {
  id: string;
  erasedAt: Date;
  encounters: number;
  segments: number;
  exchanges: number;
}

/** AS-523. Who asks, for `transcript_erasure` and `access_audit`. */
export interface ErasureTrail {
  userId: string;
  ip?: string;
  userAgent?: string;
}

export interface TranscriptErasureStore {
  /** AS-524. */
  stored(siteId: string | null): Promise<StoredTranscripts>;
  /**
   * AS-520, AS-521, AS-523. In one transaction: deletes the phrases and the
   * exchanges, and writes the erasure, its attentions and the audit row.
   */
  erase(
    siteId: string | null,
    at: Date,
    trail: ErasureTrail,
  ): Promise<TranscriptErasure>;
  /** AS-525. The last erasure that touched the attention, or null. */
  erasedAt(encounterId: string): Promise<Date | null>;
}

export const TRANSCRIPT_ERASURE_STORE = Symbol('TRANSCRIPT_ERASURE_STORE');
