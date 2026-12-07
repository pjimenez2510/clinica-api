import type { FinalPassMissing } from '../domain/final-pass';

import type { FinalPassProgress } from './final-pass.port';
import type { ListeningRef } from '../../../shared/listening/listening.port';

/**
 * What the whole pass borrows from the final pass that drives it: telling
 * the screen (AS-638) and whether the listening may still be heard (AS-635).
 */
export interface WholePassHost {
  tell(listening: ListeningRef, before: FinalPassProgress | null): Promise<void>; // prettier-ignore
  /** AS-635. Why it may no longer be heard, or `null`; never throws. */
  missingOf(listening: ListeningRef): Promise<HeardNoMore | null>;
}

/** AS-587, AS-635. Why a listening may no longer be heard: its audio goes whole. */
export type HeardNoMore = Extract<
  FinalPassMissing,
  'attention-closed' | 'authorization-revoked' | 'assistant-off'
>;
