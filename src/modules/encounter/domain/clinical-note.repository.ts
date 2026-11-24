/**
 * What the clinical note needs from storage.
 *
 * A SECOND PORT AND NOT MORE METHODS ON THE FIRST, because the note chain is a
 * second AGGREGATE: it has its own lifecycle (draft, signature, amendment,
 * retraction), its own invariants — one current version per chain, versions
 * without repetition — and its own immutability, none of which the attention
 * has. ADR-008 §2 splits on «two groups of methods with no dependencies in
 * common», and these two share exactly one identifier.
 *
 * WHAT IS DELIBERATELY ABSENT: any method that UPDATES a signed note's
 * content. `trg_clinical_note_immutable` would refuse it, and a port that
 * offered it would be advertising an operation the database exists to prevent.
 * The only mutations of a signed row this port can express are the two the
 * trigger admits: `SIGNED → SUPERSEDED` and `SIGNED → ENTERED_IN_ERROR`, both
 * with the content, the hash, the signer and the instant untouched.
 */

import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import type { TransactionScope } from '../../../shared/clinical/note-draft-writer.port';
import type { NoteContent, SignatureMethod } from './clinical-note';
import type {
  CareModality,
  EncounterStatus,
  NoteStatus,
  VisitSequence,
} from './encounter';
import type { SiteScopeFilter } from './encounter.repository';
import type { AnthropometryField } from './vital-signs';

/**
 * One version of a note, as this module serves it.
 *
 * ⚠️ `content` IS HERE AND IT IS THE ONE CLINICAL PAYLOAD THIS MODULE SERVES.
 * It is the reason `GET` of a note is audited (EN-122) while a listing of
 * attentions is not (EN-123): what travels here is the motive for the visit,
 * the present illness and the plan of treatment.
 */
export interface ClinicalNoteView {
  id: string;
  encounterId: string;
  /** EN-024. Constant across every version; version 1 sets it to its own id. */
  chainId: string;
  version: number;
  /**
   * EN-281, EN-283. Raised by the database on every write of the draft; the
   * writer's `If-Match` is compared with it. Not `version`, which is the
   * amendment's number.
   */
  revision: number;
  /** EN-021. The MSP form number, as DATA. */
  formCode: string;
  formVersion: string;
  /** EN-204. The template version it was opened with; `null` = built-in. */
  templateId: string | null;
  status: NoteStatus;
  content: NoteContent;
  /** The practitioner who wrote it. Never the account. */
  authorId: string;
  /** EN-027. The three that `clinical_note_signature_coherence` ties together. */
  signedById: string | null;
  /** EN-216. The signer by name, for the screen: «Enmendada: … · quién». */
  signedByName: string | null;
  signedAt: Date | null;
  contentHash: string | null;
  /**
   * EN-156. How it was signed, written by the database at the signature.
   * `null` on a draft and on notes signed before the column, which were all
   * the credential (D-177.1).
   */
  signatureMethod: SignatureMethod | null;
  /** EN-025. The version this one replaced, and why. */
  supersedesId: string | null;
  amendmentReason: string | null;
  createdAt: Date;
}

/** EN-121. One note of one attention, within the caller's scope. */
export interface NoteQuery {
  encounterId: string;
  noteId: string;
  sites: SiteScopeFilter;
}

/**
 * EN-319. A write of one note: the note, and the trail row of the write,
 * inserted in the write's own transaction with the note's id.
 */
