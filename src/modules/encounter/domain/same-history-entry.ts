import type { PatientHistoryKind } from './patient-history.repository';

/** What makes two history entries the same one (EN-288). */
export interface HistoryIdentity {
  kind: PatientHistoryKind;
  description: string;
  relative?: string | null;
}

/** Lowercase, without accents, every run of spaces as one. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * EN-288. The same kind, description and relative, as a person reads them:
 * «hipertension  ARTERIAL» is «Hipertensión arterial». Other words are
 * another entry —«Ya consta como» (AS-292) is for those—.
 */
export function sameHistoryEntry(
  a: HistoryIdentity,
  b: HistoryIdentity,
): boolean {
  return (
    a.kind === b.kind &&
    fold(a.description) === fold(b.description) &&
    fold(a.relative ?? '') === fold(b.relative ?? '')
  );
}
