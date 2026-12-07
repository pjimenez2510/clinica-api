import { describe, expect, it } from 'vitest';

import { ConflictError } from './domain-error';
import { DOMAIN_ERROR_CODES } from './error-catalogue';
import { AssistantRecordingNotAuthorizedError } from './recording-authorization.errors';

/** The error the listening and the proposals answer alike (A11, third cut). */
describe('the error of a recording the patient did not authorize', () => {
  it('AS-165 answers ASSISTANT_RECORDING_NOT_AUTHORIZED as a conflict that says why', () => {
    const error = new AssistantRecordingNotAuthorizedError();

    expect(error.code).toBe('ASSISTANT_RECORDING_NOT_AUTHORIZED');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toBe(
      'El paciente no ha autorizado grabar la consulta para el asistente',
    );
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});