export interface NoteWrite extends NoteQuery {
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/** EN-022. Every version of every chain of one attention. */
export interface NotesOfEncounterQuery {
  encounterId: string;
  sites: SiteScopeFilter;
}

/** EN-020, EN-021, EN-137. A first version, born as a draft. */
export interface NewClinicalNote {
  encounterId: string;
  formCode: string;
  formVersion: string;
  /** EN-203. Chosen by the service, never sent by the screen. */
  templateId: string | null;
  content: NoteContent;
  authorId: string;
  /**
   * AG-146. The USER behind the author: opening the note moves the
   * appointment, and `agenda_status_history.changed_by_id` is a user.
   */
  authorUserId: string;
  sites: SiteScopeFilter;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/** EN-027. What the signature stamps, all of it computed by the domain. */
export interface SignaturePlan {
  signedById: string;
  signedAt: Date;
  /** EN-206. What is signed: the draft plus the background snapshot. */
  content: NoteContent;
  contentHash: string;
  /**
   * EN-130, EN-138. Whether signing THIS form is the clinical discharge.
   *
   * ⚠️ THE DISCHARGE RIDES IN THE SIGNATURE'S OWN TRANSACTION, and that is the
   * whole reason it is a field of this plan rather than a second call. A
   * discharge that could commit without its signature would declare the act
   * clinically finished with nothing signed; a signature that could commit
   * without its discharge would leave the board showing a patient nobody has
   * finished with. Neither half is worth having on its own.
   */
  dischargesTheEncounter: boolean;
  /** EN-009. Demanded by `encounter_discharge_states_a_condition` on discharge. */
  dischargeCondition: string | null;
  /**
   * EN-313. What the signer confirmed in the body of the signature that
   * discharges, written on the attention in this same transaction and BEFORE
   * its discharge, so `encounter_discharge_is_classified` sees it. Absent on
   * a note that does not discharge: it classifies nothing.
   */
  classification?: ClassificationAtSigning;
  /**
   * EN-319, EN-313, EN-215. The attention's `UPDATE` row when this signature
   * CORRECTED a classification the attention had already stated — the row
   * `PATCH /encounters/:id` leaves — written in the signature's transaction
   * beside the note's own. Absent when the signature only confirmed or
   * filled.
   */
  correctionAudit?: WriteAudit;
}

/**
 * EN-313 (D-306 §3, D-307 §10). «Primera vez o subsecuente» and «prevención o
 * morbilidad» as the signature that discharges states them: both, always.
 *
 * Filling an empty one on the open attention is not a correction; changing
 * one the attention already said is (EN-215), and then the adapter stamps it
 * with `byUserId` — `trg_encounter_record_version` refuses it otherwise.
 */
export interface ClassificationAtSigning {
  visitSequence: VisitSequence;
  careModality: CareModality;
  /** The signer's account: the correction stamp is a user, not a practitioner. */
  byUserId: string;
}

/** EN-025. A new version of an existing chain, written in one transaction. */
export interface AmendmentDraft {
  chainId: string;
  version: number;
  supersedesId: string;
  amendmentReason: string;
  formCode: string;
  formVersion: string;
  templateId: string | null;
  content: NoteContent;
  authorId: string;
  /** EN-025, EN-027. An amendment is BORN SIGNED: it corrects a signed note. */
  signature: SignaturePlan;
}

/**
 * What the note's rules need to know about the attention it hangs off, read
 * INSIDE the adapter's transaction.
 *
 * No patient, no diagnosis: the policy judges states, never people.
 */
export interface NoteEncounterRead {
  id: string;
  status: EncounterStatus;
  practitionerId: string;
  endedAt: Date | null;
  dischargeCondition: string | null;
  /**
   * EN-313. What the attention already says — `null` until somebody confirmed
   * it. The discharge needs both, from here or from the signature's body.
   */
  visitSequence: VisitSequence | null;
  careModality: CareModality | null;
  /** EN-020. Diagnoses on the attention, read inside the signing transaction. */
  diagnosisCount: number;
  /** EN-236. Whether one of them is the principal (rank 1). */
  hasPrincipalDiagnosis: boolean;
}

/**
 * EN-217. The attention as the SIGNATURE judges it: also the mandatory
 * anthropometry still missing, from `encounter_anthropometry_pending` under
 * the attention's lock — the function the deferred trigger asks at commit.
 */
export interface SigningEncounterRead extends NoteEncounterRead {
  anthropometryPending: AnthropometryField[];
  /**
   * EN-240. Whether block F has an answer — any of the four, «no se aplicó»
   * included. A boolean and never the answer: the signature needs to know
   * THAT it was answered, not what (EN-073).
   */
  screeningAnswered: boolean;
  /**
   * EN-105. Referrals, derivations and reverse referrals of the attention
   * that stand (not annulled): a «referred» discharge needs one.
   */
  outgoingReferrals: number;
}

/**
 * The note chain's port, described at the top of this file. It writes drafts
 * and can move a signed version only to `SUPERSEDED` or `ENTERED_IN_ERROR`;
 * rewriting one is not expressible.
 */
export interface ClinicalNoteRepository {
  /**
   * EN-020, EN-021, EN-137. Writes a draft and moves the board in the same
   * transaction.
   *
   * ⚠️ THE `chain_id` OF A FIRST VERSION IS ITS OWN ID, which no `INSERT` can
   * state about a row the database is generating. The adapter asks PostgreSQL
   * for the `uuidv7()` first and writes both columns with it, so identifiers
   * still come from the database (CLAUDE.md §5) and the chain is coherent from
   * the first statement — rather than inserted with a placeholder and patched,
   * which would leave a window in which `clinical_note_one_current_per_chain`
   * is guarding the wrong chain.
   */
  createDraft(draft: NewClinicalNote): Promise<ClinicalNoteView>;

