import type { TimedWord, VoicedWord, WordVoice } from './final-pass';
import type { Speaker, SpeakerSource } from './listening';
import { foldText } from './problem-coding';
import { spokenNumberRuns } from './vitals-dictation';

/**
 * ADR-014 capa D (AS-592, AS-596). The turns of a listening, derived from the
 * words the final pass confirmed with who said them, and the one conversation
 * every reader reads: those turns, and after them what is still live.
 */

/**
 * AS-592. A silence this long closes a turn even with the same voice: the
 * bench's (ADR-014 §4, capa D).
 */
export const TURN_GAP_MS = 1_200;

/** AS-593. The voice of a turn: never `unsure` (D-339 §1). */
export type TurnVoice = Exclude<WordVoice, 'unsure'>;

/** AS-592. A kept word as the turns read it. */
export interface TurnWord extends VoicedWord {
  /** AS-594. `PROFESSIONAL` once set by hand; null without a voice. */
  source: SpeakerSource | null;
  /** AS-594. Its place in the order of the listening. */
  seq: number;
}

/** AS-592. Where the voice was not clear, inside a turn's text. */
export interface UnsureSpan {
  startMs: number;
  endMs: number;
  /** Index of its first character in the turn's text. */
  from: number;
  /** Index after its last character. */
  to: number;
}

export interface Turn {
  order: number;
  voice: TurnVoice | null;
  /** AS-596. `PROFESSIONAL` when its voice was set by hand (AS-594). */
  source: SpeakerSource | null;
  startMs: number;
  endMs: number;
  text: string;
  unsure: UnsureSpan[];
  /** AS-594. The words it is made of, by their place in the order. */
  seqs: number[];
}

interface Placed {
  word: TurnWord;
  voice: TurnVoice | null;
  source: SpeakerSource | null;
}

/**
 * AS-592 (D-351 §1). More `unsure` words in a row than this are a turn
 * without a voice of their own: so many are not the first or last word of
 * a turn (what layer C leaves in doubt, ADR-014 E3) but a voice it did not
 * know, and in a neighbour's turn they would be that person's words.
 */
export const UNSURE_JOIN_WORDS = 3;

/**
 * AS-592. The words, in order, into turns: a word goes on the turn before
 * when it has the same voice and source and starts less than `TURN_GAP_MS`
 * after the last one ended. `unsure` words in a row go inside the turn next
 * to them without changing its voice —the one before, or the one after,
 * whichever is that close; both, when they are of the same voice— and are a
 * turn without a voice when the two sides are of different voices, when
 * neither is close, or when they are more than `UNSURE_JOIN_WORDS`: a word in
 * doubt never passes one person's words to another (D-351 §1).
 */
export function turnsOf(
  words: readonly TurnWord[],
  cuts: readonly number[] = [],
): Turn[] {
  // AS-592. `other-N` before and after a cut are not the same person.
  const close = (before: VoicedWord, after: VoicedWord) =>
    near(before, after) &&
    !cuts.some((cut) => before.startMs < cut && cut <= after.startMs);
  const placed: Placed[] = [];
  for (let i = 0; i < words.length;) {
    const word = words[i]!;
    if (word.voice !== 'unsure') {
      placed.push({ word, voice: word.voice, source: word.source });
      i++;
      continue;
    }
    let end = i + 1;
    while (end < words.length && words[end]!.voice === 'unsure' && close(words[end - 1]!, words[end]!)) end++; // prettier-ignore
    const before = i > 0 && close(words[i - 1]!, word) ? placed[i - 1] : undefined; // prettier-ignore
    const next = words[end];
    const after = next && next.voice !== 'unsure' && close(words[end - 1]!, next) ? { voice: next.voice, source: next.source } : undefined; // prettier-ignore
    const sides = [before, after].filter((side) => side !== undefined);
    const agree = sides.length > 0 && sides.every((side) => side.voice === sides[0]!.voice && side.source === sides[0]!.source); // prettier-ignore
    const into = agree && end - i <= UNSURE_JOIN_WORDS ? { voice: sides[0]!.voice, source: sides[0]!.source } : { voice: null, source: null }; // prettier-ignore
    for (; i < end; i++) placed.push({ word: words[i]!, ...into });
  }

  const turns: Turn[] = [];
  let previous: Placed | undefined;
  for (const at of placed) {
    const turn = turns.at(-1);
    const same =
      turn !== undefined &&
      previous !== undefined &&
      at.voice === turn.voice &&
      at.source === turn.source &&
      close(previous.word, at.word);
    if (same) extend(turn, at);
    else turns.push(open(turns.length, at));
    previous = at;
  }
  return turns;
}

