import type {
  ListeningDto,
  ListeningTicketDto,
} from '../http/listening/listening.dto';

import type { ListeningScope, SettledSource } from './transcript';

/*
 * What the listening lends the modules that read it (audit A11, third cut).
 * `ListeningModule` provides each one by a factory that hands over only these
 * methods, never its services whole.
 */

/** One listening: an attention and its scope (AS-241). */
export interface ListeningRef {
  encounterId: string;
  scope: ListeningScope;
}

/**
 * AS-646, AS-647, AS-678. Told once, when the transcript of a run becomes
 * settled: what proposes from the conversation asks for it then. Its run is
 * marked asked once it settles; the final pass's notice never waits for it.
 */
export type FinalPassSettledHandler = (
  listening: ListeningRef,
  source: SettledSource,
) => Promise<void> | void;

/**
 * AS-140, AS-143 (E1). What a signature asks of a listening: whether this
 * process captures it, and to stop it. The consultation's and the
 * preparation's, each on its own token.
 */
export interface ListeningCapture {
  capturing(encounterId: string): boolean;
  close(encounterId: string): Promise<unknown>;
}
export const LISTENING_CAPTURE = Symbol('LISTENING_CAPTURE');
export const PREPARATION_LISTENING_CAPTURE = Symbol(
  'PREPARATION_LISTENING_CAPTURE',
);

/**
 * AS-597, AS-647, AS-678. The final pass, as what reads its transcript sees
 * it: wait for a run to settle (the signature), and be told once it does.
 * Absent (`null`) with `ASSISTANT_FINAL_PASS` off.
 */
export interface TranscriptSettling {
  settle(listening: ListeningRef, maxMs: number): Promise<void>;
  onSettled(handler: FinalPassSettledHandler): void;
}
export const TRANSCRIPT_SETTLING = Symbol('TRANSCRIPT_SETTLING');

/** AS-679. Who opened a listening; null if it is not there. */
export interface ListeningStarters {
  starter(listening: ListeningRef): Promise<string | null>;
}
export const LISTENING_STARTERS = Symbol('LISTENING_STARTERS');

/** AS-087. Who started the consultation's listening, read by the draft. */
export interface ListeningSessions {
  find(encounterId: string): Promise<{ startedBy: string } | null>;
}
export const LISTENING_SESSIONS = Symbol('LISTENING_SESSIONS');

/**
 * AS-057. The words past their days, deleted; answers how many. Asked by the
 * assistant's daily purge, in its place in that purge (AS-015).
 */
export interface TranscriptPurge {
  purge(now: Date): Promise<number>;
}
export const TRANSCRIPT_PURGE = Symbol('TRANSCRIPT_PURGE');

/** AS-047, AS-240. Who asks for a listening, as the route knows them. */
export interface ListeningRequester {
  userId: string;
  /**
   * Where they may write the history AND use the assistant; for the
   * preparation, where they may take and dictate the vitals (AS-240).
   */
  writeSites: 'all' | readonly string[];
  /** When the access token they asked with expires (AS-047). */
  tokenExpiresAt: Date;
  ip?: string;
  userAgent?: string;
}

/**
 * AS-240, AS-243, AS-525 (B3). The two routes of the preparation's listening
 * that `AssistantPreparationController` serves: the ticket for the channel,
 * and the listening with what it heard. Same answers as before the cut.
 */
export interface PreparationListeningScreen {
  ticket(
    encounterId: string,
    requester: ListeningRequester,
  ): Promise<ListeningTicketDto>;
  read(
    encounterId: string,
    requester: ListeningRequester,
  ): Promise<ListeningDto>;
}
export const PREPARATION_LISTENING_SCREEN = Symbol(
  'PREPARATION_LISTENING_SCREEN',
);
