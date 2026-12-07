/**
 * AS-027, AS-028, AS-035, AS-036. The rules of «Proponer por problema» that
 * need no model, no database and no clock: whether a problem's phrase is in
 * the note, which baseline codes are offered, and which reading is current.
 *
 * Copied and adapted from SigmAI (`modules/coding/problems.ts` and
 * `coding.service.ts`): there the phrase was checked against the transcript;
 * here, until C1, against the note.
 */

/** The physician gets five per list (RF-F01 of SigmAI). More is a list nobody reads. */
export const PROPOSED = 5;

/** What the model named, before anything is checked. */
export interface NamedProblem {
  problem: string;
  quote: string;
  codes: readonly string[];
  /**
   * AS-495 (`d1-problems-7`). The model says the note rules it out. Absent
   * on readings before D-293.
   */
  ruledOut?: boolean | null;
}

/** AS-495. Why a problem the note names is not sure. */
export type ProblemDoubt =
  /** A «no» near its name that does not rule it out («no controlada»). */
  | 'negation'
  /** The model copied more than its sentence. */
  | 'copied-with-more'
  /** The model copied one word: too little to back it alone. */
  | 'short-quote'
  /** The note doubts it: «probable», «posible», «a descartar», «dudo». */
  | 'doubted'
  /** AS-601. The note does not name it: the assistant suggests it. */
  | 'suggested'
  /** AS-603. A result of its tests does not back it. */
  | 'against-result';

/**
 * AS-495 (revisión clínica del 24-10-2026, G1). What rules a problem out in
 * its own clause, besides AS-028's: «se excluye», «no se trata de», «no es
 * una», «VIH negativo». Folded.
 */
const RULED_OUT =
  /\b(?:excluy\p{L}*|excluid\p{L}*|no se trata de|no es|descartad\p{L}*|se descarta|descartamos|descarto|negativ\p{L}*|no tiene|no presenta)\b/u;
/** AS-495 (G1). What doubts it: still to be confirmed. Folded. */
const DOUBTED =
  /\b(?:dudo|dudos\p{L}*|poco probable|improbable|probable|posible|sospech\p{L}*|descartar|a descartar|por descartar|versus|vs)\b/u;

/** The words a problem is named by: the long ones, or all of a short name («VIH»). */
function nameWords(
  problem: string,
  words: readonly string[],
): readonly string[] {
  return words.length > 0 ? words : foldText(problem).split(/[^\p{L}\p{N}]+/u).filter(Boolean); // prettier-ignore
}

/**
 * AS-495 (G1). Whether the problem is ruled out right where it is named: a
 * ruling-out just before its words (four at most) or just after them
 * («VIH negativo», «Neumonía descartada»). «Se descarta uso de amoxicilina
 * por alergia a la penicilina» does not rule out the allergy (validación).
 */
function ruledOutWhereNamed(
  sentence: string,
  words: readonly string[],
): boolean {
  // Segunda ronda (G-d): only in its own clause —never across «,», «;»,
  // «por» or «debido a»— and right before its name (articles aside), or
  // right after it: «No tiene fiebre, se diagnostica faringitis» does not
  // rule out the faringitis, nor «Descartamos amoxicilina por alergia…» the
  // allergy.
  const tokens = foldText(sentence).split(/([,;]|[^\p{L}\p{N}]+)/u).filter((token) => token.trim() !== ''); // prettier-ignore
  const isName = (token: string) =>
    words.some((word) => token.startsWith(word));
  const first = tokens.findIndex(isName);
  if (first < 0) return false;
  const last = tokens.findLastIndex(isName);
  const before: string[] = [];
  for (let at = first - 1; at >= 0; at -= 1) {
    const token = tokens[at]!;
    if (/^[,;]$/.test(token)) break;
    // «Descartamos amoxicilina por alergia…»: what comes after «por» is the
    // cause; but «Se descarta por clínica la neumonía» rules out what follows
    // (tercera ronda, C2).
    if ((token === 'por' || token === 'debido') && !/^(?:descart|excluy)/u.test(tokens[at - 1] ?? '')) break; // prettier-ignore
    before.unshift(token);
  }
  // A ruling-out left dangling before its name: «Se descarta, por clínica, neumonía».
  const earlier = foldText(sentence).slice(0, foldText(sentence).search(new RegExp(`(?:^|[^\\p{L}])${tokens[first]!}`, 'u'))); // prettier-ignore
  if (earlier.split(/[,;]/).slice(0, -1).some((clause) => /(?:descart\p{L}*|excluy\p{L}*|niega)\s*$/u.test(clause.trim()))) return true; // prettier-ignore
  while (before.length > 0 && ARTICLES.has(before.at(-1)!)) before.pop();
  const near = before.slice(-5).join(' ');
  const after = tokens.slice(last + 1, last + 3);
  return new RegExp(`(?:${RULED_OUT.source})$`, 'u').test(near) || /\b(?:descart|excluy)\p{L}* (?:por|debido a) [^,;]+$/u.test(before.join(' ')) || NEGATIONS.has(before.at(-1) ?? '') || (after.length > 0 && !/^[,;]$/.test(after[0]!) && /^(?:negativ|descartad|excluid)/u.test(after[0]!)); // prettier-ignore
}

