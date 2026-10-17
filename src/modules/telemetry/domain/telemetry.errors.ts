import {
  ConflictError,
  NotFoundError,
  ValidationError,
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

/** TM-038, TM-040, TM-044. The typing test, the questionnaire or a review, twice. */
export class TelemetryKitAlreadyAnsweredError extends ConflictError {
  readonly code = 'TELEMETRY_KIT_ALREADY_ANSWERED';
  override readonly userTitle =
    'Eso ya lo respondió en esta evaluación: cuenta la primera vez';

  constructor() {
    super('Already answered in this evaluation');
  }
}

/**
 * TM-043. A case that does not exist, is not signed yet, or that the caller
 * attended: one answer, so the blind review gives nothing away.
 */
export class TelemetryKitCaseNotFoundError extends NotFoundError {
  readonly code = 'TELEMETRY_KIT_CASE_NOT_FOUND';
  override readonly userTitle = 'Ese caso no está entre los que puede revisar';

  constructor() {
    super('Evaluation case not found');
  }
}

/** TM-044. A review must give one verdict per key fact of the script. */
export class TelemetryKitVerdictCountError extends ValidationError {
  readonly code = 'TELEMETRY_KIT_VERDICT_COUNT';
  override readonly userTitle =
    'Marque cada dato clave como presente, ausente o incorrecto';

  constructor(readonly expected: number) {
    super('One verdict per key fact');
  }
}
