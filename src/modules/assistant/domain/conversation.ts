import type { TimedWord, VoicedWord, WordVoice } from './final-pass';
import type { Speaker, SpeakerSource } from './listening';
import { foldText } from './problem-coding';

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
 * AS-592. The words, in order, into turns: a word goes on the turn before
 * when it has the same voice and source and starts less than `TURN_GAP_MS`
 * after the last one ended. An `unsure` word takes the voice of the word next
 * to it —the one before if it is that close; if not, the next one that close;
 * if neither, none— without changing it (D-339 §1).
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
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (word.voice !== 'unsure') {
      placed.push({ word, voice: word.voice, source: word.source });
      continue;
    }
    const before = placed[i - 1];
    if (before && close(before.word, word)) {
      placed.push({ word, voice: before.voice, source: before.source });
      continue;
    }
    placed.push({ word, ...nextVoice(words, i, close) });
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

/**
 * AS-592. The next word that is not `unsure`, reached through `unsure` words
 * each closer than `TURN_GAP_MS` to the one before.
 */
function nextVoice(
  words: readonly TurnWord[],
  i: number,
  close: (before: VoicedWord, after: VoicedWord) => boolean,
): Pick<Placed, 'voice' | 'source'> {
  for (let j = i + 1; j < words.length; j++) {
    if (!close(words[j - 1]!, words[j]!)) break;
    const next = words[j]!;
    if (next.voice !== 'unsure') return { voice: next.voice, source: next.source }; // prettier-ignore
  }
  return { voice: null, source: null };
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
}

/**
 * AS-596. A turn as the readers read it. The voice gives the speaker: the
 * professional's is `PROFESSIONAL`, another voice is `PATIENT`, none is
 * nobody. The `unsure` words of a professional's turn are read apart and as
 * nobody's, so they never count as dictated by the professional (AS-431,
 * D-339 §1).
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
  });
  if (speaker !== 'PROFESSIONAL' || turn.unsure.length === 0) {
    return [whole(turn.text, turn.startMs, turn.endMs, speaker)];
  }
  const lines: ConversationLine[] = [];
  let at = 0;
  let atMs = turn.startMs;
  for (const span of turn.unsure) {
    const said = turn.text.slice(at, span.from).trim();
    if (said !== '') lines.push(whole(said, atMs, span.startMs, speaker));
    lines.push(whole(turn.text.slice(span.from, span.to), span.startMs, span.endMs, null)); // prettier-ignore
    at = span.to;
    atMs = span.endMs;
  }
  const rest = turn.text.slice(at).trim();
  if (rest !== '') lines.push(whole(rest, atMs, turn.endMs, speaker));
  return lines;
}

/**
 * AS-596. What a live line says that the definitive words heard during it do
 * not: the words of its start that the confirmed ones end with —compared
 * without case, accents nor punctuation— are taken off, so a line across the
 * edge does not say them twice. Written otherwise by the recogniser, nothing
 * is taken off: read twice, the rules leave the sign unclear, never two
 * values. `null` when nothing is left.
 */
export function liveTail(
  line: { startMs: number; endMs: number; text: string },
  confirmed: readonly TimedWord[],
): string | null {
  const heard = confirmed
    .filter((w) => w.endMs > line.startMs && w.startMs < line.endMs)
    .map((w) => bare(w.text))
    .filter((w) => w !== '');
  const raw = line.text.split(/\s+/u).filter((w) => w !== '');
  const said = raw.map(bare);
  for (let k = Math.min(heard.length, said.length); k > 0; k--) {
    const end = heard.slice(heard.length - k);
    if (end.every((w, i) => w === said[i])) {
      const rest = raw.slice(k).join(' ');
      return rest === '' ? null : rest;
    }
  }
  return line.text;
}

function bare(text: string): string {
  return foldText(text).replace(/[^\p{L}\p{N}]+/gu, '');
}
