/**
 * The contract of the listening (audit A11, third cut): what a reader of a
 * conversation and the listening itself say alike — who spoke, the words with
 * their voice, the lines a reader reads and the stretches nobody heard.
 * Types and constants only; moved without touching them. Each reader
 * imports them from here.
 */

/**
 * AS-241 (B3). Whose conversation a listening hears: the consultation's
 * professional's, or the preparation's. Each has its own state and lines.
 */
export type ListeningScope = 'CONSULTATION' | 'PREPARATION';

/**
 * AS-315 (E17). Who said a line, when the professional's voiceprint was on:
 * the voice nearer it is the professional's, the other the patient's.
 */
export type Speaker = 'PROFESSIONAL' | 'PATIENT';

/**
 * AS-316, AS-317. Who said who said it: the voice model, which may correct
 * itself once it heard more, or the professional by hand, which it never
 * touches again.
 */
export type SpeakerSource = 'MODEL' | 'PROFESSIONAL';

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

/** AS-646. Which transcript a settled run is: C6's, or the final pass's. */
export type SettledSource = 'whole' | 'listening';

/** AS-593, AS-661. A stretch the pass jumped without hearing it. */
export interface UnheardStretch {
  startMs: number;
  endMs: number;
}

/** AS-529. An account as the transcript names it. */
export interface PersonName {
  firstName: string;
  lastName: string;
}

export interface TranscriptLine {
  startMs: number;
  endMs: number;
  text: string;
  /** AS-315. Null, or absent, on a line heard without the voiceprint. */
  speaker?: Speaker | null;
  speakerSource?: SpeakerSource | null;
  /** AS-529. Who was listening when it was heard; null on older lines. */
  heardBy?: PersonName | null;
  /**
   * AS-596. A turn of the definitive transcript: its sentence is whole, and
   * the line before is not read with it (no look-back of AS-247).
   */
  definitive?: true;
  /**
   * AS-596. The start of the turn it is a piece of: the turn's own lines and,
   * while the pass runs, the professional's live line right after it.
   */
  turnStartMs?: number;
}
