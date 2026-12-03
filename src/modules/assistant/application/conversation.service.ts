import { TranscriptSignedError } from '../domain/assistant.errors';
import {
  goesOnTurn,
  linesOfTurn,
  liveTail,
  liveWithin,
  readerTurnsOf,
  turnsOf,
  type Turn,
  type TurnVoice,
} from '../domain/conversation';
import type { FinalPassMissing } from '../domain/final-pass';
import type { ListeningScope, Speaker } from '../domain/listening';
import type { WholeReason } from '../domain/whole-pass';

import type {
  FinalPassProgress,
  FinalPassStore,
  FinalState,
  WholeShown,
} from './final-pass.port';
import { finalStateOf, wholeShownOf } from './final-pass.service';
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
  /** AS-593. Stretches the pass jumped (audio missing, refused): heard only live. */
  unheard: { startMs: number; endMs: number }[];
  voices: 'available' | 'unavailable';
  /**
   * AS-638. The whole pass of the last run; `state` stays the final pass's,
   * so the signature does not wait for this (AS-639).
   */
  whole: WholeShown | null;
  wholeReason: WholeReason | null;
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
    // AS-587. What the pass jumped (audio missing, refused), never a silence.
    const unheard = progress?.unheard ?? [];
    // AS-596. A pause of the same voice cuts no sentence for a reader.
    const all = readerTurnsOf(turnsOf(words, progress?.voiceCuts), progress?.voiceCuts, unheard); // prettier-ignore
    const edge = edgeOf(progress, words);
    // AS-596. A turn without voices (layer C off or down) knows nobody: where
    // the live lines it covers were labelled —by the voiceprint or by hand—,
    // those are read instead, as before, and their labels stand.
    const overlaps = (a: Span, b: Span) => a.startMs < b.endMs && b.startMs < a.endMs; // prettier-ignore
    const nobodys = (turn: Turn) => turn.voice === null && turn.unsure.length === 0; // prettier-ignore
    const voiced = all.filter((turn) => !nobodys(turn));
    const instead = all.filter((turn) => {
      if (!nobodys(turn)) return false;
      const under = live.filter((line) => overlaps(line, turn));
      // Never when a line under it also holds a turn with a voice: read
      // whole, the voiced words would be read twice.
      return under.some((line) => line.speaker != null) && !under.some((line) => voiced.some((v) => overlaps(line, v))); // prettier-ignore
    });
    const turns = all.filter((turn) => !instead.includes(turn));
    const kept = live.flatMap((line) => {
      if (line.startMs >= edge) return [line];
      if (instead.some((turn) => overlaps(line, turn))) return [line];
      if (line.endMs > edge) {
        const tail = liveTail(line, words, edge);
        return tail === null ? [] : [{ ...line, text: tail }];
      }
      const within = liveWithin(line, unheard, words);
      return within === null ? [] : [{ ...line, text: within }];
    });
    // A live line across the edge says what comes after it: read after the
    // confirmed lines, wherever it began.
    const at = (line: TranscriptLine) => (!line.definitive && line.startMs < edge && line.endMs > edge ? edge : line.startMs); // prettier-ignore
    // AS-596. While the pass still runs, the live line read right after the
    // last turn is read as a piece of it (`turnStartMs`), as the pass will
    // put it: «temperatura» confirmed and «36.5» still live. It stays live:
    // who said it is the model's to say. Done, the pass joins nothing more.
    const byAt = (a: TranscriptLine, b: TranscriptLine) => at(a) - at(b) || a.startMs - b.startMs; // prettier-ignore
    const last = turns.reduce<Turn | undefined>((latest, turn) => (latest === undefined || turn.endMs > latest.endMs ? turn : latest), undefined); // prettier-ignore
    const next = last && progress?.phase !== 'DONE' ? [...kept].sort(byAt).find((line) => line.endMs > Math.max(edge, last.endMs)) : undefined; // prettier-ignore
    const onTurn = last !== undefined && next !== undefined && goesOnTurn(last, { atMs: at(next), endMs: next.endMs, speaker: next.speaker ?? null }, progress?.voiceCuts, unheard); // prettier-ignore
    const rest = onTurn ? kept.map((line) => (line === next ? { ...line, turnStartMs: last.startMs } : line)) : kept; // prettier-ignore
    return [...turns.flatMap(linesOfTurn), ...rest].sort(byAt);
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
        unheard: [],
        voices: 'unavailable',
        whole: null,
        wholeReason: null,
        turns: [],
      };
    }
    return {
      state: finalStateOf(progress),
      reason: progress.missing ? REASONS[progress.missing] : null,
      confirmedUntilMs: edgeOf(progress, words),
      // AS-593. What the pass jumped: the screen keeps the live lines there,
      // as the readers do (AS-596), or a refusal leaves «0 frases».
      unheard: (progress.unheard ?? []).map((u) => ({ startMs: u.fromMs, endMs: u.toMs })), // prettier-ignore
      voices: progress.voicesAvailable ? 'available' : 'unavailable',
      whole: wholeShownOf(progress),
      wholeReason: progress.whole?.reason ?? null,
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
    const outcome = await this.store.labelTurn(
      { encounterId, scope: this.scope },
      startMs,
      speaker,
    );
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

export { voiceByHand } from '../domain/conversation';
