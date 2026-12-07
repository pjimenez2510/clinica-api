import { ExternalServiceError } from './domain-error';

/*
 * Moved from `modules/assistant/domain/assistant.errors.ts` (audit A11, third
 * cut): the switch of every assistant module answers it. Same code, status
 * and text; `assistant.errors.ts` re-exports it.
 */

/**
 * AS-619. Another API instance holds the assistant's lock on this database,
 * or this one lost its connection to it: the assistant runs in one process
 * only (D-247 §5). Retryable — a restart or a reconnection hands it over.
 */
export class AssistantOtherInstanceError extends ExternalServiceError {
  readonly code = 'ASSISTANT_OTHER_INSTANCE';
  readonly service = 'assistant';
  readonly isRetryable = true;
  override readonly userTitle =
    'El asistente no está disponible en este momento. Vuelva a intentarlo en unos segundos';

  constructor() {
    super('another API instance runs the assistant on this database');
  }
}
