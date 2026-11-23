import {
  ConflictError,
  NotFoundError,
} from '../../../shared/domain/errors/domain-error';

/**
 * What can go wrong with the task-time evaluation, in business terms.
 *
 * None of these receives a person, an encounter's content or a patient datum:
 * they speak of the evaluation's state only (TM-001).
 */

/** TM-004. Opening a second evaluation while one is still being measured. */
export class TelemetryEvaluationAlreadyOpenError extends ConflictError {
  readonly code = 'TELEMETRY_EVALUATION_ALREADY_OPEN';
  override readonly userTitle =
    'Ya hay una evaluación abierta. Ciérrela antes de abrir otra';

  constructor() {
    super('An evaluation is open already');
  }
}

/** TM-027. Closing when nothing is being measured. */
export class TelemetryNoOpenEvaluationError extends ConflictError {
  readonly code = 'TELEMETRY_NO_OPEN_EVALUATION';
  override readonly userTitle = 'No hay ninguna evaluación abierta que cerrar';

  constructor() {
    super('No evaluation is open');
  }
}

/** TM-024. The detail of a closed evaluation was deleted; only totals remain. */
export class TelemetryEvaluationClosedError extends ConflictError {
  readonly code = 'TELEMETRY_EVALUATION_CLOSED';
  override readonly userTitle =
    'Esa evaluación está cerrada: su detalle se borró y solo quedan los totales';

  constructor() {
    super('The evaluation is closed and holds no detail');
  }
}

/** An evaluation that does not exist. */
export class TelemetryEvaluationNotFoundError extends NotFoundError {
  readonly code = 'TELEMETRY_EVALUATION_NOT_FOUND';
  override readonly userTitle = 'No hay una evaluación con ese identificador';

  constructor() {
    super('Evaluation not found');
  }
}

/**
 * TM-006. The encounter does not exist, or is of a site outside the caller's
 * scope. One answer for both, so identifiers of other sites are not confirmed.
 */
export class TelemetryEncounterNotFoundError extends NotFoundError {
  readonly code = 'TELEMETRY_ENCOUNTER_NOT_FOUND';
  override readonly userTitle =
    'No hay una atención con ese identificador en las sedes a las que usted tiene acceso';

  constructor() {
    super('Encounter not found within the caller site scope');
  }
}