/** Articles between a ruling-out and the problem's name. Folded. */
const ARTICLES = new Set([
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
]);

/** A problem whose phrase the note does contain, with the originals put back. */
export interface BackedProblem {
  problem: string;
  quote: string;
  /** The section of the note the phrase is in (P2: where it comes from). */
  section: string;
  codes: readonly string[];
  /** AS-495. In ámbar, and why; absent when sure. */
  doubt?: ProblemDoubt | null;
  /** AS-495. Ruled out in the note: seen, never recorded. */
  withdrawn?: boolean;
}

/**
 * A phrase shorter than this, or of one word, matches anything: «sí», «no»,
 * «tos», «de la», «dolor» (review of 11-10-2026: four characters let «de l»
 * through as the source of a problem).
 */
const SHORTEST_QUOTE = 8;
const FEWEST_QUOTE_WORDS = 2;

/**
 * Words that, right before the phrase, say the note DENIES it: «Niega dolor
 * torácico» quoted as «dolor torácico» backs nothing (D-245 §5). Folded, as
 * `foldText` leaves them.
 */
const NEGATIONS = new Set([
  'niega',
  'niegan',
  'sin',
  'no',
  'descarta',
  'descartado',
  'descartada',
  'negativo',
  'negativa',
  'ausencia',
]);
/** How many words before the phrase a negation still governs it. */
const NEGATION_REACH = 3;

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

/** Where a phrase is in the note: its section and the sentence that holds it. */
export interface LocatedQuote {
  section: string;
  /** The note's own sentence, as written: what the physician reads (P2). */
  sentence: string;
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * AS-476. «sin suspender», «no la suspenda», «sin interrumpir», «no deje de
 * tomar», «no olvide», «nunca suspender», «no se debe suspender», «sin
 * falta»: the physician says to keep taking it —not when «ni» follows. Folded.
 */
const KEEP_TAKING_IT =
  /\b(?:sin|no|nunca)(?:\s+(?:la|lo|las|los|le|se))?(?:\s+(?:se\s+)?debe)?\s+(?:suspend|interrump|olvid|dej)\p{L}*(?:\s+de\s+tomar\p{L}*)?(?![\p{L}])(?!\s+ni\b)|\bsin falta\b/gu;

/** AS-488. The text folded, without «sin suspender», «no la suspenda» and their kind. */
export function withoutKeepTaking(text: string): string {
  return foldText(text).replace(KEEP_TAKING_IT, ' ');
}

/** A sentence ends at «;», «!», «?», a line break or a point that is not a decimal. */
const SENTENCE_BREAK = /(?<=[;!?\n]|\.(?!\d))/;

/**
 * AS-476. Where a phrase the model copied is in the note: the whole of it, as
 * AS-028; and when it spans more than one sentence of the note, the sentence
 * of it that `holds` what is proposed —the medicine, the problem, the exam—.
 * A copy of two sentences never backs anything through the one that does not
 * hold it.
 */
export function locateHolding(
  quote: string,
  sections: readonly { key: string; text: string }[],
  holds: (sentence: string) => boolean,
  denials: ReadonlySet<string> = new Set(),
): LocatedQuote | null {
  const whole = locateQuote(quote, sections, denials);
  if (whole) return whole;
  const parts = quote.split(SENTENCE_BREAK).map((part) => part.trim()).filter(Boolean); // prettier-ignore
  if (parts.length < 2) return null;
  let found: LocatedQuote | null = null;
  for (const part of parts) {
    if (!holds(part)) continue;
    const located = locateQuote(part, sections, denials);
    // In the note but denied there: the copy takes it back.
    if (!located) {
      if (sentenceWith(part, sections) !== null) return null;
      continue;
    }
    found ??= located;
  }
  return found;
}

/**
 * AS-487, AS-492, AS-495. Where the phrase is in the note as whole words,
 * denied or not: the sentence the doubt or the withdrawal is shown with.
 */
export function locateSentence(
  quote: string,
  sections: readonly { key: string; text: string }[],
): LocatedQuote | null {
  const folded = foldText(quote);
  if (folded.length < SHORTEST_QUOTE) return null;
  const whole = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(folded)}($|[^\\p{L}\\p{N}])`, 'u'); // prettier-ignore
  for (const section of sections) {
    for (const sentence of section.text.split(SENTENCE_BREAK)) {
      if (whole.test(foldText(sentence))) return { section: section.key, sentence: sentence.trim() }; // prettier-ignore
    }
  }
  return null;
}

/**
 * AS-488. The sentence that follows `sentence` in its section, or null: what
 * was said right after a line.
 */
export function nextSentence(
  sentence: string,
  sections: readonly { key: string; text: string }[],
  section: string,
): string | null {
  const text = sections.find((each) => each.key === section)?.text ?? '';
  const sentences = text.split(SENTENCE_BREAK).map((each) => each.trim()).filter(Boolean); // prettier-ignore
  const at = sentences.findIndex((each) => foldText(each) === foldText(sentence)); // prettier-ignore
  return at >= 0 ? (sentences[at + 1] ?? null) : null;
}

/** AS-487. The sentences of a copy, as the note splits them. */
export function sentencesIn(text: string): string[] {
  return text.split(SENTENCE_BREAK).map((part) => part.trim()).filter(Boolean); // prettier-ignore
}

/** The note's sentence that holds the phrase as whole words, denied or not. */
function sentenceWith(
  quote: string,
  sections: readonly { key: string; text: string }[],
): string | null {
  const folded = foldText(quote);
  if (folded.length < SHORTEST_QUOTE) return null;
  const whole = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(folded)}($|[^\\p{L}\\p{N}])`, 'u'); // prettier-ignore
  for (const section of sections) {
    for (const sentence of section.text.split(SENTENCE_BREAK)) {
      if (whole.test(foldText(sentence))) return sentence.trim();
    }
  }
  return null;
}