function near(before: VoicedWord, after: VoicedWord): boolean {
  return after.startMs - before.endMs < TURN_GAP_MS;
}

function open(order: number, at: Placed): Turn {
  const turn: Turn = {
    order,
    voice: at.voice,
    source: at.source,
    startMs: at.word.startMs,
    endMs: at.word.endMs,
    text: '',
    unsure: [],
    seqs: [],
  };
  extend(turn, at);
  return turn;
}

function extend(turn: Turn, at: Placed): void {
  const from = turn.text === '' ? 0 : turn.text.length + 1;
  turn.text = turn.text === '' ? at.word.text : `${turn.text} ${at.word.text}`;
  turn.endMs = Math.max(turn.endMs, at.word.endMs);
  turn.seqs.push(at.word.seq);
  if (at.word.voice !== 'unsure') return;
  const to = from + at.word.text.length;
  const last = turn.unsure.at(-1);
  // Seguidas, en un solo tramo: the last span ends at the word before.
  if (last && last.to === from - 1) {
    last.to = to;
    last.endMs = at.word.endMs;
  } else {
    turn.unsure.push({ startMs: at.word.startMs, endMs: at.word.endMs, from, to }); // prettier-ignore
  }
}

/**
 * AS-596 (D-343 §1, recomendación, provisional). The longest silence of one
 * voice a reader reads across: the time of taking a sign. Longer, what comes
 * after is another sentence —«Le tomo la presión» … «80 kilos» is never a
 * systolic of 80—.
 */
export const READER_JOIN_GAP_MS = 30_000;

/**
 * AS-596. The turns as the readers read them: two in a row of the same voice
 * and source —a voice, never none— are one, when they are less than
 * `READER_JOIN_GAP_MS` apart and no cut of voices (AS-592) nor a stretch the
 * pass could not hear (AS-587) falls between them. A pause
 * of the same person (taking the pressure) closes a turn for the screen, but
 * never cuts a sentence for a reader: «presión» | «150 con 100» is read
 * «presión 150 con 100». The screen keeps the turns as they are.
 */
export function readerTurnsOf(
  turns: readonly Turn[],
  cuts: readonly number[] = [],
  unheard: readonly { fromMs: number; toMs: number }[] = [],
): Turn[] {
  const joined: Turn[] = [];
  for (const turn of turns) {
    const last = joined.at(-1);
    const apart =
      last === undefined ||
      turn.voice === null ||
      turn.voice !== last.voice ||
      turn.source !== last.source ||
      turn.startMs - last.endMs >= READER_JOIN_GAP_MS ||
      cuts.some((cut) => last.startMs < cut && cut <= turn.startMs) ||
      unheard.some((u) => u.fromMs < turn.startMs && last.endMs < u.toMs);
    if (apart) {
      joined.push({ ...turn, unsure: [...turn.unsure], seqs: [...turn.seqs] });
      continue;
    }
    const shift = last.text.length + 1;
    last.text = `${last.text} ${turn.text}`;
    last.endMs = Math.max(last.endMs, turn.endMs);
    last.unsure.push(...turn.unsure.map((span) => ({ ...span, from: span.from + shift, to: span.to + shift }))); // prettier-ignore
    last.seqs.push(...turn.seqs);
  }
  return joined.map((turn, order) => ({ ...turn, order }));
}

/**
 * AS-596 (D-343 §1). Whether the live line read right after the last confirmed
 * turn goes on it —«temperatura» confirmed, «36.5» still live—: a turn of the
 * professional and a line the live label gives the professional, with no pause
 * of `READER_JOIN_GAP_MS`, cut of voices nor stretch the pass could not hear
 * between them. It stays a live line —who said it is still the model's to
 * say, never the turn's voice (AS-431)—; only the readers read the turn's last
 * piece as the start of its sentence, even when that piece is `unsure`.
 * `atMs` is where the line is read from: the edge, for one across it, so a
 * cut between its start and the edge counts. A cut inside the turn cannot
 * be (turns are split at cuts): counting from its start only errs apart.
 */
