/**
 * AS-409 (D-270 §6). How hard the patient's sheet is to read, measured as the
 * literature on Spanish discharge papers measures it, and without a model:
 *
 * - **Fernández-Huerta**, in the form tools apply today (textstat, legible.es):
 *   206.84 − 60 × syllables per word − 1.02 × words per sentence. 70 or more
 *   reads at 6th grade or below.
 * - **SOL** (Contreras et al., J Health Commun 1999;4:21-29), the SMOG of
 *   Spanish: −2.51 + 0.74 × (3.1291 + 1.0430 × √(polysyllables × 30 ÷
 *   sentences)), a polysyllable being a word of three syllables or more. The
 *   result is a school grade.
 *
 * The sheet is above 6th grade when EITHER says so: Spanish discharge papers
 * pass Fernández-Huerta and fail SMOG (PMC11216721), so one alone hides it.
 *
 * Only words made of letters count: «8» in «cada 8 horas» is read by the eye,
 * not sounded out, and counting it as a word of some syllables would invent a
 * figure the formulas never had.
 */
export interface Readability {
  fernandezHuerta: number;
  sol: number;
  words: number;
  sentences: number;
  aboveSixthGrade: boolean;
}

/** Fernández-Huerta's «algo fácil», the band of 6th grade. */
const SIXTH_GRADE_EASE = 70;
const SIXTH_GRADE = 6;

const STRONG = new Set(['a', 'e', 'o', 'á', 'é', 'ó']);
const ACCENTED_WEAK = new Set(['í', 'ú']);
const VOWELS = new Set([...STRONG, 'i', 'u', 'ü', ...ACCENTED_WEAK]);

const WORD = /[a-záéíóúüñ]+/giu;

/**
 * The syllables of one Spanish word: one per vowel nucleus, where two vowels
 * side by side split only when both are strong (a, e, o) or one is an
 * accented weak vowel (í, ú). The u of «que», «qui», «gue», «gui» is not
 * sounded; a final y after a vowel closes the syllable (hoy, muy), and «y»
 * alone is one.
 */
export function syllablesOf(word: string): number {
  const lower = word.toLowerCase();
  if (lower === 'y') return 1;

  let syllables = 0;
  let previous: string | null = null;

  for (let at = 0; at < lower.length; at += 1) {
    const letter = lower[at]!;
    const silentU =
      letter === 'u' &&
      (lower[at - 1] === 'q' || lower[at - 1] === 'g') &&
      (lower[at + 1] === 'e' ||
        lower[at + 1] === 'i' ||
        lower[at + 1] === 'é' ||
        lower[at + 1] === 'í');

    if (!VOWELS.has(letter) || silentU) {
      previous = null;
      continue;
    }

    if (previous === null || splits(previous, letter)) syllables += 1;
    previous = letter;
  }

  return Math.max(syllables, 1);
}

function splits(first: string, second: string): boolean {
  if (STRONG.has(first) && STRONG.has(second)) return true;
  return ACCENTED_WEAK.has(first) || ACCENTED_WEAK.has(second);
}

/**
 * The readability of the sheet's sections taken together. A sentence ends at
 * «.», «!», «?», «;», «:» or a line break: each line of a section is said
 * apart. `null` when there is not a single word to measure.
 */
export function readabilityOf(sections: readonly string[]): Readability | null {
  let words = 0;
  let syllables = 0;
  let polysyllables = 0;
  let sentences = 0;

  for (const sentence of sections.join('\n').split(/[.!?;:\n]+/u)) {
    const found = sentence.match(WORD) ?? [];
    if (found.length === 0) continue;

    sentences += 1;
    for (const word of found) {
      const count = syllablesOf(word);
      words += 1;
      syllables += count;
      if (count >= 3) polysyllables += 1;
    }
  }

  if (words === 0) return null;

  const fernandezHuerta =
    206.84 - 60 * (syllables / words) - 1.02 * (words / sentences);
  const smog = 3.1291 + 1.043 * Math.sqrt((polysyllables * 30) / sentences);
  const sol = -2.51 + 0.74 * smog;

  return {
    fernandezHuerta: round(fernandezHuerta),
    sol: round(sol),
    words,
    sentences,
    aboveSixthGrade: fernandezHuerta < SIXTH_GRADE_EASE || sol > SIXTH_GRADE,
  };
}

const round = (value: number): number => Math.round(value * 100) / 100;