/**
 * AS-476 (revisión clínica G2). Whether, in its own sentence, a denial comes
 * right before the first of `words` (a medicine's or a problem's): «Se
 * suspende ibuprofeno», «No dar ibuprofeno», «Se descarta infección…».
 * «sin suspender» and «no la suspenda» keep it (AS-476).
 */
export function deniedBefore(
  sentence: string,
  words: readonly string[],
  denials: ReadonlySet<string> = new Set(),
): boolean {
  const plain = foldText(sentence).replace(KEEP_TAKING_IT, ' ');
  const tokens = plain.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const isName = (token: string) => words.some((word) => word !== '' && token.startsWith(word)); // prettier-ignore
  const first = tokens.findIndex(isName);
  if (first < 0) return false;
  const denies = (token: string) => NEGATIONS.has(token) || denials.has(token) || /^descartad/.test(token); // prettier-ignore
  // Ronda 3. Right after its name, past figures and units: «ibuprofeno no»,
  // «ibuprofeno 400 mg no», «neumonía … descartada».
  const last = tokens.findLastIndex(isName);
  const next = tokens.slice(last + 1).find((token) => !/^\d/.test(token) && !UNITS.has(token)); // prettier-ignore
  if (next !== undefined && denies(next)) return true;
  // Before it, in its own clause. A comma cuts only after a subordinate
  // clause («Si no mejora, paracetamol…», «Por alergia a penicilina,
  // azitromicina…») or after a denial that already has its object
  // («Suspender ibuprofeno, paracetamol…»); a colon never cuts.
  const head = tokens[first]!;
  const before = plain.slice(0, plain.search(new RegExp(`(^|[^\\p{L}\\p{N}])${head}`, 'u')) + 1); // prettier-ignore
  const segments = before.split(/[,;]/);
  let own = before;
  for (let at = segments.length - 1; at >= 1; at -= 1) {
    const previous = segments[at - 1]!.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const cut = SUBORDINATE.has(previous[0] ?? '') || previous.some((token, i) => denies(token) && previous.slice(i + 1).some((after) => after.length >= 4)); // prettier-ignore
    if (cut) {
      own = segments.slice(at).join(',');
      break;
    }
  }
  if (own.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(-NEGATION_REACH).some(denies)) return true; // prettier-ignore
  // A denial left dangling before a cut —«Se descarta, por clínica,
  // neumonía»— still governs it: nothing of its own came after it.
  return segments.slice(0, -1).some((segment) => {
    const words = segment.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const at = words.findLastIndex(denies);
    return at >= 0 && !words.slice(at + 1).some((word) => word.length >= 4);
  });
}

