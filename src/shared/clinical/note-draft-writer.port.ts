/**
 * AS-549 (D-320). «Aceptar las N» of the note's draft in ONE request: the
 * note's content and every section's acceptance commit together or not at
 * all.
 *
 * A SHARED PORT because no module imports another (ADR-011): `encounter`
 * writes the note, with its rules (EN-023, EN-281, EN-169), and `assistant`
 * decides its proposals. `within` runs inside the transaction that wrote the
 * note, after the write, so each acceptance reads the saved section (AS-022);
 * whatever it throws undoes the note too. `encounter` provides it, `@Global`
 * for this one token, the shape `ASSISTANT_AT_SIGNING` has the other way.
 */

/** An open transaction, opaque outside the adapters that share it. */
export interface TransactionScope {
  readonly __transactionScope: unique symbol;
}

export interface NoteDraftWrite {
  encounterId: string;
  noteId: string;
  content: Readonly<Record<string, unknown>>;
  /** EN-281. The revision the writer read (`If-Match`). */
  revision: number;
  userId: string;
  /** EN-121. The caller's own resolved scope, never a site they named. */
  sites: 'all' | readonly string[];
  ip?: string;
  userAgent?: string;
}

export interface NoteDraftWriter {
  /** The draft's new revision, once the note and `within` committed. */
  writeDraft(
    write: NoteDraftWrite,
    within: (scope: TransactionScope) => Promise<void>,
  ): Promise<{ revision: number }>;
}

export const NOTE_DRAFT_WRITER = Symbol('NoteDraftWriter');
