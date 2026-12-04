import {
  TranscriptSignedError,
  TranscriptTurnMovedError,
} from '../domain/assistant.errors';
import {
  linesOfTurn,
  readerTurnsOf,
  turnsOf,
  type TurnVoice,
} from '../domain/conversation';
import type { FinalPassMissing } from '../domain/final-pass';
import type { UnheardStretch } from '../domain/note-draft';
import type { ListeningScope, Speaker } from '../domain/listening';
import {
  settledOf,
  settlingOf,
  voicesShownOf,
  type SettledSource,
  type VoicesShown,
  type WholeReason,
} from '../domain/whole-pass';

import type {
  FinalPassProgress,
  FinalPassStore,
  FinalState,
  WholeShown,
} from './final-pass.port';
import { finalStateOf, wholeShownOf } from './final-pass.service';
import type { ListeningStore, TranscriptLine } from './listening.store';

/**
 * AS-596, AS-645. What every reader of a listening reads: the turns of its
 * words. The readers take this, never the store (one function, not one per
 * reader).
 */
export interface ListeningConversation {
  transcript(encounterId: string): Promise<TranscriptLine[]>;
  /** AS-646. Which transcript its last run settled on; null until it settles. */
  settled(encounterId: string): Promise<SettledSource | null>;
  /** AS-648. The listening is open, or its last run's transcript may still change. */
  settling(encounterId: string): Promise<boolean>;
  /**
   * AS-593, AS-661. The stretches the pass jumped without hearing them, in
   * order: the same the screen is told in `final.unheard`.
   */
  unheard(encounterId: string): Promise<UnheardStretch[]>;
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
  /** AS-593. Stretches the pass jumped (audio missing, refused): never heard. */
  unheard: { startMs: number; endMs: number }[];
  /** AS-673. Whether who said each word is known yet. */
  voices: VoicesShown;
  /**
   * AS-638. The whole pass of the last run; `state` stays the final pass's,
   * so the signature does not wait for this (AS-639).
   */
  whole: WholeShown | null;
  wholeReason: WholeReason | null;
  /** AS-646. Which transcript the last run settled on; null until it settles. */
  settled: SettledSource | null;
  /**
   * AS-681. The run settled, `<from>-<until>` in ms of the listening's clock:
   * a screen that did not stop it knows whether it read it. Null unsettled.
   */
  run: string | null;
  /**
   * AS-648. The transcript may still change: what the screen shows as
   * «Preparando…», and what refuses a reading by hand with a 409.
   */
  settling: boolean;
  turns: {
    order: number;
    voice: TurnVoice | null;
    startMs: number;
    endMs: number;
    text: string;
    unsure: { startMs: number; endMs: number; from: number; to: number }[];
  }[];
}

/** AS-593, AS-661. One calculation for the screen and for every reader. */
function unheardOf(progress: FinalPassProgress | null): UnheardStretch[] {
  return (progress?.unheard ?? [])
    .map((u) => ({ startMs: u.fromMs, endMs: u.toMs }))
    .sort((a, b) => a.startMs - b.startMs);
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
 * the professional's correction (`label`). AS-644: without the final pass
 * (`store` null) nothing is listened to, and there is nothing to read.
 */
export class ConversationService implements ListeningConversation {
  constructor(
    private readonly scope: ListeningScope,
    private readonly store: FinalPassStore | null,
    /** AS-648. The listening's session: open, it is still being heard. */
    private readonly sessions: Pick<ListeningStore, 'find'> | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * AS-596, AS-645. The turns of the words as the readers read them (a pause
   * of the same voice cuts no sentence), in order of start; never a live
   * line.
   */
  async transcript(encounterId: string): Promise<TranscriptLine[]> {
    if (!this.store) return [];
    const { progress, words } = await this.store.snapshot({ encounterId, scope: this.scope }); // prettier-ignore
    // AS-587. What the pass jumped (audio missing, refused), never a silence.
    const unheard = progress?.unheard ?? [];
    const cuts = progress?.voiceCuts;
    return readerTurnsOf(turnsOf(words, cuts), cuts, unheard).flatMap(linesOfTurn); // prettier-ignore
  }

  /** AS-646. Null with no run, or one not settled yet. */
  async settled(encounterId: string): Promise<SettledSource | null> {
    if (!this.store) return null;
    const progress = await this.store.progress({ encounterId, scope: this.scope }); // prettier-ignore
    return progress ? settledOf(progress) : null;
  }

  /**
   * AS-648. Listening or paused, or its last run's closing pass or C6 still
   * on the way: a reading asked by hand would read what is about to change.
   */
  async settling(encounterId: string): Promise<boolean> {
    if (!this.store) return false;
    const session = (await this.sessions?.find(encounterId)) ?? null;
    const progress = await this.store.progress({ encounterId, scope: this.scope }); // prettier-ignore
    return settlingOf(progress, session, this.now());
  }

  /**
   * AS-593, AS-661. None without the final pass, or with nothing jumped.
   * AS-677: stopped, the tail the closing pass still owes is not written
   * yet, and a reader that reads now must not take its silence as said.
   */
  async unheard(encounterId: string): Promise<UnheardStretch[]> {
    if (!this.store) return [];
    const progress = await this.store.progress({ encounterId, scope: this.scope }); // prettier-ignore
    const jumped = unheardOf(progress);
    if (!progress || progress.phase === 'DONE') return jumped;
    if (progress.confirmedUntilMs >= progress.heardUntilMs) return jumped;
    const session = (await this.sessions?.find(encounterId)) ?? null;
    if (session && session.state !== 'STOPPED') return jumped;
    return [...jumped, { startMs: progress.confirmedUntilMs, endMs: progress.heardUntilMs }]; // prettier-ignore
  }

  /** AS-593. `null` with the final pass off: the field does not exist. */
  async final(
    encounterId: string,
    listening: { open: boolean },
  ): Promise<FinalTranscript | null> {
    if (!this.store) return null;
    const { progress, words } = await this.store.snapshot({ encounterId, scope: this.scope }); // prettier-ignore
    const session = (await this.sessions?.find(encounterId)) ?? null;
    const settling = settlingOf(progress, session, this.now());
    if (!progress) {
      return {
        state: listening.open ? 'pending' : 'complete',
        reason: null,
        confirmedUntilMs: 0,
        unheard: [],
        voices: voicesShownOf(null, listening.open),
        whole: null,
        wholeReason: null,
        settled: null,
        run: null,
        settling,
        turns: [],
      };
    }
    return {
      state: finalStateOf(progress),
      reason: progress.missing ? REASONS[progress.missing] : null,
      confirmedUntilMs: edgeOf(progress, words),
      // AS-593. What the pass jumped: the screen says it was not heard.
      unheard: unheardOf(progress),
      voices: voicesShownOf(progress, listening.open),
      whole: wholeShownOf(progress),
      wholeReason: progress.whole?.reason ?? null,
      settled: settledOf(progress),
      run: settledOf(progress) === null ? null : `${progress.runFromMs ?? 0}-${progress.heardUntilMs}`, // prettier-ignore
      settling,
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
   * AS-594. The professional says who said a turn: all its words, by hand.
   * `false` when `startMs` is not where a turn starts. AS-424: never once
   * the 002 is signed.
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
    // AS-683. Not a 404: the line is there, inside another one; the screen reads again.
    if (outcome === 'moved') throw new TranscriptTurnMovedError();
    return outcome === 'labelled';
  }
}

/**
 * AS-593. Where the definitive transcript ends for the screen: what is
 * confirmed; but for one that ended incomplete —its end cut by a signature,
 * a revocation, a refusal— the end of its last word.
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
