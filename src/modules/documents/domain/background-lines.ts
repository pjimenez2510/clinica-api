import { UNCONFIRMED_MARK } from '../../../shared/clinical/allergy-history';

/**
 * EN-206, EN-207. What the signature froze of the chart, in plain lines, for
 * the «antecedentes» of the attention's summary and of the record's copy
 * (DOC-111, DOC-118).
 *
 * Read defensively, as JSON: the snapshot's shape is `encounter`'s, and this
 * module does not import it.
 *
 * DOC-130 (D-399). What the snapshot froze UNCONFIRMED (EN-333) carries the
 * receta's mark (PR-133): whoever reads a summary reads the sentence the
 * pharmacist reads. A snapshot signed before EN-333 has no mark and prints
 * none: it is never rewritten.
 */
export function backgroundLines(content: Record<string, unknown>): string[] {
  const snapshot = content.backgroundSnapshot;
  if (!isRecord(snapshot)) return [];
  const listOf = (value: unknown) =>
    Array.isArray(value) ? value.filter(isRecord) : [];
  const marked = (entry: Record<string, unknown>) =>
    entry.unconfirmed === true ? UNCONFIRMED_MARK : '';

  const allergies = listOf(snapshot.allergies).map(
    (a) => String(a.substance) + marked(a),
  );
  const personal = listOf(snapshot.personalHistory).map((h) => String(h.description)); // prettier-ignore
  const family = listOf(snapshot.familyHistory).map((h) => {
    const relative = typeof h.relative === 'string' ? h.relative.trim() : '';
    return relative === ''
      ? String(h.description)
      : `${String(h.description)} (${relative})`;
  });
  const none = snapshot.noKnownAllergies;
  return [
    allergies.length > 0
      ? `Alergias: ${allergies.join(', ')}.`
      : isRecord(none)
        ? `Sin alergias conocidas${marked(none)}.`
        : '',
    personal.length > 0 ? `Personales: ${personal.join('; ')}.` : '',
    family.length > 0 ? `Familiares: ${family.join('; ')}.` : '',
    snapshot.historyDenied === true ? 'Niega antecedentes.' : '',
  ].filter(Boolean);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