/** Ronda 3. What opens a subordinate clause. Folded. */
const SUBORDINATE = new Set(['si', 'por', 'cuando', 'aunque', 'porque', 'para', 'ante', 'en', 'como', 'tras', 'segun']); // prettier-ignore
/** Ronda 3. Units after a figure. Folded. */
const UNITS = new Set(['mg', 'mcg', 'g', 'ml', 'ui', 'gotas', 'tableta', 'tabletas', 'capsula', 'capsulas', 'cada', 'horas', 'dias']); // prettier-ignore

/**
 * AS-476 (ronda 3). Whether a sentence says anything negative, of any kind:
 * a negation, a withdrawal («suspend…», «retir…», «cancel…», «dej…»,
 * «mejor», «ese no»), a ruling out («descart…», «ya no»). «sin suspender»
 * and its kind do not count (AS-476). Folded.
 */
export function saysAnythingNegative(
  part: string,
  /** Beginnings of words that also count (the exam's «necesari…»). */
  moreStems: readonly string[] = [],
  /** Whole words that also count (the receta's denials, AS-063). */
  moreWords: ReadonlySet<string> = new Set(),
): boolean {
  const plain = foldText(part).replace(KEEP_TAKING_IT, ' ');
  const tokens = plain.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return tokens.some((token) => NEGATIONS.has(token) || NOT_SAID_WORDS.has(token) || moreWords.has(token) || [...NEGATIVE_STEMS, ...moreStems].some((stem) => token.startsWith(stem))); // prettier-ignore
}
const NOT_SAID_WORDS = new Set(['nunca', 'tampoco', 'ninguno', 'ninguna', 'nada', 'mejor', 'ese', 'esa']); // prettier-ignore
const NEGATIVE_STEMS = ['suspend', 'retir', 'cancel', 'dej', 'descart', 'olvid', 'evit']; // prettier-ignore

/**
 * AS-028. The sentence of the note that holds the phrase as whole words, or
 * null: not there, too short to mean anything, or right after a negation of
 * the same sentence.
 */
export function locateQuote(
  quote: string,
  sections: readonly { key: string; text: string }[],
  /** Words that deny it besides the general ones (the receta's, AS-063). */
  denials: ReadonlySet<string> = new Set(),
): LocatedQuote | null {
  const folded = foldText(quote);
  if (
    folded.length < SHORTEST_QUOTE ||
    folded.split(' ').length < FEWEST_QUOTE_WORDS
  ) {
    return null;
  }
  const whole = new RegExp(
    `(^|[^\\p{L}\\p{N}])${escapeRegExp(folded)}($|[^\\p{L}\\p{N}])`,
    'u',
  );
  for (const section of sections) {
    // A point between figures is a decimal («2.5 mg»), not a sentence end.
    for (const sentence of section.text.split(SENTENCE_BREAK)) {
      const plain = foldText(sentence);
      const match = whole.exec(plain);
      if (!match) continue;
      // AS-476. «sin suspender», «no la suspenda»: to keep taking it, not
      // a denial of what follows.
      const before = plain
        .slice(0, match.index + match[1]!.length)
        .replace(KEEP_TAKING_IT, ' ')
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .slice(-NEGATION_REACH);
      if (before.some((word) => NEGATIONS.has(word) || denials.has(word))) {
        return null;
      }
      return { section: section.key, sentence: sentence.trim() };
    }
  }
  return null;
}

/** AS-025, AS-565. One check for every function and the adapter. */
export { carriesAnIdentifier } from '../../../shared/language-model/identifiers';

/**
 * AS-558. A problem's name with a date, a month or weekday (also abbreviated),
 * a year or a «N/N» figure is not a diagnosis: never shown (clinical review M2). The dates come back
 * moved back (`restoreOriginal`), but only as a best effort, and a name has
 * no place for one.
 */
export const DATE_LIKE = new RegExp(
  [
    String.raw`\d{1,4}\s*[/-]\s*\d{1,2}(\s*[/-]\s*\d{1,4})?`,
    // A full stop only with three parts: «8.5 semanas» is a decimal.
    String.raw`\b\d{1,2}\.\d{1,2}\.\d{2,4}\b`,
    String.raw`\b(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b`,
    String.raw`\b(?:ene|feb|mar|abr|may|jun|jul|ago|sept?|set|oct|nov|dic)\b\.?`,
    String.raw`\b(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)(?![\wáéíóúñ])`,
    String.raw`\b(?:19|20)\d{2}\b`,
  ].join('|'),
  'iu',
);

