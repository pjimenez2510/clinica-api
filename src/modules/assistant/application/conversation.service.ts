import { TranscriptSignedError } from '../domain/assistant.errors';
import {
  TURN_GAP_MS,
  linesOfTurn,
  liveTail,
  turnsOf,
  type Turn,
  type TurnVoice,
} from '../domain/conversation';
import type { FinalPassMissing, WordVoice } from '../domain/final-pass';
import type { ListeningScope, Speaker } from '../domain/listening';

import type {
  FinalPassProgress,
  FinalPassStore,
  FinalState,
} from './final-pass.port';
import { finalStateOf } from './final-pass.service';
import type { ListeningStore, TranscriptLine } from './listening.store';

/**
 * AS-596. What every reader of a listening reads: `transcript` as the store
 * gives it, or —with `ASSISTANT_FINAL_TURNS_READING`— the one conversation.
 * The readers take this, never the store (one function, not one per reader).
 */
export interface ListeningConversation {
  transcript(encounterId: string): Promise<TranscriptLine[]>;
}

export const LISTENING_CONVERSATION = Symbol('LISTENING_CONVERSATION');
export const PREPARATION_LISTENING_CONVERSATION = Symbol(
  'PREPARATION_LISTENING_CONVERSATION',
);

/** AS-593. Why the definitive transcript is incomplete, as the screen is told. */
export type FinalReason =
  'audio-missing' | 'service-unavailable' | 'attention-closed' | 'revoked';

/** AS-593. The contract `final` (`planes/feat-conversacion-definitiva-api.md` §3). */
export interface FinalTranscript {
  state: FinalState;
  reason: FinalReason | null;
  confirmedUntilMs: number;
  voices: 'available' | 'unavailable';
  turns: {
    order: number;
    voice: TurnVoice | null;
    startMs: number;
    endMs: number;
    text: string;
    unsure: { startMs: number; endMs: number; from: number; to: number }[];
  }[];
}

const REASONS: Record<FinalPassMissing, FinalReason> = {
  'audio-missing': 'audio-missing',
  // AS-588. What the discard took was lost with its audio.
  'listening-discarded': 'audio-missing',
  'final-pass-refused': 'service-unavailable',
  'assistant-off': 'service-unavailable',
  'attention-closed': 'attention-closed',
  'authorization-revoked': 'revoked',
};

/**
 * AS-592 to AS-596 (ADR-014 E4b, E5). One listening —its scope fixed— as
 * turns: for the screen (`final`), for every reader (`transcript`), and for
 * the professional's correction (`label`). Without the final pass (`store`
 * null) it is the listening's lines, as before.
 */
export class ConversationService implements ListeningConversation {
  constructor(
    private readonly scope: ListeningScope,
    private readonly lines: Pick<ListeningStore, 'transcript'>,
    private readonly store: FinalPassStore | null,
    private readonly turnsReading: boolean,
  ) {}

  /**
   * AS-596. The turns and, as the screen shows them, the live lines that end
   * after the edge (`edgeOf`) —a line across it keeps only what the
   * confirmed words do not already say (`liveTail`)—, and, in a pass that
   * could not hear everything, those no turn touches —a hole keeps what was
   * heard live—; in order of start. Off, the lines as the store gives them.
   */
  async transcript(encounterId: string): Promise<TranscriptLine[]> {
    const live = await this.lines.transcript(encounterId);
    if (!this.store || !this.turnsReading) return live;
    const { progress, words } = await this.store.snapshot({ encounterId, scope: this.scope }); // prettier-ignore
    const all = turnsOf(words, progress?.voiceCuts);
    const edge = edgeOf(progress, words);
    // AS-596. A turn without voices (layer C off or down) knows nobody: where
    // the live lines it covers were labelled —by the voiceprint or by hand—,
    // those are read instead, as before, and their labels stand.
    const overlaps = (a: Span, b: Span) => a.startMs < b.endMs && b.startMs < a.endMs; // prettier-ignore
    const nobodys = (turn: Turn) => turn.voice === null && turn.unsure.length === 0; // prettier-ignore
    const instead = all.filter((turn) => nobodys(turn) && live.some((line) => line.speaker != null && overlaps(line, turn))); // prettier-ignore
    const turns = all.filter((turn) => !instead.includes(turn));
    // AS-587. Only a pass that could not hear everything leaves holes.
    const holes = progress?.missing != null;
    const kept = live.flatMap((line) => {
      if (line.startMs >= edge) return [line];
      if (instead.some((turn) => overlaps(line, turn))) return [line];
      if (line.endMs > edge) {
        const tail = liveTail(line, words, edge);
        return tail === null ? [] : [{ ...line, text: tail }];
      }
      if (!holes) return [];
      // AS-587. A hole the pass could not hear inside or after what its words
      // cover: the live line keeps what comes from there on.
      const coveredUntil = heardFrom(line, words);
      // Nothing of it heard again: kept whole. Partly: past a real silence.
      if (coveredUntil > line.startMs && line.endMs - coveredUntil < TURN_GAP_MS) return []; // prettier-ignore
      const tail = liveTail(line, words, coveredUntil);
      return tail === null ? [] : [{ ...line, text: tail }];
    });
    return [...turns.flatMap(linesOfTurn), ...kept].sort(
      (a, b) => a.startMs - b.startMs,
    );
  }

