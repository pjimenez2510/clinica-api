import type {
  FinalPassMissing,
  FinalPassPhase,
  VoicedWord,
  WordVoice,
} from './final-pass';

/**
 * AS-634 to AS-638 (D-413, ADR-014 §10). The definitive transcript over the
 * whole audio of a run (C6, `clinica-ai`'s CAI-053) as rules without a
 * framework.
 */

/** AS-634. Asked, its audio kept; replaced; or the final pass's words stay. */
export type WholeState = 'PREPARING' | 'READY' | 'FAILED';

/** AS-636. Why the whole pass of a run did not replace its words. */
export type WholeReason =
  | 'service-unavailable'
  | 'attention-closed'
  | 'revoked'
  | 'assistant-off'
  | 'listening-resumed'
  | 'audio-missing'
  /** AS-652. It answered with less than half the run's words. */
  | 'too-thin';

/** AS-634. The run a whole pass is about, on the clock of the listening. */
export interface WholeRun {
  state: WholeState;
  reason: WholeReason | null;
  fromMs: number;
  untilMs: number;
}

/** CAI-053. A word as `clinica-ai` answers it, on the clock of the audio sent. */
export interface WholeWord {
  text: string;
  startMs: number;
  endMs: number;
  voice: string;
}

/**
 * AS-634. How long a whole pass may take: 120 s and 0.3 s per second of
 * audio (measured 58.6 s for 15 min, inv/voz-audio-completo: 0.065 s/s).
 */
export function wholeTimeoutMs(audioMs: number): number {
  return 120_000 + Math.ceil(0.3 * audioMs);
}

const VOICES: Record<string, WordVoice> = {
  profesional: 'professional',
  'otra-1': 'other-1',
  'otra-2': 'other-2',
  'otra-3': 'other-3',
  'otra-4': 'other-4',
  'no-se': 'unsure',
};

/**
 * AS-635, AS-636. The words of an answer on the clock of the listening, or
 * `null` when the answer is out of contract: backwards, outside the audio
 * sent, without text or with a voice that is not one (CAI-053).
 */
export function wholeWordsOf(
  words: readonly WholeWord[],
  fromMs: number,
  audioMs: number,
): VoicedWord[] | null {
  const out: VoicedWord[] = [];
  let previous = 0;
  for (const word of words) {
    const voice = VOICES[word.voice];
    const text = word.text.trim();
    if (
      voice === undefined ||
      text.length === 0 ||
      text.length > 200 ||
      !Number.isInteger(word.startMs) ||
      !Number.isInteger(word.endMs) ||
      word.startMs < previous ||
      word.endMs < word.startMs ||
      word.endMs > audioMs
    ) {
      return null;
    }
    previous = word.startMs;
    out.push({
      text,
      startMs: fromMs + word.startMs,
      endMs: fromMs + word.endMs,
      voice,
    });
  }
  return out;
}

/**
 * AS-635, AS-636. An answer that kept less than half the words the final
 * pass heard over the run lost something (voice detection, a dropped
 * repetition, a cut tail): it replaces nothing, the run's words stay.
 */
export function tooThin(answered: number, heard: number): boolean {
  return heard > 0 && answered * 2 < heard;
}

/** AS-636. A listening that may no longer be heard, as the whole pass says it. */
export function wholeReasonOf(missing: FinalPassMissing): WholeReason {
  switch (missing) {
    case 'authorization-revoked':
      return 'revoked';
    case 'attention-closed':
    case 'assistant-off':
    case 'audio-missing':
      return missing;
    default:
      return 'service-unavailable';
  }
}

/** AS-646. Which transcript a settled run is: C6's, or the final pass's. */
export type SettledSource = 'whole' | 'listening';

/** AS-646. The run may no longer be heard: nothing is proposed from it. */
const HEARD_NO_MORE: readonly FinalPassMissing[] = [
  'attention-closed',
  'authorization-revoked',
  'assistant-off',
  'listening-discarded',
];

/** AS-646, AS-652. C6 could not make it, but the run stands: its words are the final pass's. */
const STANDS_WITHOUT_WHOLE: readonly WholeReason[] = [
  'service-unavailable',
  'too-thin',
  'audio-missing',
];

/**
 * AS-646. Whether the transcript of the last run is settled —nothing will
 * change it any more—, and which one it is: its closing pass kept with C6
 * not asked, C6 ready, or C6 failed because the service could not make it.
 * A run that may no longer be heard (the attention closed, the
 * authorization went, the assistant went off, another run began) is never
 * settled: nothing is proposed from it.
 */
export function settledOf(progress: {
  phase: FinalPassPhase;
  missing: FinalPassMissing | null;
  whole?: Pick<WholeRun, 'state' | 'reason'> | null;
}): SettledSource | null {
  if (progress.phase !== 'DONE') return null;
  const whole = progress.whole ?? null;
  if (whole === null) {
    const heardNoMore = progress.missing !== null && HEARD_NO_MORE.includes(progress.missing); // prettier-ignore
    return heardNoMore ? null : 'listening';
  }
  switch (whole.state) {
    case 'READY':
      return 'whole';
    case 'FAILED':
      return whole.reason !== null && STANDS_WITHOUT_WHOLE.includes(whole.reason) ? 'listening' : null; // prettier-ignore
    default:
      return null;
  }
}

/**
 * AS-648. The last run's transcript may still change: its closing pass is
 * owed or in course, or C6 is being made. A run ended without them (discarded,
 * cut) is not waited for.
 */
export function stillSettling(progress: {
  phase: FinalPassPhase;
  whole?: Pick<WholeRun, 'state'> | null;
}): boolean {
  return progress.phase !== 'DONE' || progress.whole?.state === 'PREPARING';
}