/**
 * AS-028. Keeps the problems whose phrase is in the cleared text the model
 * read AND, with the placeholders put back, in the note itself as whole
 * words and not denied there. What is kept carries the note's own sentence.
 * A problem without its phrase is a problem nobody wrote: it is dropped, and
 * counted; so is one whose name carries a date (AS-558).
 */
export function backedProblems(input: {
  named: readonly NamedProblem[];
  cleared: string;
  sections: readonly { key: string; text: string }[];
  restore: (text: string) => string;
}): {
  kept: BackedProblem[];
  /** AS-495. Named in the note, but not sure: ámbar, with why. */
  doubtful: BackedProblem[];
  /** AS-495. Ruled out or denied in the note: seen, never recorded. */
  withdrawn: BackedProblem[];
  dropped: number;
} {
  const cleared = foldText(input.cleared);
  const kept: BackedProblem[] = [];
  const doubtful: BackedProblem[] = [];
  const withdrawn: BackedProblem[] = [];

  for (const named of input.named) {
    if (!cleared.includes(foldText(named.quote))) continue;
    const problem = input.restore(named.problem).trim();
    if (problem === '' || DATE_LIKE.test(problem)) continue;
    // Ronda 4: a copy of several sentences backs nothing, as on main; and
    // a denial in its own clause, before or after its name, drops it too
    // («Se descarta, por clínica, neumonía», «Neumonía … descartada»).
    const words = foldText(problem).split(/[^\p{L}]+/u).filter((word) => word.length >= 4); // prettier-ignore
    const quote = input.restore(named.quote).trim();
    const located = locateQuote(quote, input.sections); // prettier-ignore
    if (
      named.ruledOut !== true &&
      located &&
      !deniedBefore(located.sentence, words)
    ) {
      // Revisión clínica G1: ruled out or doubted in words AS-028 did not know.
      if (ruledOutWhereNamed(located.sentence, nameWords(problem, words))) {
        withdrawn.push({ problem, quote: located.sentence, section: located.section, codes: [], withdrawn: true }); // prettier-ignore
      } else if (DOUBTED.test(foldText(located.sentence))) {
        doubtful.push({ problem, quote: located.sentence, section: located.section, codes: named.codes, doubt: 'doubted' }); // prettier-ignore
      } else {
        kept.push({ problem, quote: located.sentence, section: located.section, codes: named.codes }); // prettier-ignore
      }
      continue;
    }
    // AS-495. Not sure: by the sentence that names it, in ámbar or ruled out.
    const parts = sentencesIn(quote);
    const own = parts.find((part) => words.length > 0 && words.every((word) => namesWord(part, word))) ?? (parts.length === 1 ? parts[0] : undefined); // prettier-ignore
    const where = own === undefined ? null : locateSentence(own, input.sections); // prettier-ignore
    if (!where) continue;
    const sentence = where.sentence;
    // «no controlada», «no compensada», «no complicada»: a state, not a denial (AS-483).
    const plain = foldText(sentence).replace(/\bno (?:controlad|compensad|complicad)\p{L}*/gu, ' '); // prettier-ignore
    if (
      named.ruledOut === true ||
      ruledOutWhereNamed(plain, nameWords(problem, words))
    ) {
      // prettier-ignore
      withdrawn.push({ problem, quote: sentence, section: where.section, codes: [], withdrawn: true }); // prettier-ignore
      continue;
    }
    const short = foldText(own!).length < SHORTEST_QUOTE || foldText(own!).split(' ').length < FEWEST_QUOTE_WORDS; // prettier-ignore
    // A negation or a doubt says more than «said in passing» (G1).
    const doubt: ProblemDoubt = parts.length > 1 ? 'copied-with-more' : DOUBTED.test(foldText(sentence)) ? 'doubted' : saysAnythingNegative(sentence) ? 'negation' : short ? 'short-quote' : 'negation'; // prettier-ignore
    doubtful.push({ problem, quote: sentence, section: where.section, codes: named.codes, doubt }); // prettier-ignore
  }

  return {
    kept,
    doubtful,
    withdrawn,
    dropped: input.named.length - kept.length - doubtful.length - withdrawn.length, // prettier-ignore
  };
}

