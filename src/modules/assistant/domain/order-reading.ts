import { overlapping } from '../../../shared/listening/citation';
import {
  foldText,
  locateQuote,
  locateSentence,
  nextSentence,
  saysAnythingNegative,
  sentencesIn,
} from './problem-coding';

/**
 * AS-103 to AS-107, AS-109. The rules of «Proponer exámenes» that need no
 * model, no database and no clock: whether an exam's sentence is in the note
 * or in the conversation —and where—, which candidates were offered, and why
 * one cannot be accepted now.
 *
 * Adapted from D1 and D2 (`problem-coding.ts`, `prescription-reading.ts`):
 * the same sentence rule, with the order's own denials, and a catalogue that
 * is the clinic's (ADR-013) instead of the WHO's or the CNMB.
 */

/** AS-104. The physician chooses among five at most (RF-F01 of SigmAI). */
export const MOST_CANDIDATES = 5;

/** ORD-097. The order an exam goes on. */
export type ExamCategory = 'LABORATORY' | 'IMAGING';

/** AS-104. An exam of the clinic's catalogue, as the screen offers it. */
export interface ExamCandidate {
  serviceId: string;
  code: string;
  name: string;
  category: ExamCategory;
}

/** What the model answered for one exam, before anything is checked. */
export interface ReadExam {
  /** The exam as the model names it: kept, never shown (AS-104). */
  requested: string;
  quote: string;
  /** Numbers of the catalogue offered, 1-based. */
  candidates: readonly number[];
  /**
   * AS-492 (`d3-exams-3`). The model says the consultation only mentions it
   * (a result brought, one done, one for later). Absent before D-293.
   */
  mentionedOnly?: boolean | null;
}

/** AS-492. Why an exam heard is not sure to be asked for today. */
export type ExamDoubt =
  /** A result told, or an exam already done or brought. */
  | 'previous'
  /** For later, on a condition, or «se valorará». */
  | 'later'
  /** A negation right before its words that does not say it is not asked. */
  | 'negation'
  /** The model copied more than its sentence. */
  | 'copied-with-more'
  /** The model says it is only mentioned, and no rule says more. */
  | 'mentioned'
  /** The next sentence of the note may take it back («Mejor no, está embarazada»). */
  | 'said-after';

/** P2. Where the sentence is: a section of the note, or a stretch of talk. */
export type ExamOrigin =
  | { kind: 'note'; section: string }
  | { kind: 'transcript'; fromMs: number; toMs: number };

export interface BackedExam extends ReadExam {
  /** The note's or the conversation's own sentence (P2). */
  quote: string;
  origin: ExamOrigin;
  /** Where the words that name the exam are in the text shown (`shownText`). */
  named: NamedSpan | null;
  /** AS-492. In ámbar, and why; absent when sure. */
  doubt?: ExamDoubt | null;
  /** AS-492. Said not to be asked for: seen, never ordered from the proposal. */
  withdrawn?: boolean;
  /** AS-492 (G2). What was said right after, when it makes it ámbar. */
  after?: string | null;
}

/** AS-115. The words that name an exam, by place in the text shown: no text. */
export interface NamedSpan {
  start: number;
  length: number;
}

/** The text as the screen shows it: one space between words. */
export function shownText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * AS-115 (product walk of 12-10-2026). Where `words` are in `text` as shown,
 * without case or accents, or null: the title of an exam is the physician's
 * own words cut out of the sentence, never the model's text.
 */
export function spanIn(text: string, words: string): NamedSpan | null {
  // Character by character, each keeping its length: an index in the folded
  // text is the same index in the text shown.
  const fold = (value: string) =>
    [...value]
      .map((char) => {
        const plain = char.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // prettier-ignore
        return plain.length === char.length ? plain : '?'.repeat(char.length);
      })
      .join('');
  const shown = shownText(text);
  const wanted = fold(shownText(words));
  if (wanted.length < 3) return null;
  const whole = new RegExp(
    `(^|[^\\p{L}\\p{N}])${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`,
    'u',
  ).exec(fold(shown));
  if (!whole) return null;
  return { start: whole.index + whole[1]!.length, length: wanted.length };
}

/** One segment of the transcript (AS-056), in order of start. */
export interface SpokenSegment {
  startMs: number;
  endMs: number;
  text: string;
}

