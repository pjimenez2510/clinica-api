import { CLINIC_TIME_ZONE, clinicalDateOf } from '../domain/clinic-time';

/**
 * PR-117, DOC-116 (D-157). What the receta says about allergies, in ONE
 * sentence, on the screen and on the paper.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY ONE FUNCTION FOR TWO MODULES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * `prescription` serves the receta the doctor reads and `documents` prints the
 * one the pharmacy reads. They are composed by different modules, and the
 * pharmacist and the doctor must read the same words: two copies of this
 * sentence would drift, and the way they drift is already known — the paper
 * said «Ninguna conocida» while the screen said «no consta» (DOC-072).
 *
 * THREE ANSWERS, AND ONLY ONE OF THEM SAYS «NONE»:
 *  - the active allergies, when there are any;
 *  - «Sin alergias conocidas (<who>, <when>)» when a clinician asserted it and
 *    the assertion still stands (EN-087, `standingAbsenceFor`, D-A-018) — with
 *    the name and the date, because it is an act of a person, never a default;
 *  - otherwise «No registradas: pregunte al paciente»: what whoever dispenses
 *    has to do when nobody asked.
 */

/** D-157.1. The words for a chart nobody has asked about. */
export const ALLERGIES_NOT_RECORDED = 'No registradas: pregunte al paciente';

/**
 * PR-133 (D-395). An active allergy as the receta names it: unconfirmed ones
 * carry «(sin confirmar)», like the unconfirmed «sin alergias conocidas».
 */
export interface AllergyOnReceta {
  substanceText: string;
  unconfirmed: boolean;
}

/** PR-133. The words after an allergy nobody who prescribes confirmed. */
export const UNCONFIRMED_MARK = ' (sin confirmar)';

/** EN-087. A standing «sin alergias conocidas»: who asserted it and when. */
export interface StandingAllergyAbsence {
  assertedByName: string;
  assertedAt: Date;
  /**
   * EN-323, EN-324. Asserted by someone who does not prescribe and not yet
   * confirmed: the receta says so, because «ninguna» is what the prescriber
   * reads and stops looking (NICE CG183 1.2.6).
   */
  unconfirmed?: boolean;
}

/**
 * PR-117, DOC-116. The sentence, with the assertion's date resolved in
 * Ecuador and printed `DD/MM/AAAA` like every other date on the receta.
 *
 * The assertion is ignored when there are allergies: the reader only serves a
 * standing one over an empty chart, and this keeps the sentence right even if
 * a caller ever passes both.
 */
export function allergyHistoryOf(
  allergies: readonly AllergyOnReceta[],
  absence: StandingAllergyAbsence | null,
  timeZone: string = CLINIC_TIME_ZONE,
): string {
  if (allergies.length > 0) {
    return allergies
      .map(
        (allergy) =>
          allergy.substanceText + (allergy.unconfirmed ? UNCONFIRMED_MARK : ''),
      ) // prettier-ignore
      .join(', ');
  }
  // PR-117: never «sin alergias» without WHO said it. A nameless account
  // falls to the safe sentence.
  if (absence === null || absence.assertedByName.trim() === '') {
    return ALLERGIES_NOT_RECORDED;
  }
  const [year, month, day] = clinicalDateOf(absence.assertedAt, timeZone).split(
    '-',
  );
  const said = absence.unconfirmed === true ? ', sin confirmar' : '';
  return `Sin alergias conocidas${said} (${absence.assertedByName}, ${day}/${month}/${year})`;
}

/**
 * PR-136, PR-137, DOC-131 (D-412 B). What an issued receta said of the
 * allergies, kept at the issue: the reprint is a faithful copy of what was
 * issued, so confirming, recording or ruling out an allergy afterwards does
 * not change it. Composed into the sentence by `allergyHistoryOf`, like the
 * live chart.
 */
export interface AllergyRecordAtIssue {
  allergies: readonly AllergyOnReceta[];
  noKnownAllergies: StandingAllergyAbsence | null;
}

/** PR-136. The record as `prescription.allergies_at_issue` stores it. */
export function allergyRecordToJson(record: AllergyRecordAtIssue): {
  allergies: { substanceText: string; unconfirmed: boolean }[];
  noKnownAllergies: {
    assertedByName: string;
    assertedAt: string;
    unconfirmed: boolean;
  } | null;
} {
  const absence = record.noKnownAllergies;
  return {
    allergies: record.allergies.map((allergy) => ({
      substanceText: allergy.substanceText,
      unconfirmed: allergy.unconfirmed,
    })),
    noKnownAllergies:
      absence === null
        ? null
        : {
            assertedByName: absence.assertedByName,
            assertedAt: absence.assertedAt.toISOString(),
            unconfirmed: absence.unconfirmed === true,
          },
  };
}

/**
 * PR-137. The stored record, or `null` when there is none: a draft, or a
 * receta issued before PR-136, which reads the chart of today.
 *
 * An entry that does not have the expected shape is dropped rather than
 * guessed; the database already refuses a record without its list
 * (`prescription_allergies_only_when_issued`).
 */
export function allergyRecordFromJson(
  value: unknown,
): AllergyRecordAtIssue | null {
  if (!isObject(value) || !Array.isArray(value.allergies)) return null;
  const allergies = value.allergies.flatMap((entry: unknown) =>
    isObject(entry) && typeof entry.substanceText === 'string'
      ? [
          {
            substanceText: entry.substanceText,
            unconfirmed: entry.unconfirmed === true,
          },
        ]
      : [],
  );
  const absence = value.noKnownAllergies;
  const noKnownAllergies =
    isObject(absence) &&
    typeof absence.assertedByName === 'string' &&
    typeof absence.assertedAt === 'string' &&
    !Number.isNaN(Date.parse(absence.assertedAt))
      ? {
          assertedByName: absence.assertedByName,
          assertedAt: new Date(absence.assertedAt),
          ...(absence.unconfirmed === true ? { unconfirmed: true } : {}),
        }
      : null;
  return { allergies, noKnownAllergies };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
