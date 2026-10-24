/**
 * AS-486 (D-293 §1). Whether a word heard is one letter from a name: what a
 * medicine heard wrong («legotiroxina») may have been. Pure, shared by the
 * assistant's rule and the cuadro's reader.
 */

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
 * AS-486. Levenshtein distance of two words, or `limit + 1` once it is
 * surely over the limit (the words of a note are short).
 */
export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)); // prettier-ignore
    }
    if (Math.min(...current) > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length]!;
}

/**
 * AS-486 (D-293 §1). Whether two words differ by exactly one letter —one
 * substitution, insertion or deletion—, without case or accents. The same
 * word is not «one letter apart»: it is found by the plain search.
 */
export function oneLetterApart(a: string, b: string): boolean {
  const [x, y] = [fold(a), fold(b)];
  return x !== y && editDistance(x, y, 1) === 1;
}

/**
 * AS-486. The medicines of the cuadro a word of whose name is one letter
 * from the word heard; words shorter than five letters never count.
 */
export function nearNames<T extends { display: string }>(
  heard: string,
  medicines: readonly T[],
): T[] {
  const word = fold(heard);
  if (word.length < 5 || LOOK_ALIKE.has(word)) return [];
  return medicines.filter(
    (medicine) =>
    fold(medicine.display)
      .split(/[^\p{L}]+/u)
      .some((each) => each.length >= 5 && !LOOK_ALIKE.has(each) && oneLetterApart(each, word)), // prettier-ignore
  );
}

/**
 * AS-486 (revisión clínica del 24-10-2026, C4). Names that look or sound
 * like another medicine of a very different use: never offered —nor heard—
 * by nearness, whatever letter is wrong. «metamazol» heard for the
 * analgesic metamizol would offer the antithyroid tiamazol (metimazol), the
 * confusion of the clinical review of 12-10-2026. A starting list from the
 * well-known look-alike pairs; a químico farmacéutico reviews it (D-295).
 * Folded.
 */
export const LOOK_ALIKE: ReadonlySet<string> = new Set([
  'metamizol',
  'metimazol',
  'tiamazol',
  'tramadol',
  'clonazepam',
  'lorazepam',
  'alprazolam',
  'prednisona',
  'prednisolona',
  'codeina',
  'cafeina',
  'nifedipino',
  'nifedipina',
  'nimodipino',
  'nimodipina',
  'ciclosporina',
  'cicloserina',
  'hidralazina',
  'hidroxicina',
  'carbamazepina',
  'oxcarbazepina',
  'risperidona',
  'ropinirol',
  'clorpromazina',
  'clorpropamida',
  'glibenclamida',
  'glipizida',
  'metformina',
  'metronidazol',
  'insulina',
  'rifamicina',
  'rifampicina',
]);