/** AS-495. Whether a word of the text begins with `word` (folded). */
function namesWord(text: string, word: string): boolean {
  return foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .some((token) => token.startsWith(word));
}

/** AS-545. Words of a problem's name that name no problem of their own. */
const QUALIFIER_WORDS = new Set(
  'aguda agudo cronica cronico leve moderada moderado severa severo grave sin con tipo especificada especificado'.split(' '), // prettier-ignore
);

/**
 * AS-545 (revisión clínica 6). With the history summary in the chart, a
 * problem is kept only if its own sentence names it: one word of its name,
 * by its first five letters, in the quote. Otherwise «HIPERTENSIÓN» from an
 * earlier attention could stand on «Dolor de garganta de tres días».
 */
export function namedInItsQuote(problem: {
  problem: string;
  quote: string;
}): boolean {
  // prettier-ignore
  const words = foldText(problem.problem)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 4 && !QUALIFIER_WORDS.has(word));
  return words.some((word) => namesWord(problem.quote, word.slice(0, 5)));
}

/** A code of the catalogue as the screen offers it. */
export interface OfferedCode {
  conceptId: string;
  code: string;
  display: string;
}

export type BaselineSource = 'history' | 'frequency';

export interface BaselineCode extends OfferedCode {
  source: BaselineSource;
  /** How many attentions recorded it, in the patient's history or the clinic's window. */
  times: number;
  lastUsedOn: string;
}

/**
 * AS-027. The codes offered with nothing read: the patient's own history
 * first, then what the clinic records most, without what this attention
 * already has and without what the catalogue no longer has in force on the
 * clinical date (`resolved` is the lookup of every code, by code).
 */
export function baselineOf(input: {
  history: readonly { code: string; times: number; lastUsedOn: string }[];
  frequency: readonly { code: string; times: number; lastUsedOn: string }[];
  recorded: readonly string[];
  resolved: ReadonlyMap<string, OfferedCode>;
}): BaselineCode[] {
  const seen = new Set(input.recorded);
  const offered: BaselineCode[] = [];
  const add = (
    uses: readonly { code: string; times: number; lastUsedOn: string }[],
    source: BaselineSource,
  ) => {
    for (const use of uses) {
      const entry = input.resolved.get(use.code);
      if (!entry || seen.has(entry.code)) continue;
      seen.add(entry.code);
      offered.push({ ...entry, source, times: use.times, lastUsedOn: use.lastUsedOn }); // prettier-ignore
    }
  };
  add(input.history, 'history');
  add(input.frequency, 'frequency');
  return offered.slice(0, PROPOSED);
}

/** AS-036. What is kept of a problem in `ai_suggestion.proposal`. */
export interface DiagnosisProposal {
  problem: string;
  quote: string;
  section: string;
  /** The resolved codes, in the model's order: what AS-022's distance reads. */
  codes: string[];
  candidates: OfferedCode[];
  /**
   * AS-267. The symptoms the note names that this diagnosis explains: shown
   * as its phrases, never coded apart. Absent on readings before AS-267.
   */
  symptoms?: { problem: string; quote: string }[];
  /** AS-029. Written by the fake of the demonstration mode, not by a model. */
  demo: boolean;
  /** AS-495. In ámbar, and why; absent or null when sure. */
  doubt?: ProblemDoubt | null;
  /** AS-495. Ruled out in the note: seen, never recorded. */
  withdrawn?: boolean;
  /** AS-601. Not named by the note: suggested, with the sentences that back it. */
  suggested?: boolean;
  support?: { quote: string; section: string }[];
  /** AS-603. What a result of its tests says of it; absent or null without one. */
  evidence?: ResultEvidence | null;
  /** AS-603. The certainty the record is proposed with. Absent before D-350. */
  certainty?: 'PRESUMPTIVE' | 'DEFINITIVE';
  /** AS-604. The ordered test that would confirm it; absent or null without one. */
  confirmingTest?: string | null;
}

/** AS-603. A result's line, as the chart sent it, and what it says of the problem. */
export interface ResultEvidence {
  line: string;
  verdict: 'confirms' | 'against';
  /** AS-603 (revisión clínica I2). Shown only while that result is current. */
  resultId?: string;
}

/**
 * AS-369. The codes whose whole catalogue title is in what the physician said
 * («Cistitis aguda» in «…, una cistitis aguda») go first, each group in its
 * order. A rule, never a call: the model already chose the candidates.
 */
