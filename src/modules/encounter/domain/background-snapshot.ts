/**
 * EN-206, EN-207. The patient's background as it stood when a note was signed.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY A COPY, AND WHY INSIDE THE HASHED CONTENT
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Allergies and history are the PATIENT's state (EN-080, EN-085): they change
 * after the visit — an allergy is ruled out, a family history is added. A
 * signed note is the record of one ACT, and what the doctor had in front of
 * them at that act is part of what they signed. So the signature copies the
 * background into `content`, BEFORE the digest is computed (EN-027): if the
 * chart changes, the note does not; and if somebody edits the copy in the
 * database, the hash says so.
 *
 * THE SERVER WRITES IT, NEVER THE SCREEN. Whatever a caller sends under the
 * reserved key is replaced — a snapshot a client could compose would be a
 * statement about the chart nobody checked.
 *
 * PURE: plain JSON with ISO instants, so it round-trips through `jsonb` and
 * hashes the same before and after.
 */

import type {
  ActiveAllergy,
  AllergyVerification,
} from '../../../shared/clinical/patient-allergy.port';
import type { AllergyAbsenceAssertion } from './patient-allergy.repository';
import type { HistoryView } from './patient-history.repository';

/** A note's `content`; declared here so this file does not import the note. */
type NoteContent = Readonly<Record<string, unknown>>;

/** The reserved key in `content`. No template section may use it. */
export const BACKGROUND_SNAPSHOT_KEY = 'backgroundSnapshot';

/** EN-207. The section the snapshot can stand in for. */
export const BACKGROUND_SECTION = 'antecedentes';

/**
 * EN-207, D-125. The draft's «niega antecedentes»: `true` or absent. What the
 * patient said at THIS visit, so it is the note's and not the chart's; at the
 * signature it moves into the snapshot as `historyDenied`.
 */
export const BACKGROUND_DENIED_KEY = 'backgroundDenied';

export interface BackgroundSnapshot {
  takenAt: string;
  allergies: {
    substance: string;
    reaction: string | null;
    criticality: string;
    recordedAt: string;
    /**
     * EN-333 (D-399). Nobody who prescribes stood behind it at the signature.
     * Only present when true: a snapshot signed before it reads confirmed,
     * as D-395 left what came before.
     */
    unconfirmed?: true;
  }[];
  noKnownAllergies: {
    assertedByName: string;
    assertedAt: string;
    /** EN-333. As on an allergy. */
    unconfirmed?: true;
  } | null;
  personalHistory: { description: string; recordedAt: string }[];
  familyHistory: {
    description: string;
    relative: string;
    recordedAt: string;
  }[];
  /**
   * EN-207. «Niega antecedentes» at the signature, only when nothing was
   * recorded. Absent on notes signed before it, which reads as `false`.
   */
  historyDenied?: boolean;
}

/**
 * EN-206. The snapshot of what is active now. The readers already filter out
 * what was ruled out (EN-082) and read the whole chart scope (EN-084).
 */
export function backgroundSnapshotOf(input: {
  takenAt: Date;
  allergies: readonly ActiveAllergy[];
  noKnownAllergies: AllergyAbsenceAssertion | null;
  history: readonly HistoryView[];
}): BackgroundSnapshot {
  return {
    takenAt: input.takenAt.toISOString(),
    allergies: input.allergies.map((allergy) => ({
      substance: allergy.substanceText,
      reaction: allergy.reaction,
      criticality: allergy.criticality,
      recordedAt: allergy.recordedAt.toISOString(),
      ...unconfirmedMark(allergy.verification),
    })),
    noKnownAllergies: input.noKnownAllergies
      ? {
          assertedByName: input.noKnownAllergies.assertedByName,
          assertedAt: input.noKnownAllergies.assertedAt.toISOString(),
          ...unconfirmedMark(input.noKnownAllergies.verification),
        }
      : null,
    personalHistory: input.history
      .filter((entry) => entry.kind === 'PERSONAL')
      .map((entry) => ({
        description: entry.description,
        recordedAt: entry.recordedAt.toISOString(),
      })),
    familyHistory: input.history
      .filter((entry) => entry.kind === 'FAMILY')
      .map((entry) => ({
        description: entry.description,
        relative: entry.relative ?? '',
        recordedAt: entry.recordedAt.toISOString(),
      })),
    historyDenied: false,
  };
}

