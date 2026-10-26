import { foldText } from './problem-coding';
import { spokenNumberRuns } from './vitals-dictation';

/**
 * AS-514 (D-298 §1). What places a reading at another moment or another
 * place, or in someone else's mouth, matched as whole words on the folded
 * sentence. A closed list: a reading lost to it is typed by hand, a value of
 * before proposed is a value mixed (D-286 §5).
 */
const REFERRED: readonly RegExp[] = [
  /\b(?:casa|domicilio|farmacia|centro de salud|subcentro|dispensario|hospital)\b/,
  // «Desde ayer», like «desde hace 3 días», is how long a complaint lasts.
  /\b(?<!desde )(?:anoche|ayer|antier|anteayer|madrugada)\b/,
  /\b(?:la|el|su|mi) ultim[oa] (?:vez|control|consulta|cita|toma)\b/,
  /\b(?:vez|consulta|cita|control|semana|mes|ano) (?:pasad[oa]|anterior)\b/,
  /\b(?:la otra vez|el otro dia)\b/,
  /\b(?<!desde )hace (?:un rato|un ratito|poco|(?:un|una|unos|unas|\d+|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta) (?:minutos?|horas?|dias?|semanas?|meses|mes|anos?))\b/,
  /\b(?:refiere|refirio|reporta|reporto|segun)\b/,
  /\b(?:dice|dijo|cuenta) que\b/,
];

/** Folded, without punctuation, single-spaced, with a space at each end. */
function bare(text: string): string {
  return ` ${foldText(text.toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `; // prettier-ignore
}

/** AS-514. The sentence says a mark of another moment, another place or another mouth. */
export function saysReferred(sentence: string): boolean {
  const words = bare(sentence);
  return REFERRED.some((mark) => mark.test(words));
}

/**
 * AS-514 (D-298 §2). A sentence that places the one before it elsewhere:
 * it says a mark, no number of its own besides the mark's («hace dos días»),
 * it does not ask and it says no «no» («Eso fue anoche», «En la casa»).
 */
function placesTheOneBefore(sentence: string): boolean {
  if (/[¿?]/u.test(sentence)) return false;
  const words = bare(sentence);
  if (/ no /u.test(words) || !REFERRED.some((mark) => mark.test(words))) return false; // prettier-ignore
  const rest = REFERRED.reduce((left, mark) => left.replace(new RegExp(mark.source, 'gu'), ' '), words); // prettier-ignore
  return spokenNumberRuns(rest).length === 0;
}

/**
 * AS-514. By sentence, whether what it says is of another moment or place:
 * it says a mark itself, or the next one —of the same person— places it there.
 */
export function referredSentences(
  sentences: readonly string[],
  samePerson: (a: number, b: number) => boolean = () => true,
): boolean[] {
  return sentences.map(
    (sentence, at) =>
      saysReferred(sentence) ||
      (at + 1 < sentences.length &&
        samePerson(at, at + 1) &&
        placesTheOneBefore(sentences[at + 1]!)),
  );
}