export function namedFirst<C extends OfferedCode>(
  candidates: readonly C[],
  said: string,
): C[] {
  const words = (text: string) => ` ${foldText(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `; // prettier-ignore
  const phrase = words(said);
  const named = (candidate: C) => phrase.includes(words(candidate.display));
  return [...candidates.filter(named), ...candidates.filter((each) => !named(each))]; // prettier-ignore
}

/**
 * AS-474. In a follow-up, the code the chart already has for the problem:
 * an earlier attention's code among those offered goes first; and a problem
 * named exactly as an earlier diagnosis (as the prompt asks, d1-problems-5 and -6)
 * gets its code even when the model wrote another. The physician's own
 * naming (`namedFirst`, AS-369) is applied after, so it still wins.
 */
export function earlierFirst<C extends OfferedCode>(
  candidates: readonly C[],
  earlierAll: readonly C[],
  problem: string,
): C[] {
  // Revisión clínica I4. A code of the same category among those offered is
  // the more specific reading of the note («con cetoacidosis» against the
  // chart's «sin mención de complicación»): the earlier one stays aside.
  const category = (code: string) => code.slice(0, 3).toUpperCase();
  const earlier = earlierAll.filter(
    (each) => !candidates.some((candidate) => candidate.code !== each.code && category(candidate.code) === category(each.code)), // prettier-ignore
  );
  const words = (text: string) => foldText(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // prettier-ignore
  const named = earlier.find((each) => words(each.display) === words(problem));
  const pool =
    named && !candidates.some((each) => each.code === named.code)
      ? [named, ...candidates]
      : [...candidates];
  const isEarlier = (candidate: C) => earlier.some((each) => each.code === candidate.code); // prettier-ignore
  return [
    ...pool.filter(isEarlier),
    ...pool.filter((each) => !isEarlier(each)),
  ];
}

/**
 * AS-463 (revisión clínica). Words of a reason for the visit that name no
 * disease: «Paciente acude a control», «Control de embarazo», «Control de
 * presión arterial» say a visit, not which disease is known.
 */
const GENERIC = new Set(
  (
    'paciente acude acudir refiere control controles seguimiento sigue continua ' +
    'presion arterial embarazo prenatal consulta chequeo revision general rutina ' +
    'medico medica salud resultados examenes tratamiento'
  ).split(' '),
);
/**
 * AS-463 (segunda revisión). An acute problem said stable or controlled is
 * still today's: «bronquitis aguda clínicamente estable», «crisis asmática
 * controlada con nebulización».
 */
const ACUTE =
  /\b(?:agud[oa]s?|leve|crisis|episodio|exacerbacion|exacerbad[oa])\b/;
/** AS-463. A disease said to be new is never «Subsecuente». */
const SAID_NEW =
  /\b(?:recien diagnosticad[oa]s?|nuev[oa]s?|debut|de novo|primera vez)\b/;
/** AS-463. Before the disease: «seguimiento de», «control de (la)», «sigue con». Not «control del dolor». */
const FOLLOWED_BEFORE = /(?:^| )(?:seguimiento de|control de|sigue con|continua con)(?: la| el| los| las)?$/; // prettier-ignore
/** AS-463. After the disease, at most three words on: «estable», «(bien) controlado/a». */
const FOLLOWED_AFTER = /^(?:estable|controlad[oa]s?)$/;
const QUALIFIER_REACH = 3;

/** Folded words, a plural «s» after a vowel dropped: «tiroides» stays, «diabetes» too. */
const wordsOf = (text: string) =>
  foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => (word.length > 5 ? word.replace(/(?<=[aeiou])s$/, '') : word)); // prettier-ignore

/**
 * AS-463 (D-292 §2; revisión clínica). «Subsecuente» for a diagnosis only
 * when the note presents THAT disease as known: in its own stretch of the
 * phrase —the clause that names it, cut at commas, «y» and full stops— with
 * the qualifier attached to it («hipotiroidismo estable», «seguimiento de
 * diabetes», «sigue con hipertensión»), or a reason for the visit that is the
 * control of it by its own name («Control de hipotiroidismo»; generic words
 * and shared roots do not count: «Control de la tiroides» is not a nodule's).
 * A disease said new, or anything in doubt, gets no proposal: null leaves it
 * to the chart (EN-184), the strong signal, and the physician changes either.
 */