/**
 * AS-103 (clinical review of 12-10-2026, G1). What says the exam is NOT
 * asked for today, read over the WHOLE sentence and not only before the
 * phrase: the model may quote «biometría hemática» out of «Biometría
 * hemática previa normal». Folded.
 *
 * In the whole sentence: a condition, a later visit, or that it is not
 * needed — «Si no mejora en 48 horas, radiografía de tórax» asks for nothing
 * today, whatever comma splits it.
 */
const NOT_TODAY: readonly RegExp[] = [
  /\bsi (?:no |persiste|empeora|continua|hay |aparece)/,
  /\b(?:proximo|siguiente|otro) control\b/,
  /\b(?:proxima|proximo|siguiente) (?:consulta|cita|visita)\b/,
  /\bde ser necesario\b/,
  /\ben caso de\b/,
];
/** AS-103, AS-492. The sentence says the exam is not asked for. Folded. */
const NOT_REQUESTED: readonly RegExp[] = [
  /\bno (?:requiere|amerita|es necesari[oa]|hace falta|se (?:solicita|pide))\b/,
  /\bsin necesidad de\b/,
  // Revisión clínica del 24-10-2026 (G2).
  /\bno (?:vamos a |voy a |le voy a |se va a )?(?:pedir|pido|pedimos|solicitar|solicito|solicitamos|hacer|realizar)\b/,
  /\bmejor no\b/,
];
/** AS-492 (G2). Taken back in the exam's own clause. Folded stems. */
// Not «para descartar fractura»: ruling something out is why an exam is
// asked for (eval examenes-nota-41).
const TAKEN_BACK =
  /\b(?:suspend|cancel|evit|anul|quit)\p{L}*|\bdescart\p{L}* (?:pedir|solicitar|hacer|realizar)\b/u;

/**
 * AS-465, AS-477. «…para realizarse unos días antes de la próxima cita»,
 * «…de control previo a la cita»: asked today, to be done before the next
 * visit. Not the later visit of `NOT_TODAY`, which
 * leaves the exam for then («en el próximo control»).
 */
const BEFORE_NEXT_VISIT =
  /\b(?:antes (?:de la|del|de el)|previ[oa]s? (?:a la|al|a el)) (?:(?:proxima|proximo|siguiente) )?(?:consulta|cita|visita|control)\b/g;
/**
 * AS-465 (revisión clínica). A maybe for later: «veremos si», «se valorará»,
 * «según evolución», «si reaparece». Only where the sentence does not ask
 * for the exam (segunda revisión): «Se solicita urocultivo, se valorará con
 * el resultado» asks for it today.
 */
const MAYBE_LATER: readonly RegExp[] = [
  /\b(?:veremos|valoraremos|se valorara|valorara) si\b/,
  /\bse valorara\b/,
  /\bsegun (?:evolucion|resultados?|respuesta)\b/,
  /\bsi reaparece\b/,
];
/** AS-477 (ronda final). A result told: the exam is a past one. Folded. */
const RESULT_SAID =
  /\b(?:salio|estaba|esta|resulto|reporto|reporta|fue|dio|tuvo|trajo|trae|normal|alto|alta|bajo|baja)\b/;
/** AS-465 (revisión clínica). The sentence asks for the exam today. */
const ASKS_TODAY =
  /\b(?:se solicita|solicit\p{L}*|realizar\p{L}*|hacer\p{L}*)\b/u;

/**
 * In the clause of the phrase (between commas, colons or semicolons): a
 * result brought or reported, an exam done before, one the patient has.
 * Only the clause, so «Trae EMO normal, se solicita urocultivo» still asks
 * for the urocultivo — and «ya que tiene fiebre» is not «ya tiene» (code
 * review of 12-10-2026, 3).
 */
const NOT_ASKED: readonly RegExp[] = [
  /\b(?:trae|trajo|reporta|reportad[oa]s?|informa)\b/,
  /\bresultados? (?:de|del)\b/,
  /\bprevi[oa]s?\b/,
  /\banterior(?:es)?\b/,
  /\brealizad[oa]s?\b/,
  /\bya (?:tiene|trae|cuenta con|se (?:hizo|realizo|tomo))\b/,
];

/**
 * AS-103. Whether the sentence that holds the phrase says the exam is not
 * asked for today: anywhere in the sentence for a condition or a later
 * visit; in the phrase's own clause for a result or a past exam.
 */