export function goesOnTurn(
  turn: Turn,
  line: { atMs: number; endMs: number; speaker: Speaker | null },
  cuts: readonly number[] = [],
  unheard: readonly { fromMs: number; toMs: number }[] = [],
): boolean {
  return (
    turn.voice === 'professional' &&
    line.speaker === 'PROFESSIONAL' &&
    line.atMs - turn.endMs < READER_JOIN_GAP_MS &&
    !cuts.some((cut) => turn.startMs < cut && cut <= line.atMs) &&
    !unheard.some((u) => u.fromMs < line.endMs && turn.endMs < u.toMs)
  );
}

/** AS-596. A line of the one conversation, as every reader reads it. */
export interface ConversationLine {
  startMs: number;
  endMs: number;
  text: string;
  speaker: Speaker | null;
  speakerSource: SpeakerSource | null;
  /**
   * AS-596. Made of definitive words: the line before it is not part of its
   * sentence (no look-back of AS-247).
   */
  definitive: true;
  /** AS-596. The start of its turn: the pieces of one turn share it. */
  turnStartMs: number;
  /** AS-596 (D-339 §1). Its words' voice was not clear. */
  unsure?: true;
}

/**
 * AS-596. A turn as the readers read it. The voice gives the speaker: the
 * professional's is `PROFESSIONAL`, another voice is `PATIENT`, none is
 * nobody. The `unsure` words of a turn with a voice are read apart and as
 * nobody's, so they never count as dictated by the professional (AS-431,
 * D-339 §1) nor as said by the patient (AS-607, D-351 §1).
 */
export function linesOfTurn(turn: Turn): ConversationLine[] {
  const speaker: Speaker | null =
    turn.voice === null
      ? null
      : turn.voice === 'professional'
        ? 'PROFESSIONAL'
        : 'PATIENT';
  const whole = (
    text: string,
    startMs: number,
    endMs: number,
    who: Speaker | null,
  ): ConversationLine => ({
    // prettier-ignore
    startMs,
    endMs,
    text,
    speaker: who,
    speakerSource: who === null ? null : turn.source,
    definitive: true,
    turnStartMs: turn.startMs,
  });
  if (speaker === null || turn.unsure.length === 0) {
    const line = whole(turn.text, turn.startMs, turn.endMs, speaker);
    // A turn of nothing but «no-se» words, with nobody close to it.
    const allUnsure = turn.unsure.length === 1 && turn.unsure[0]!.from === 0 && turn.unsure[0]!.to === turn.text.length; // prettier-ignore
    return [speaker === null && allUnsure ? { ...line, unsure: true } : line];
  }
  const lines: ConversationLine[] = [];
  let at = 0;
  let atMs = turn.startMs;
  for (const span of turn.unsure) {
    const said = turn.text.slice(at, span.from).trim();
    if (said !== '') lines.push(whole(said, atMs, span.startMs, speaker));
    lines.push({ ...whole(turn.text.slice(span.from, span.to), span.startMs, span.endMs, null), unsure: true }); // prettier-ignore
    at = span.to;
    atMs = span.endMs;
  }
  const rest = turn.text.slice(at).trim();
  if (rest !== '') lines.push(whole(rest, atMs, turn.endMs, speaker));
  return lines;
}

/** A live line's word, placed on its clock by where its letters fall. */
interface PlacedToken {
  text: string;
  atMs: number;
}

function placed(line: {
  startMs: number;
  endMs: number;
  text: string;
}): PlacedToken[] {
  // prettier-ignore
  const span = line.endMs - line.startMs;
  const length = Math.max(line.text.length, 1);
  return [...line.text.matchAll(/\S+/gu)].map((t) => ({
    text: t[0],
    atMs: line.startMs + (span * t.index) / length,
  }));
}

/** AS-596. How near a confirmed word a live one is taken for the same. */
const SAME_WORD_MS = 1_500;

/** Words that join the numbers of one reading: «setenta y cinco», «140 sobre 90». */
const NUMBER_JOINS = new Set(['y', 'e', 'sobre', 'punto', 'coma', 'con', 'entre', '/']); // prettier-ignore

