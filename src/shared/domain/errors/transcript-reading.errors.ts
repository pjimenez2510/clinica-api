import { ConflictError, ValidationError } from './domain-error';

/*
 * Moved from `modules/assistant/domain/assistant.errors.ts` (audit A11, fourth
 * cut): the vital signs and the draft answer them. Same code, status and text; each module imports it from here.
 */

/** AS-086. Nothing was transcribed yet: there is nothing to draft from. */
/**
 * AS-648. The listening is open, or its last run's transcript may still
 * change (its closing pass or C6 is on the way): what reads the conversation
 * is proposed once it settles (AS-647), never by hand before.
 */
export class AssistantTranscriptNotSettledError extends ConflictError {
  readonly code = 'ASSISTANT_TRANSCRIPT_NOT_SETTLED';
  override readonly userTitle =
    'La transcripción todavía se está preparando. Se propondrá sola al terminar';

  constructor() {
    super('The listening is open or its transcript is not settled yet');
  }
}

export class AssistantTranscriptEmptyError extends ValidationError {
  readonly code = 'ASSISTANT_TRANSCRIPT_EMPTY';
  override readonly userTitle =
    'Todavía no hay nada transcrito. Use «Escuchar» y pida el borrador después';

  constructor() {
    super('The attention has no transcript to draft from');
  }
}