  /** AS-593. `null` with the final pass off: the field does not exist. */
  async final(
    encounterId: string,
    listening: { open: boolean },
  ): Promise<FinalTranscript | null> {
    if (!this.store) return null;
    const { progress, words } = await this.store.snapshot({ encounterId, scope: this.scope }); // prettier-ignore
    if (!progress) {
      return {
        state: listening.open ? 'pending' : 'complete',
        reason: null,
        confirmedUntilMs: 0,
        voices: 'unavailable',
        turns: [],
      };
    }
    return {
      state: finalStateOf(progress),
      reason: progress.missing ? REASONS[progress.missing] : null,
      confirmedUntilMs: edgeOf(progress, words),
      voices: progress.voicesAvailable ? 'available' : 'unavailable',
      turns: turnsOf(words, progress.voiceCuts).map((turn) => ({
        order: turn.order,
        voice: turn.voice,
        startMs: turn.startMs,
        endMs: turn.endMs,
        text: turn.text,
        unsure: turn.unsure,
      })),
    };
  }

  /**
   * AS-594. The professional says who said a definitive turn: all its words,
   * by hand. `false` when `startMs` is not where a turn starts —the caller
   * labels the live line (AS-317)—. AS-424: never once the 002 is signed.
   */
  async label(
    encounterId: string,
    startMs: number,
    speaker: Speaker,
  ): Promise<boolean> {
    if (!this.store) return false;
    const ref = { encounterId, scope: this.scope };
    const { progress, words } = await this.store.snapshot(ref);
    const turn = turnsOf(words, progress?.voiceCuts).find(
      (t) => t.startMs === startMs,
    );
    if (!turn) return false;
    // D-339 (recomendación, provisional): the words whose voice was not clear
    // are corrected on their own, not with the turn they were put in.
    const unsure = new Set(words.filter((w) => w.voice === 'unsure').map((w) => w.seq)); // prettier-ignore
    const seqs = turn.seqs.filter((seq) => !unsure.has(seq));
    if (seqs.length === 0) return false;
    const outcome = await this.store.label(ref, seqs, voiceByHand(turn.voice, speaker)); // prettier-ignore
    if (outcome === 'signed') throw new TranscriptSignedError();
    return outcome === 'labelled';
  }

  /**
   * AS-594. A live line was labelled by hand (AS-317): the definitive words
   * heard during it take that label, so the turns do not undo it.
   */
  async labelled(encounterId: string, startMs: number): Promise<void> {
    if (!this.store) return;
    const line = (await this.lines.transcript(encounterId)).find(
      (each) => each.startMs === startMs,
    );
    if (!line) return;
    await this.store.labelSpan(
      { encounterId, scope: this.scope },
      { startMs: line.startMs, endMs: line.endMs },
    );
  }
}

interface Span {
  startMs: number;
  endMs: number;
}

/**
 * AS-596. How far from its start the definitive words cover a live line
 * without a silence of `TURN_GAP_MS`: past there, nothing was heard again.
 */
function heardFrom(
  line: { startMs: number; endMs: number },
  words: readonly { startMs: number; endMs: number }[],
): number {
  let at = line.startMs;
  for (const word of words) {
    if (word.endMs <= at || word.startMs >= line.endMs) continue;
    if (word.startMs - at >= TURN_GAP_MS) break;
    at = Math.max(at, word.endMs);
  }
  return at;
}

/**
 * AS-593, AS-596. Where the definitive transcript ends for the screen and the
 * readers: what is confirmed; but for one that ended incomplete —its end cut
 * by a signature, a revocation, a refusal— the end of its last word, so the
 * live lines of what was never heard again are still shown and read.
 */
export function edgeOf(
  progress: Pick<FinalPassProgress, 'phase' | 'missing' | 'confirmedUntilMs'> | null, // prettier-ignore
  words: readonly { endMs: number }[],
): number {
  if (!progress) return 0;
  if (finalStateOf(progress) !== 'incomplete') return progress.confirmedUntilMs; // prettier-ignore
  return Math.min(progress.confirmedUntilMs, words.at(-1)?.endMs ?? 0);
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