function numeric(token: string): boolean {
  const word = bare(token);
  return /\d/u.test(token) || NUMBER_JOINS.has(word) || spokenNumberRuns(word).length > 0; // prettier-ignore
}

/**
 * AS-596. A cut never falls inside a number said: it moves back to where the
 * number began («setenta y cinco» is never read «y cinco»), so what is read
 * twice is the whole number —a doubt at worst—, never part of it.
 */
function backToNumberStart(
  tokens: readonly PlacedToken[],
  from: number,
): number {
  // prettier-ignore
  let at = from;
  while (at > 0 && at < tokens.length && numeric(tokens[at]!.text) && numeric(tokens[at - 1]!.text)) at -= 1; // prettier-ignore
  return at;
}

/**
 * AS-596. What a live line across the edge says that the definitive words do
 * not. First by its words: those of its start that the confirmed ones end with
 * —compared without case, accents nor punctuation— go. Written otherwise by
 * the recogniser (a number in figures here, in words there), by its clock:
 * each of its words is placed where its letters fall in the line, the ones
 * before the edge go, and the cut moves back to the start of a number it
 * would split. `null` when nothing is left.
 */
export function liveTail(
  line: { startMs: number; endMs: number; text: string },
  confirmed: readonly TimedWord[],
  edgeMs: number,
): string | null {
  const heard = confirmed
    .filter((w) => w.endMs > line.startMs && w.startMs < line.endMs)
    .map((w) => bare(w.text))
    .filter((w) => w !== '');
  const tokens = placed(line);
  const said = tokens.map((t) => bare(t.text));
  let from = -1;
  for (let k = Math.min(heard.length, said.length); k > 0 && from < 0; k--) {
    const end = heard.slice(heard.length - k);
    if (end.every((w, i) => w === said[i])) from = k;
  }
  if (from < 0) {
    from = tokens.findIndex((t) => t.atMs >= edgeMs);
    if (from < 0) return null;
    from = backToNumberStart(tokens, from);
  }
  const rest = tokens
    .slice(from)
    .map((t) => t.text)
    .join(' ');
  return rest === '' ? null : rest;
}

/**
 * AS-587, AS-596. What a live line says inside the stretches the final pass
 * could not hear again (audio missing, refused): its words placed there by
 * their clock, each number whole. `null` when none is.
 */
export function liveWithin(
  line: { startMs: number; endMs: number; text: string },
  unheard: readonly { fromMs: number; toMs: number }[],
  confirmed: readonly TimedWord[] = [],
): string | null {
  const tokens = placed(line);
  // A word the confirmed ones already say beside it is theirs: the clock of
  // the letters is only an estimate.
  const theirs = (t: PlacedToken) => confirmed.some((w) => bare(w.text) === bare(t.text) && Math.abs(w.startMs - t.atMs) < SAME_WORD_MS); // prettier-ignore
  const inside = tokens.map((t) => !theirs(t) && unheard.some((u) => u.fromMs <= t.atMs && t.atMs < u.toMs)); // prettier-ignore
  // Each number whole: a word of a number inside takes the rest of it.
  for (let at = 0; at < tokens.length; at++) {
    if (!inside[at] || !numeric(tokens[at]!.text)) continue;
    for (let b = at - 1; b >= 0 && numeric(tokens[b]!.text) && !theirs(tokens[b]!); b--) inside[b] = true; // prettier-ignore
    for (let f = at + 1; f < tokens.length && numeric(tokens[f]!.text) && !theirs(tokens[f]!); f++) inside[f] = true; // prettier-ignore
  }
  const kept = tokens.filter((_, at) => inside[at]).map((t) => t.text);
  return kept.length === 0 ? null : kept.join(' ');
}

function bare(text: string): string {
  return foldText(text).replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * AS-594. `PROFESSIONAL` is the professional's voice; `PATIENT` keeps another
 * voice the turn had, and is the first other voice —in a consultation, almost
 * always the patient— on a turn of the professional or of nobody.
 */
export function voiceByHand(
  voice: TurnVoice | null,
  speaker: Speaker,
): WordVoice {
  if (speaker === 'PROFESSIONAL') return 'professional';
  return voice === null || voice === 'professional' ? 'other-1' : voice;
}
