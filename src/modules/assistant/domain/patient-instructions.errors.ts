import { ConflictError } from '../../../shared/domain/errors/domain-error';

/** AS-405. The sheet comes from the signed Plan: none before the 002 is signed. */
export class PatientInstructionsNotAvailableError extends ConflictError {
  readonly code = 'PATIENT_INSTRUCTIONS_NOT_AVAILABLE';
  override readonly userTitle =
    'La hoja para el paciente se prepara cuando la nota de la atención está firmada';

  constructor() {
    super('The consultation note of the encounter is not signed');
  }
}

/** AS-408. Saved over a revision that is no longer the stored one. */
export class PatientInstructionsStaleError extends ConflictError {
  readonly code = 'PATIENT_INSTRUCTIONS_STALE';
  override readonly userTitle =
    'La hoja cambió en otra pestaña o la cambió otra persona: recárguela antes de guardar';

  constructor() {
    super('The patient instructions changed since they were read');
  }
}
