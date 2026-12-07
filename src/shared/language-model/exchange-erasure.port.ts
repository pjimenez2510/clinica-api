import type { TransactionScope } from '../contracts/transaction-scope';

/**
 * AS-520, AS-521 (audit A11, third cut). How the erasure of the transcripts
 * deletes the exchanges of a site without writing `ai_exchange`, which is
 * `ai-gateway`'s: it RUNS INSIDE THE CALLER'S TRANSACTION (`scope`), so a
 * deletion whose trail cannot be written does not happen, as before.
 *
 * `siteId: null` is every site, and takes the attempts with no attention
 * too; an attention still in progress keeps its exchanges (AS-530).
 * Answers the attention of each exchange deleted (null without one).
 */
export interface TranscriptExchangeErasure {
  eraseExchanges(
    scope: TransactionScope,
    siteId: string | null,
  ): Promise<{ encounterId: string | null }[]>;
}

export const TRANSCRIPT_EXCHANGE_ERASURE = Symbol(
  'TRANSCRIPT_EXCHANGE_ERASURE',
);
