import type { TransactionScope } from './transaction-scope';

/**
 * Audit A1 (ADR-011), EN-218 (AT-22). How `encounter` discards the drafts
 * its annuller left —a prescription, an order— when the attention is
 * annulled, without writing `prescription` or `service_order`: each is its
 * module's, and each module answers on its own token.
 *
 * The drafts never left the consultation (D-126.1), so they go WITH the
 * annulment: this RUNS INSIDE THE CALLER'S TRANSACTION (`scope`), and if
 * anything after it refuses, they are drafts again. Only the annuller's own:
 * `encounter` has already refused when anybody else's is there (D-085 §2).
 * Who and when go in the same columns as the draft's own «Descartar»
 * (PR-107, ORD-099).
 */
export interface AnnulmentDraftsDiscard {
  encounterId: string;
  /** The practitioner who annuls: only drafts they author go. */
  authorId: string;
  /** Their account, recorded as who discarded. */
  userId: string;
  /** The annulment's instant, from the application's clock. */
  at: Date;
}

export interface AnnulmentDrafts {
  discardOwnDrafts(
    scope: TransactionScope,
    discard: AnnulmentDraftsDiscard,
  ): Promise<void>;
}

/** `prescription`'s drafts. */
export const PRESCRIPTION_ANNULMENT_DRAFTS = Symbol(
  'PrescriptionAnnulmentDrafts',
);
/** `orders`' drafts. */
export const ORDER_ANNULMENT_DRAFTS = Symbol('OrderAnnulmentDrafts');
