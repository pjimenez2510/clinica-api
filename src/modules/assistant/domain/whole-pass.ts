import type {
  FinalPassMissing,
  FinalPassPhase,
  TimedWord,
  VoicedWord,
  WordVoice,
} from './final-pass';
import type { SettledSource } from '../../../shared/listening/transcript';
// The contract of the listening (A11, third cut): re-exported where it was.
export type { SettledSource } from '../../../shared/listening/transcript';

/**
 * AS-634 to AS-638, AS-672, AS-673 (D-413, D-423 B, ADR-014 §10). The voices
 * of a run named over its whole audio (C6, `clinica-ai`'s CAI-063) as rules
 * without a framework: the words are the final pass's, and stay as they are.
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
  /**
   * AS-652, retired by AS-672: the whole pass no longer transcribes. Still a
   * value the base takes, so a run failed so before reads as it was.
   */
  | 'too-thin';

/** AS-634. The run a whole pass is about, on the clock of the listening. */
export interface WholeRun {
  state: WholeState;
  reason: WholeReason | null;
  fromMs: number;
  untilMs: number;
}

/** CAI-063. A word as `clinica-ai` answers it, on the clock of the audio sent. */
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
 * AS-672. The run's words with the voices the answer gave them, or `null`
 * when the answer is not exactly those words —the same number, text, start
 * and end, on the clock of the audio sent (`fromMs`), in the same order—,
 * each with a voice that is one (CAI-063). Only the voices change.
 */
export function namedWordsOf(
  sent: readonly TimedWord[],
  answer: readonly WholeWord[],
  fromMs: number,
): VoicedWord[] | null {
  if (answer.length !== sent.length) return null;
  const out: VoicedWord[] = [];
  for (const [i, word] of sent.entries()) {
    const named = answer[i]!;
    const voice = VOICES[named.voice];
    if (
      voice === undefined ||
      named.text !== word.text ||
      named.startMs !== word.startMs - fromMs ||
      named.endMs !== word.endMs - fromMs
    ) {
      return null;
    }
    out.push({ text: word.text, startMs: word.startMs, endMs: word.endMs, voice }); // prettier-ignore
  }
  return out;
}

/**
 * AS-673. Whether who said each word is known, as the screen is told:
 * `pending` while the run may still change —listening, its closing pass
 * owed, its whole pass being made—; `available` once that pass named them;
 * `unavailable` when the run ended without it.
 */
export type VoicesShown = 'pending' | 'available' | 'unavailable';

export function voicesShownOf(
  progress: {
    phase: FinalPassPhase;
    whole?: Pick<WholeRun, 'state'> | null;
  } | null,
  listeningOpen: boolean,
): VoicesShown {
  if (listeningOpen) return 'pending';
  if (progress === null) return 'unavailable';
  if (progress.phase !== 'DONE') return 'pending';
  switch (progress.whole?.state) {
    case 'PREPARING':
      return 'pending';
    case 'READY':
      return 'available';
    default:
      return 'unavailable';
  }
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

/** AS-646. The run may no longer be heard: nothing is proposed from it. */
const HEARD_NO_MORE: readonly FinalPassMissing[] = [
  'attention-closed',
  'authorization-revoked',
  'assistant-off',
  'listening-discarded',
];

/** AS-646, AS-672. C6 could not name them, but the run stands: its words without voices. */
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
  /** AS-646. Of the last run only; absent, `missing` is taken. */
  runMissing?: FinalPassMissing | null;
  whole?: Pick<WholeRun, 'state' | 'reason'> | null;
}): SettledSource | null {
  if (progress.phase !== 'DONE') return null;
  const whole = progress.whole ?? null;
  if (whole === null) {
    const missing = progress.runMissing === undefined ? progress.missing : progress.runMissing; // prettier-ignore
    const heardNoMore = missing !== null && HEARD_NO_MORE.includes(missing);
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
 * AS-648. How long a stopped listening's closing pass is waited for: past it
 * —clinica-ai down, the pass retried every 5 minutes— a reading by hand reads
 * the words already confirmed, as before (code review I1). C6 has its own
 * limit (`wholeTimeoutMs`) and is waited for while it is being made.
 */
export const SETTLING_GIVES_UP_AFTER_MS = 120_000;

/**
 * AS-648. Whether the transcript may still change: listening or paused; the
 * stop not yet taken by its closing pass —the earlier run's state says
 * nothing of this one (clinical review I3)—, or that pass in course, for
 * `SETTLING_GIVES_UP_AFTER_MS` after the stop; or C6 being made.
 */
export function settlingOf(
  progress: {
    phase: FinalPassPhase;
    heardUntilMs: number;
    whole?: Pick<WholeRun, 'state'> | null;
  } | null,
  session: { state: string; offsetMs: number; updatedAt: Date } | null,
  now: Date,
): boolean {
  if (session && session.state !== 'STOPPED') return true;
  if (progress?.whole?.state === 'PREPARING') return true;
  if (!session) return progress !== null && progress.phase !== 'DONE';
  const owed =
    progress === null
      ? session.offsetMs > 0
      : progress.phase !== 'DONE' || session.offsetMs > progress.heardUntilMs;
  return (
    owed &&
    now.getTime() - session.updatedAt.getTime() < SETTLING_GIVES_UP_AFTER_MS
  );
}
