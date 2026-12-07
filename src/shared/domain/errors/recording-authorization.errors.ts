import { ConflictError } from './domain-error';

/*
 * Moved from `modules/assistant/domain/assistant.errors.ts` (audit A11, third
 * cut): the listening and the proposals answer it. Same code, status and
 * text; `assistant.errors.ts` re-exports it.
 */

/**
 * AS-165, AS-166 (D-221 §3). The patient has not authorized recording the
 * consultation for the assistant, or revoked it.
 */
export class AssistantRecordingNotAuthorizedError extends ConflictError {
  readonly code = 'ASSISTANT_RECORDING_NOT_AUTHORIZED';
  override readonly userTitle =
    'El paciente no ha autorizado grabar la consulta para el asistente';

  constructor() {
    super('The patient has not authorized recording for the assistant');
  }
}