/** EN-333. The key only when unconfirmed, so a confirmed one hashes as before. */
function unconfirmedMark(verification: AllergyVerification): {
  unconfirmed?: true;
} {
  return verification.status === 'UNCONFIRMED' ? { unconfirmed: true } : {};
}

/**
 * EN-206, EN-207. A draft's content as the server stores it: never with a
 * snapshot the caller sent, and with its «niega antecedentes» kept until the
 * signature.
 */
export function draftContent(content: NoteContent): NoteContent {
  return Object.fromEntries(
    Object.entries(content).filter(([key]) => key !== BACKGROUND_SNAPSHOT_KEY),
  );
}

/**
 * EN-206, EN-207. The content a SIGNATURE seals: with THIS snapshot under the
 * reserved key, or with none when `snapshot` is null — never with the one the
 * caller sent — and never with the draft's «niega antecedentes» loose in it.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * «NIEGA ANTECEDENTES» MOVES INTO THE SNAPSHOT, AND ONLY WHEN IT IS TRUE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * It is frozen as `historyDenied` only when nothing contradicts it: no
 * personal or family history recorded, and no text written in
 * «antecedentes». A note saying both would contradict itself, and it is what
 * a court would be shown.
 *
 * EACH SIGNATURE DECIDES ITS OWN, the amendment included: the statement comes
 * from the content being signed, never from the snapshot inherited, so an
 * amendment can take back a «niega» marked by mistake (EN-025). A snapshot
 * signed before the statement existed has no `historyDenied` key, and it is
 * left without one unless this signature states it: that is what keeps such
 * a note judged by the rule it was signed under (`coversBackgroundSection`).
 */
export function withBackgroundSnapshot(
  content: NoteContent,
  snapshot: BackgroundSnapshot | null,
): NoteContent {
  const denied = content[BACKGROUND_DENIED_KEY];
  const prose = Object.fromEntries(
    Object.entries(content).filter(
      ([key]) =>
        key !== BACKGROUND_SNAPSHOT_KEY && key !== BACKGROUND_DENIED_KEY,
    ),
  );
  if (!snapshot) return prose;

  const text = prose[BACKGROUND_SECTION];
  const historyDenied =
    denied === true &&
    snapshot.personalHistory.length === 0 &&
    snapshot.familyHistory.length === 0 &&
    (typeof text !== 'string' || text.trim() === '');
  const { historyDenied: inherited, ...facts } = snapshot;
  const sealed: BackgroundSnapshot =
    historyDenied || inherited !== undefined
      ? { ...facts, historyDenied }
      : facts;
  return { ...prose, [BACKGROUND_SNAPSHOT_KEY]: sealed };
}

/** The snapshot a signed note carries, or `null` (notes signed before it). */
export function backgroundSnapshotIn(
  content: NoteContent,
): BackgroundSnapshot | null {
  const value = content[BACKGROUND_SNAPSHOT_KEY];
  return value && typeof value === 'object'
    ? (value as BackgroundSnapshot)
    : null;
}

/**
 * EN-207, D-125 (adjusted 05-10-2026). A personal or family history entry, or
 * «niega antecedentes», makes the «antecedentes» section written. An allergy
 * alone does NOT, nor does «sin alergias conocidas»: neither says anything of
 * the personal and family history art. 6 asks for.
 */
export function coversBackgroundSection(
  snapshot: BackgroundSnapshot | null,
): boolean {
  if (!snapshot) return false;
  const historyRecorded =
    snapshot.personalHistory.length > 0 || snapshot.familyHistory.length > 0;
  // A snapshot signed before D-125 was adjusted (no `historyDenied` key) is
  // judged by the rule it was signed under, where an allergy covered the
  // section: amending it must not demand what its signature did not.
  if (snapshot.historyDenied === undefined) {
    return historyRecorded || snapshot.allergies.length > 0;
  }
  return historyRecorded || snapshot.historyDenied;
}