export function deniedIn(
  sentence: string,
  quote: string,
  /**
   * The words that name the exam: when the sentence has them, THEIR clause
   * is judged — a quote of the whole «Trae EMO normal, se solicita
   * urocultivo» names the urocultivo after the comma (measured 12-10-2026).
   */
  named?: string,
): boolean {
  return whyNotToday(sentence, quote, named) !== null;
}

/**
 * AS-103, AS-492. Why the sentence says the exam is not asked for today:
 * it says so (`not-asked`), it leaves it for later or on a condition
 * (`later`), or it tells a result or a past exam (`previous`); null when it
 * asks for it today.
 */
export function whyNotToday(
  sentence: string,
  quote: string,
  named?: string,
): 'not-asked' | 'later' | 'previous' | null {
  const folded = foldText(sentence);
  // AS-465. «antes de la próxima cita» is today's only when the sentence
  // asks for it.
  // AS-465, AS-477 (ronda final, G3). «antes de / previo a la cita» is
  // today's only in a clause that itself asks for it («…, hacerla antes del
  // próximo control») and has no negation nor a result («no se repite la
  // glucosa previa a la cita», «la TSH previa a la consulta salió alta»).
  const today = folded
    .split(/([,;:])/)
    .map((clause) =>
      ASKS_TODAY.test(clause) &&
      !/\b(?:no|ni|sin|nunca)\b/.test(clause) &&
      !RESULT_SAID.test(clause)
        ? clause.replace(BEFORE_NEXT_VISIT, ' ')
        : clause,
    ) // prettier-ignore
    .join('');
  if (NOT_REQUESTED.some((pattern) => pattern.test(today))) return 'not-asked';
  // «Radiografía de tórax no, está embarazada»: its own words, then «no».
  const name = foldText(named ?? quote);
  if (name.length >= 3 && new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*,?\\s*no\\b`, 'u').test(folded)) return 'not-asked'; // prettier-ignore
  if (NOT_TODAY.some((pattern) => pattern.test(today))) return 'later';
  const focus = [named, quote]
    .map((words) => (words ? foldText(words) : ''))
    .find((words) => words.length >= 3 && today.includes(words));
  const at = focus ? today.indexOf(focus) : -1;
  const from = at < 0 ? 0 : at;
  const to = at < 0 ? today.length : at + focus!.length;
  const start = Math.max(...[',', ':', ';'].map((mark) => today.lastIndexOf(mark, from - 1))) + 1; // prettier-ignore
  const ends = [',', ':', ';']
    .map((mark) => today.indexOf(mark, to))
    .filter((index) => index >= 0);
  const clause = today.slice(start, ends.length > 0 ? Math.min(...ends) : undefined); // prettier-ignore
  // AS-465 (cuarta revisión). A maybe for later anywhere in the sentence
  // drops the exam, forgiven only when its own clause asks for it today:
  // «Se solicita urocultivo, se valorará con el resultado» keeps it;
  // «Tomografía de tórax, se valorará según evolución» does not.
  if (TAKEN_BACK.test(clause)) return 'not-asked';
  if (MAYBE_LATER.some((pattern) => pattern.test(folded)) && !ASKS_TODAY.test(clause)) return 'later'; // prettier-ignore
  return NOT_ASKED.some((pattern) => pattern.test(clause)) ? 'previous' : null;
}

/** The note's sentence, or the conversation's, that holds the phrase and asks. */
function locatedAsking(
  quote: string,
  sections: readonly { key: string; text: string }[],
  named?: string,
): ReturnType<typeof locateQuote> {
  // Ronda 4: a copy of several sentences backs nothing, as on main.
  const located = locateQuote(quote, sections);
  return located && !deniedIn(located.sentence, quote, named) ? located : null;
}

/** Segments joined with spaces: a sentence said across two of them is one. */
function talkOf(transcript: readonly SpokenSegment[]) {
  const spoken = transcript.map((each) => each.text.trim()).join(' ');
  return spoken === '' ? [] : [{ key: 'transcript', text: spoken }];
}

/**
 * AS-103. Keeps the exams whose sentence is in the cleared text the model
 * read AND, with the placeholders put back, in the note or in the
 * conversation as whole words, not denied before it (AS-028) nor said in
 * its sentence to be a result, a past exam, a condition or for later
 * (`deniedIn`). The note is searched first. What is kept carries its own
 * sentence and where it is; the rest is dropped, and counted.
 */
export function backedExams(input: {
  read: readonly ReadExam[];
  cleared: string;
  sections: readonly { key: string; text: string }[];
  transcript: readonly SpokenSegment[];
  restore: (text: string) => string;
}): {
  kept: BackedExam[];
  /** AS-492. Said, but not sure to be asked for today: ámbar, with why. */
  doubtful: BackedExam[];
  /** AS-492. Said not to be asked for: seen, never ordered. */
  withdrawn: BackedExam[];
  dropped: number;
} {
  const cleared = foldText(input.cleared);
  const talk = talkOf(input.transcript);
  const kept: BackedExam[] = [];
  const doubtful: BackedExam[] = [];
  const withdrawn: BackedExam[] = [];

  for (const exam of input.read) {
    if (!cleared.includes(foldText(exam.quote))) continue;
    const sure = exam.mentionedOnly === true ? null : sureExam(exam, input, talk); // prettier-ignore
    const read = sure ?? doubtOf(exam, input, talk);
    if (!read) continue;
    // AS-492 (revisión clínica G2). What the note says right after.
    // Tercera ronda (G4): and any later sentence of the section that names it
    // («Biometría hemática. Paracetamol 500 mg. Cancela la biometría.»).
    const following: string[] = [];
    if (!read.withdrawn && read.origin.kind === 'note') {
      for (let at = nextSentence(read.quote, input.sections, read.origin.section); at !== null && following.length < 20; at = nextSentence(at, input.sections, read.origin.section)) following.push(at); // prettier-ignore
    }
    const firstWord = foldText(read.requested).split(/\s+/)[0] ?? '';
    const after = following.find((sentence, index) => (index === 0 ? takesBack(sentence, read.requested) : firstWord.length >= 3 && new RegExp(`\\b${firstWord}`, 'u').test(foldText(sentence)) && takesBack(sentence, read.requested))) ?? null; // prettier-ignore
    if (after !== null) {
      if (
        foldText(after).includes(foldText(read.requested)) &&
        whyNotToday(after, read.requested, read.requested) === 'not-asked'
      ) {
        // prettier-ignore
        withdrawn.push({ ...read, doubt: null, withdrawn: true, after });
      } else {
        doubtful.push({ ...read, doubt: 'said-after', after });
      }
      continue;
    }
    if (read.withdrawn) withdrawn.push(read);
    else if (sure) kept.push(sure);
    else doubtful.push(read);
  }

  return {
    kept,
    doubtful,
    withdrawn,
    dropped: input.read.length - kept.length - doubtful.length - withdrawn.length, // prettier-ignore
  };
}

/**
 * AS-492 (revisión clínica G2). A sentence after an exam that may take it
 * back: a negation, «mejor no», a change, a pregnancy. Folded.
 */
function takesBack(sentence: string, requested: string): boolean {
  const folded = foldText(sentence);
  // Said of the line before, with no object of its own: «Mejor no, está
  // embarazada», «No, espera», «Eso no, ya se la hizo», «En lugar de eso…».
  if (/^(?:ah |eh |pero |bueno )?(?:mejor no|ya no|eso no|no)\s*(?:[,.;!]|$)/u.test(folded) || /\b(?:mejor no|ya no|eso no|en vez|en lugar|pensandolo bien|se cambia por|cambiamos por)\b/u.test(folded)) return true; // prettier-ignore
  if (/\bembarazada\b|\b(?:es|son|esta) alergic\p{L}*/u.test(folded)) return true; // prettier-ignore
  // Segunda ronda (G-c): a withdrawal said first, of it or of a pronoun —
  // «Cancela la radiografía», «Quita la placa», «Bórrala», «Omitir…».
  if (/^(?:(?:si|bueno|ok|ya),\s*)?(?:se )?(?:cancel|omit|quit|borr|anul|suspend|elimin|sac)\p{L}*/u.test(folded)) return true; // prettier-ignore
  // Of the exam itself: named (its first word is enough), and negated or taken back.
  const first = foldText(requested).split(/\s+/)[0] ?? '';
  // What is on a condition or «sin …» is no taking back («Control con
  // resultados de coproparasitario o si persiste sin mejoría», L16).
  const firm = folded.replace(/\b(?:si|cuando|en caso de)\b.*$/u, ' ').replace(/\bsin\b/gu, ' '); // prettier-ignore
  // Taken back even on a condition («Si no mejora, cancelamos la biometría»):
  // ámbar, never green (cuarta ronda).
  return first.length >= 3 && new RegExp(`\\b${first}`, 'u').test(folded) && (saysAnythingNegative(firm) || TAKEN_BACK.test(folded)); // prettier-ignore
}

/**
 * AS-492. An exam the rule of AS-103 does not believe, judged by the
 * sentence that names it —in the note first, then in the conversation—:
 * not asked for (withdrawn), or in ámbar with why; null when no sentence
 * names it (dropped, and counted).
 */
function doubtOf(
  exam: ReadExam,
  input: {
    sections: readonly { key: string; text: string }[];
    transcript: readonly SpokenSegment[];
    restore: (text: string) => string;
  },
  talk: { key: string; text: string }[],
): BackedExam | null {
  const quote = input.restore(exam.quote).trim();
  const requested = input.restore(exam.requested).trim();
  const parts = sentencesIn(quote);
  const own =
    parts.find((part) => foldText(part).includes(foldText(requested))) ??
    (parts.length === 1 ? parts[0] : undefined);
  if (!own) return null;
  const inNote = locateSentence(own, input.sections);
  const located = inNote ?? locateSentence(own, talk);
  if (!located) return null;
  const origin: ExamOrigin | null = inNote
    ? { kind: 'note', section: inNote.section }
    : stretchOf(own, input.transcript);
  if (!origin) return null;
  const why = whyNotToday(located.sentence, own, requested);
  const where = inNote ? input.sections : talk;
  const doubt: ExamDoubt | null =
    why === 'later' || why === 'previous'
      ? why
      : locateQuote(own, where) === null
        ? 'negation'
        : parts.length > 1
          ? 'copied-with-more'
          : exam.mentionedOnly === true
            ? 'mentioned'
            : null;
  if (why !== 'not-asked' && doubt === null) return null;
  const shown =
    origin.kind === 'note'
      ? located.sentence
      : spokenIn(origin, input.transcript);
  return {
    requested,
    quote: located.sentence,
    candidates: exam.candidates,
    origin,
    named: spanIn(shown, requested),
    doubt: why === 'not-asked' ? null : doubt,
    withdrawn: why === 'not-asked',
  };
}

/** AS-103. The exam as the rule believes it, or null. */
function sureExam(
  exam: ReadExam,
  input: {
    sections: readonly { key: string; text: string }[];
    transcript: readonly SpokenSegment[];
    restore: (text: string) => string;
  },
  talk: { key: string; text: string }[],
): BackedExam | null {
  {
    const quote = input.restore(exam.quote).trim();
    const requested = input.restore(exam.requested).trim();
    const inNote = locatedAsking(quote, input.sections, requested);
    const located = inNote ?? locatedAsking(quote, talk, requested);
    if (!located) return null;
    const origin: ExamOrigin | null = inNote
      ? { kind: 'note', section: inNote.section }
      : stretchOf(quote, input.transcript);
    if (!origin) return null;
    const shown =
      origin.kind === 'note'
        ? located.sentence
        : spokenIn(origin, input.transcript);
    return {
      requested,
      quote: located.sentence,
      candidates: exam.candidates,
      origin,
      named: spanIn(shown, requested),
    };
  }
}

/**
 * AS-103 (AS-020). The stretch of the conversation a phrase was said in:
 * from the start of its first segment to the end of its last.
 */
export function stretchOf(
  quote: string,
  transcript: readonly SpokenSegment[],
): ExamOrigin | null {
  const folded = foldText(quote);
  let text = '';
  const bounds: { from: number; to: number; segment: SpokenSegment }[] = [];
  for (const segment of transcript) {
    const plain = foldText(segment.text);
    if (plain === '') continue;
    if (text !== '') text += ' ';
    bounds.push({ from: text.length, to: text.length + plain.length, segment });
    text += plain;
  }
  const at = text.indexOf(folded);
  if (folded === '' || at < 0) return null;
  const end = at + folded.length;
  const touched = bounds.filter((each) => each.from < end && each.to > at);
  if (touched.length === 0) return null;
  return {
    kind: 'transcript',
    fromMs: touched[0]!.segment.startMs,
    toMs: touched[touched.length - 1]!.segment.endMs,
  };
}

/**
 * AS-104. The candidates the model chose by number: only numbers it was
 * offered, each once, at most five, in its order. A number outside the list
 * is an invention and is dropped.
 */
export function offeredCandidates<T>(
  numbers: readonly number[],
  catalogue: readonly T[],
): T[] {
  const seen = new Set<number>();
  const chosen: T[] = [];
  for (const number of numbers) {
    if (!Number.isInteger(number) || seen.has(number)) continue;
    const exam = catalogue[number - 1];
    if (number < 1 || !exam) continue;
    seen.add(number);
    chosen.push(exam);
    if (chosen.length === MOST_CANDIDATES) break;
  }
  return chosen;
}

/**
 * AS-104 (26-10-2026). «Exámenes de sangre: creatinina» is the serum one: an
 * exam of urine is not what was asked for, and is not offered. When nothing
 * else would be left, the candidates stay as they were.
 */
export function ofTheSpecimenSaid<T extends { name: string }>(
  candidates: readonly T[],
  quote: string | null,
): T[] {
  const said = (quote ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // prettier-ignore
  if (!/\b(?:sangre|sericos?|serica)\b/u.test(said) || /\borina\b/u.test(said)) return [...candidates]; // prettier-ignore
  const kept = candidates.filter((each) => !/\borina\b/iu.test(each.name.normalize('NFD').replace(/\p{Diacritic}/gu, ''))); // prettier-ignore
  return kept.length > 0 ? kept : [...candidates];
}

/** AS-106. Why a candidate cannot go to an order now. */
export type CandidateBlock = 'in-order';

export function blockOf(
  candidate: { code: string },
  ordered: ReadonlySet<string>,
): CandidateBlock | null {
  return ordered.has(candidate.code) ? 'in-order' : null;
}

/**
 * AS-107 (clinical review G2, AS-058). What an `order-item` proposal keeps.
 * A sentence of the NOTE is kept, as D1 and D2 keep theirs; one of the
 * CONVERSATION is not — no row outside `transcript_word` holds its text,
 * which the purge deletes (AS-057) and this table never would. It is read
 * back from its stretch when shown (`spokenIn`). Nor is the exam as the
 * model named it: nobody sees it (AS-104, minimisation).
 */
export interface OrderProposal {
  /** The note's sentence; null when it was said in the conversation. */
  quote: string | null;
  origin: ExamOrigin;
  /**
   * AS-115. Where the physician named the exam in the text shown: a place,
   * not words — for the conversation, no text is kept (AS-058).
   */
  named: NamedSpan | null;
  candidates: ExamCandidate[];
  /** The candidates' codes, in order: what AS-022's distance reads. */
  codes: string[];
  /**
   * AS-109 (review M2). The candidates already on a live order of the
   * attention when it was read: the physician ordered them, not the
   * proposal, so they never link to it.
   */
  orderedAtReading: string[];
  /** AS-029. Written by the fake of the demonstration mode, not by a model. */
  demo: boolean;
  /** AS-492. In ámbar, and why; absent or null when sure. */
  doubt?: ExamDoubt | null;
  /** AS-492. Said not to be asked for: seen, never linked. */
  withdrawn?: boolean;
  /** AS-492 (G2). The note's sentence right after, when it makes it ámbar. */
  after?: string | null;
}

/**
 * AS-106, AS-650. The text of the conversation in a stretch, as the
 * transcript holds it now —the lines the stretch overlaps (`overlapping`),
 * so an edge the whole pass moved does not hide it—: empty once the purge
 * took them (AS-057).
 */
export function spokenIn(
  origin: { fromMs: number; toMs: number },
  transcript: readonly SpokenSegment[],
): string {
  return overlapping(origin, transcript)
    .map((each) => each.text.trim())
    .filter((text) => text !== '')
    .join(' ');
}

/**
 * AS-106. Whether a sentence of the note is still said, and still asks: the
 * rule of AS-103, at showing time.
 */
export function stillAsked(
  quote: string,
  sections: readonly { key: string; text: string }[],
): boolean {
  return locatedAsking(quote, sections) !== null;
}

/**
 * AS-492. Whether the sentence of an exam in ámbar, or not asked for, is
 * still in the note: it is shown with it, asked or not.
 */
export function stillSaid(
  quote: string,
  sections: readonly { key: string; text: string }[],
): boolean {
  return locateSentence(quote, sections) !== null;
}
