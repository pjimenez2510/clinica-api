import { ExternalServiceError } from './domain-error';

/*
 * Moved from `modules/assistant/domain/assistant.errors.ts` (audit A11, fourth
 * cut): every reading that sends the attention to a provider writes its EXPORT row first. Same code, status and text; each module imports it from here.
 */

/**
 * AS-621 (D-369 §4). The `EXPORT` row that has to precede sending the
 * attention's text to a provider could not be written, so nothing was sent.
 * For the physician it is the assistant being unavailable — the same words as
 * a provider that does not answer — and retrying may work; the code is its
 * own so the log and the screen's maps can tell it from a provider failure.
 */
export class AssistantExportNotRecordedError extends ExternalServiceError {
  readonly code = 'ASSISTANT_EXPORT_NOT_RECORDED';
  readonly service = 'access_audit';
  readonly isRetryable = true;
  override readonly userTitle =
    'El asistente no está disponible en este momento. Vuelva a pedirlo en unos minutos o siga escribiendo como siempre';

  constructor() {
    super('The EXPORT trail row was refused: nothing was sent to a provider');
  }
}
