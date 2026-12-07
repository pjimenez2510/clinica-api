import type {
  SettledSource,
  TranscriptLine,
  UnheardStretch,
} from './transcript';

/*
 * The port every reader of a listening asks (audit A11, third cut): moved
 * from `conversation.service.ts` without touching it. The listening provides
 * it; the readers receive it by its token.
 */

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
