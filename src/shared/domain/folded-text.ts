/*
 * Moved from `modules/assistant/domain/problem-coding.ts` (audit A11, second
 * cut): the readings of the assistant and the patient's sheet compare words
 * in this one form. Its contract test is still `problem-coding.spec.ts`
 * (AS-028), through the re-export there.
 */

/**
 * The comparison form of a text: lowercase, without accents, every run of
 * spaces as one. A model that writes «Odinofagia de 3 días» for «odinofagia
 * de 3  dias» quoted the note; one that paraphrases it did not.
 */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[«»"“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
