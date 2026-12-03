import type {
  AllergyAuthor,
  AllergyInformant,
  AllergyVerification,
  AllergyVerificationStatus,
} from './patient-allergy.port';

/** A person as Prisma selects them for a name on the screen. */
export interface AuthorRow {
  id: string;
  firstName: string;
  lastName: string;
}

/** The columns of EN-323 as both allergy tables store them. */
export interface VerificationRow {
  verificationStatus: AllergyVerificationStatus;
  informant: AllergyInformant | null;
  confirmedBy: AuthorRow | null;
  confirmedAt: Date | null;
}

export function authorOf(user: AuthorRow | null): AllergyAuthor | null {
  return user === null
    ? null
    : { id: user.id, name: `${user.firstName} ${user.lastName}`.trim() };
}

/**
 * EN-323, EN-324. A row confirmed with no confirmer was confirmed by whoever
 * recorded it, when they recorded it: only a later confirmation names another
 * person (`patient_allergy_verification_is_whole`).
 */
export function verificationOf(
  row: VerificationRow,
  recorded: { by: AuthorRow | null; at: Date },
): AllergyVerification {
  if (row.verificationStatus === 'UNCONFIRMED') {
    return {
      status: 'UNCONFIRMED',
      informant: row.informant,
      confirmedBy: null,
      confirmedAt: null,
    };
  }
  const later = row.confirmedBy !== null && row.confirmedAt !== null;
  return {
    status: 'CONFIRMED',
    informant: row.informant,
    confirmedBy: authorOf(later ? row.confirmedBy : recorded.by),
    confirmedAt: later ? row.confirmedAt : recorded.by ? recorded.at : null,
  };
}

/** The selection both readers add for EN-323. */
export const VERIFICATION_SELECT = {
  verificationStatus: true,
  informant: true,
  confirmedAt: true,
  confirmedBy: { select: { id: true, firstName: true, lastName: true } },
} as const;
