import { TranscriptSignedError } from '../domain/assistant.errors';
import {
  linesOfTurn,
  liveTail,
  turnsOf,
  type Turn,
  type TurnVoice,
} from '../domain/conversation';
import type { FinalPassMissing, WordVoice } from '../domain/final-pass';
import type { ListeningScope, Speaker } from '../domain/listening';

import type { FinalPassStore, FinalState } from './final-pass.port';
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
   * after `confirmedUntilMs` —a line across the edge keeps only what the
   * confirmed words do not already say (`liveTail`)—, and, in a pass that
   * could not hear everything, those no turn covers —a hole keeps what was
   * heard live—; in order of start. Off, the lines as the store gives them.
   */
  async transcript(encounterId: string): Promise<TranscriptLine[]> {
    const live = await this.lines.transcript(encounterId);
    if (!this.store || !this.turnsReading) return live;
    const ref = { encounterId, scope: this.scope };
    const [progress, words] = await Promise.all([
      this.store.progress(ref),
      this.store.words(ref),
    ]);
    const turns = turnsOf(words, progress?.voiceCuts);
    const edge = progress?.confirmedUntilMs ?? 0;
    // AS-587. Only a pass that could not hear everything leaves holes.
    const holes = progress?.missing != null;
    const kept = live.flatMap((line) => {
      if (line.endMs <= edge) {
        const covered = turns.some((t) => t.startMs < line.endMs && line.startMs < t.endMs); // prettier-ignore
        return holes && !covered ? [line] : [];
      }
      if (line.startMs >= edge) return [line];
      const tail = liveTail(line, words);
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
    const ref = { encounterId, scope: this.scope };
    const progress = await this.store.progress(ref);
    if (!progress) {
      return {
        state: listening.open ? 'pending' : 'complete',
        reason: null,
        confirmedUntilMs: 0,
        voices: 'unavailable',
        turns: [],
      };
    }
    const turns = await this.turnsOf(encounterId, progress.voiceCuts);
    return {
      state: finalStateOf(progress),
      reason: progress.missing ? REASONS[progress.missing] : null,
      confirmedUntilMs: progress.confirmedUntilMs,
      voices: progress.voicesAvailable ? 'available' : 'unavailable',
      turns: turns.map((turn) => ({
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
    const turn = (await this.turnsOf(encounterId)).find(
      (t) => t.startMs === startMs,
    );
    if (!turn) return false;
    const outcome = await this.store.label(
      { encounterId, scope: this.scope },
      turn.seqs,
      voiceByHand(turn.voice, speaker),
    );
    if (outcome === 'signed') throw new TranscriptSignedError();
    return true;
  }

  private async turnsOf(
    encounterId: string,
    cuts?: readonly number[],
  ): Promise<Turn[]> {
    const ref = { encounterId, scope: this.scope };
    const words = await this.store!.words(ref);
    const voiceCuts = cuts ?? (await this.store!.progress(ref))?.voiceCuts;
    return turnsOf(words, voiceCuts);
  }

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