  /** EN-122. One version, within the caller's scope, or `null`. */
  findById(query: NoteQuery): Promise<ClinicalNoteView | null>;

  /**
   * EN-022. Every version of the attention, in CHRONOLOGICAL order.
   *
   * ORDERED BY THE CHAIN AND THEN BY THE VERSION, never by each row's own
   * instant: an amendment written today over a March consultation must appear
   * WHERE THE ORIGINAL IS. Sorted by its own date it would surface at the end
   * of the history and a reader would believe there was a consultation today —
   * which is the second half of EN-022 and the half that gets forgotten.
   */
  listOfEncounter(
    query: NotesOfEncounterQuery,
  ): Promise<readonly ClinicalNoteView[]>;

  /**
   * EN-023. Replaces the content of a DRAFT.
   *
   * `decide` sees the stored row inside the transaction and throws to refuse,
   * so a note signed by a colleague between the read and the write is refused
   * with `NOTE_ALREADY_SIGNED` rather than reaching
   * `trg_clinical_note_immutable`, whose `insufficient_privilege` would come
   * out as «no tiene permisos».
   */
  updateDraft(
    query: NoteWrite,
    content: NoteContent,
    decide: (note: ClinicalNoteView) => void,
    /** AS-549. Runs in the same transaction, after the write; a throw undoes both. */
    within?: (scope: TransactionScope) => Promise<void>,
  ): Promise<ClinicalNoteView>;

  /**
   * EN-027 to EN-030, EN-130, EN-138. Signs one version, and — when the form
   * is the consultation note — discharges the attention with it.
   *
   * `decide` is handed the note AND the attention as they are inside the
   * transaction, and returns what the signature stamps. It throws to refuse;
   * the transaction aborts and the note is still a draft.
   */
  sign(
    query: NoteWrite,
    decide: (
      note: ClinicalNoteView,
      encounter: SigningEncounterRead,
    ) => SignaturePlan,
  ): Promise<ClinicalNoteView>;

  /**
   * EN-025. Supersedes one version and writes its replacement, atomically.
   *
   * ⚠️ THE ORDER INSIDE THE TRANSACTION IS NOT FREE: the previous version is
   * marked `SUPERSEDED` FIRST and the new one inserted afterwards.
   * `clinical_note_one_current_per_chain` is a partial unique index over
   * `chain_id WHERE status IN ('DRAFT','SIGNED')`, so inserting first would
   * put two current versions in the chain for the length of one statement and
   * be refused by the index — with a constraint name instead of a sentence.
   *
   * `decide` reads the previous version inside the transaction and returns the
   * whole replacement, so a version somebody amended a moment earlier is
   * refused rather than amended twice.
   */
  amend(
    query: NoteWrite,
    decide: (
      previous: ClinicalNoteView,
      encounter: NoteEncounterRead,
    ) => AmendmentDraft,
  ): Promise<ClinicalNoteView>;

  /**
   * EN-026. Retracts one signed version WITHOUT a replacement.
   *
   * `ENTERED_IN_ERROR`, and it is not `SUPERSEDED` with an empty amendment:
   * «esto lo escribí mal y aquí está lo correcto» and «esto no debió
   * escribirse nunca» are two different statements, and collapsing them would
   * force inventing an empty amendment to retract — which tells the reader the
   * act happened.
   *
   * THE ROW SURVIVES. `trg_clinical_note_immutable` refuses every DELETE, and
   * the retracted version keeps its content, its signer and its instant.
   */
  retract(
    query: NoteWrite,
    decide: (note: ClinicalNoteView) => void,
  ): Promise<ClinicalNoteView>;
}

/** Injection token. The application never names the adapter. */
export const CLINICAL_NOTE_REPOSITORY = Symbol('ClinicalNoteRepository');
