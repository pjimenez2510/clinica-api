import { describe, expect, it } from 'vitest';

import { ConflictError } from '../../../shared/domain/errors/domain-error';
import { DOMAIN_ERROR_CODES } from '../../../shared/domain/errors/error-catalogue';

import {
  PatientInstructionsNotAvailableError,
  PatientInstructionsStaleError,
} from './patient-instructions.errors';

describe('E22 the errors of the patient sheet', () => {
  it('AS-405 answers PATIENT_INSTRUCTIONS_NOT_AVAILABLE as a 409 until the note is signed', () => {
    const error = new PatientInstructionsNotAvailableError();

    expect(error.code).toBe('PATIENT_INSTRUCTIONS_NOT_AVAILABLE');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toMatch(/firm/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-408 answers PATIENT_INSTRUCTIONS_STALE as a 409 when another tab changed the sheet', () => {
    const error = new PatientInstructionsStaleError();

    expect(error.code).toBe('PATIENT_INSTRUCTIONS_STALE');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toMatch(/otra pestaña/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});