export function followUpOccurrence(input: {
  problem: string;
  quote: string;
  sections: readonly { key: string; text: string }[];
}): 'SUBSEQUENT' | null {
  const named = new Set(
    wordsOf(input.problem).filter((word) => word.length >= 5 && !GENERIC.has(word)), // prettier-ignore
  );
  if (named.size === 0) return null;
  const clauses = foldText(input.quote).split(/[,;:.]| y | e /);
  let own = false;
  for (const clause of clauses) {
    const words = wordsOf(clause);
    const at = words.findIndex((word) => named.has(word));
    if (at < 0) continue;
    own = true;
    if (SAID_NEW.test(clause) || ACUTE.test(clause)) return null;
    const last = words.length - 1 - [...words].reverse().findIndex((word) => named.has(word)); // prettier-ignore
    const after = words.slice(last + 1, last + 1 + QUALIFIER_REACH);
    const qualified = after.findIndex((word) => FOLLOWED_AFTER.test(word));
    if (qualified >= 0 && after[qualified - 1] !== 'no') return 'SUBSEQUENT';
    if (FOLLOWED_BEFORE.test(words.slice(Math.max(0, at - 3), at).join(' '))) return 'SUBSEQUENT'; // prettier-ignore
  }
  if (!own || ACUTE.test(foldText(input.problem))) return null;
  const reason = foldText(input.sections.find((section) => section.key === 'motivoConsulta')?.text ?? ''); // prettier-ignore
  const object = /(?:control|seguimiento) de (?:la |el |los |las )?([^,;.]+)|sigue con ([^,;.]+)/.exec(reason); // prettier-ignore
  // AS-463 (segunda revisión). Of its first disease only: «Control de
  // diabetes y dolor de garganta» is not the control of the throat.
  const first = (object?.[1] ?? object?.[2] ?? '').split(/ y | e |,/)[0] ?? '';
  const controlled = wordsOf(first).filter(
    (word) => word.length >= 5 && !GENERIC.has(word),
  );
  return controlled.some((word) => named.has(word)) ? 'SUBSEQUENT' : null;
}

/** AS-267. Chapter XVIII of the ICD-10: symptoms, signs and abnormal findings. */
export const SYMPTOM = /^R\d/i;

/**
 * AS-267. With a definite diagnosis among the problems — one whose proposed
 * code is not of chapter XVIII — no chapter XVIII code is proposed: the
 * problems that only had such codes become phrases of the first diagnosis,
 * and the alternatives of that chapter go. Without one, nothing changes:
 * a symptom with no diagnosis is what there is to code. A problem the
 * catalogue gave no code keeps its row (the physician searches it).
 */
export function withoutSymptoms(
  proposals: readonly DiagnosisProposal[],
): DiagnosisProposal[] {
  const isDefinite = (proposal: DiagnosisProposal) =>
    proposal.candidates.length > 0 && !SYMPTOM.test(proposal.candidates[0]!.code); // prettier-ignore
  const main = proposals.find(isDefinite);
  if (!main) return proposals.map((proposal) => ({ ...proposal }));
  const symptoms: { problem: string; quote: string }[] = [];
  const kept: DiagnosisProposal[] = [];
  for (const proposal of proposals) {
    const candidates = proposal.candidates.filter((each) => !SYMPTOM.test(each.code)); // prettier-ignore
    // A problem the model coded as a symptom stays a symptom: its alternative
    // of another chapter is never promoted to the proposal (clinical review I3).
    if (proposal.candidates.length > 0 && !isDefinite(proposal)) {
      symptoms.push({ problem: proposal.problem, quote: proposal.quote });
      continue;
    }
    kept.push({ ...proposal, candidates, codes: candidates.map(({ code }) => code) }); // prettier-ignore
  }
  return kept.map((proposal) =>
    proposal.problem === main.problem && proposal.quote === main.quote
      ? { ...proposal, symptoms: [...(proposal.symptoms ?? []), ...symptoms] }
      : proposal,
  );
}

/** The fields of a stored proposal this module reads back. */
export interface StoredProposal {
  id: string;
  aiRunId: string;
  status: string;
  proposedAt: Date;
}

/**
 * AS-036. The proposals on screen are those of the latest reading — the
 * attempt that answered last — less the discarded (AS-038). An older reading
 * stays in the table, undecided or not, and is no longer shown.
 */
export function currentReading<S extends StoredProposal>(
  stored: readonly S[],
): S[] {
  const latest = stored.reduce<S | null>(
    (last, each) =>
      last === null || each.proposedAt > last.proposedAt ? each : last,
    null,
  );
  if (!latest) return [];
  return stored.filter(
    (each) => each.aiRunId === latest.aiRunId && each.status !== 'DISCARDED',
  );
}
