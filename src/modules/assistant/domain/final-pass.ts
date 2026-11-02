import { BYTES_PER_MS, type AudioFrame } from './listening';
import type { AudioErasureReason } from './listening-audio';

/**
 * ADR-014 E4a (AS-581 to AS-588). The final pass of `clinica-ai` (CAI-036)
 * as rules without a framework: what goes back to it, and the audio asked
 * for as one run on the clock of the listening.
 */

/** CAI-036. A word as the final pass answers it, on the clock of the listening. */
export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

/**
 * AS-589. Who said a word, as kept: the professional by the voiceprint,
 * another voice in the order it first spoke, or `unsure` (layer C's
 * `no-se`).
 */
export const WORD_VOICES = [
  'professional',
  'other-1',
  'other-2',
  'other-3',
  'other-4',
  'unsure',
] as const;
export type WordVoice = (typeof WORD_VOICES)[number];

/** AS-589. A confirmed word with who said it; null: nobody is said to. */
export interface VoicedWord extends TimedWord {
  voice: WordVoice | null;
}

/** AS-590. A word answered before whose voice changed, by its times. */
export interface VoiceChange {
  startMs: number;
  endMs: number;
  voice: WordVoice;
}

/**
 * AS-590, AS-593. What layer C said of the voices: whether it gave them, and
 * from where on the clock of the listening they count.
 */
export interface VoicesHeard {
  available: boolean;
  fromMs: number;
}

/**
 * AS-582. How often the final pass is asked, in audio: the chunks last this
 * much, and CAI-041 measured the pass called every 5 s of audio.
 */
export const FINAL_PASS_CHUNK_MS = 5_000;
/**
 * AS-582. The most audio one request carries. `clinica-ai` takes up to 180 s
 * (CAI-036); its base64 must also fit the 8 MB body it accepts.
 */
export const MAX_REQUEST_MS = 150_000;
/** AS-582. Of the confirmed text, what goes back as `context` (the bench's). */
export const CONTEXT_WORDS = 200;
/** AS-582. The last confirmed words that go back with their times (the bench's). */
export const LAST_WORDS = 8;
/**
 * AS-587. A hole the request carries as silence: what AS-049 lets a frame
 * start ahead of the clock. Longer, the audio is missing.
 */
export const SILENT_GAP_MS = 2_000;

/** OPEN: listening. CLOSING: stopped, the closing pass owed. DONE: nothing owed. */
export type FinalPassPhase = 'OPEN' | 'CLOSING' | 'DONE';

/** AS-586, AS-587. Why part of the definitive transcript could not be heard again. */
export type FinalPassMissing =
  | 'audio-missing'
  | 'final-pass-refused'
  | 'authorization-revoked'
  | 'attention-closed'
  | 'assistant-off'
  /** AS-588. Discarded before all that was heard before the run was confirmed. */
  | 'listening-discarded';

/** AS-582. The confirmed text that goes back as `context`. */
export function contextOf(words: readonly TimedWord[]): string {
  return words
    .slice(-CONTEXT_WORDS)
    .map((word) => word.text)
    .join(' ');
}

/** AS-582. The last confirmed words, exactly as they were answered. */
export function lastWordsOf(words: readonly TimedWord[]): TimedWord[] {
  return words.slice(-LAST_WORDS);
}

/** AS-587. The audio of a request, and the hole that stopped it, if any. */
export interface ContinuousAudio {
  fromMs: number;
  toMs: number;
  pcm: Buffer;
  /** Where the audio is missing, from `toMs` to where it comes back. */
  gap: { fromMs: number; toMs: number } | null;
}

/**
 * AS-582, AS-587. The frames read for `[fromMs, untilMs)`, in order of
 * start, as one run from `fromMs`: holes of up to `SILENT_GAP_MS` become
 * silence, and the first longer one ends the run.
 */
export function continuousAudio(
  frames: readonly AudioFrame[],
  fromMs: number,
  untilMs: number,
): ContinuousAudio {
  const parts: Buffer[] = [];
  let at = fromMs;
  for (const frame of frames) {
    const endMs = frame.offsetMs + frame.pcm.length / BYTES_PER_MS;
    if (endMs <= at) continue;
    if (frame.offsetMs - at > SILENT_GAP_MS) {
      return { fromMs, toMs: at, pcm: Buffer.concat(parts), gap: { fromMs: at, toMs: frame.offsetMs } }; // prettier-ignore
    }
    if (frame.offsetMs > at) {
      parts.push(Buffer.alloc((frame.offsetMs - at) * BYTES_PER_MS));
      at = frame.offsetMs;
    }
    parts.push(frame.pcm.subarray((at - frame.offsetMs) * BYTES_PER_MS));
    at = Math.round(endMs);
  }
  if (untilMs - at > SILENT_GAP_MS) {
    return { fromMs, toMs: at, pcm: Buffer.concat(parts), gap: { fromMs: at, toMs: untilMs } }; // prettier-ignore
  }
  if (untilMs > at) parts.push(Buffer.alloc((untilMs - at) * BYTES_PER_MS));
  return {
    fromMs,
    toMs: Math.max(at, untilMs),
    pcm: Buffer.concat(parts),
    gap: null,
  };
}

/**
 * AS-587. What a listening closed for this reason leaves unheard: nothing
 * for a stop (its closing pass hears it) or a discarded run (it is
 * forgotten).
 */
export function missingOfErasure(
  reason: AudioErasureReason,
): FinalPassMissing | null {
  switch (reason) {
    case 'authorization-revoked':
    case 'assistant-off':
    case 'attention-closed':
      return reason;
    default:
      return null;
  }
}
