/**
 * AS-654, AS-682. The vital signs of the preparation, read once its
 * transcript settles: `vitals-capture` reads them, and the assistant's
 * `SettledProposals` asks for it in the name of who opened the listening, so
 * a screen that did not stop it still finds them read (audit A11, fourth cut).
 *
 * Only the reading: what it proposes stays in `vitals-capture`'s memory
 * (AS-649, AS-681), where the screen's own reading finds it.
 */
export interface PreparationVitalsRequester {
  userId: string;
  /** AS-623. Where the reader prepares with the assistant on. */
  sites: 'all' | readonly string[];
}

export interface PreparationVitalsReading {
  read(encounterId: string, requester: PreparationVitalsRequester): Promise<void>; // prettier-ignore
}

export const PREPARATION_VITALS_READING = Symbol('PREPARATION_VITALS_READING');
