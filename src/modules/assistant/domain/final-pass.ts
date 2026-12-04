import { BYTES_PER_MS, type AudioFrame } from './listening';
import type { AudioErasureReason } from './listening-audio';

/**
 * ADR-014 E4a (AS-581 to AS-588). The final pass of `clinica-ai` (CAI-036)
 * as rules without a framework: the audio asked for as one run on the
 * clock of the listening, from where the transcript is confirmed.
 */

/** CAI-036. A word as the final pass answers it, on the clock of the listening. */
export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

/**
 * AS-589, AS-672. Who said a word, as kept: the professional by the
 * voiceprint, another voice in the order it first spoke, or `unsure`
 * (`no-se`). The whole pass names them (CAI-063); the final pass keeps its
 * words without (AS-671).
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

/**
 * AS-582. How long a chunk of the kept audio lasts. The final pass is asked
 * with one only once the audio reaches the `nextAtMs` it gave (AS-670).
 */
export const FINAL_PASS_CHUNK_MS = 5_000;
/**
 * AS-582, AS-670. The most audio one request carries: a stretch closes by
 * 90 s (CAI-059), and `clinica-ai` takes up to 180 s (CAI-036); its base64
 * must also fit the 8 MB body it accepts.
 */
export const MAX_REQUEST_MS = 150_000;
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
