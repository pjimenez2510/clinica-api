import { ConflictError, ForbiddenError, NotFoundError } from './domain-error';

/*
 * Moved from `modules/assistant/domain/assistant.errors.ts` (audit A11, second
 * cut): the patient's sheet (`patient-instructions`) answers them too, and an
 * error of two modules lives in `shared` (lesson 5 of `chore/clinical-record`).
 * Same code, status and text; since the third cut each module imports them
 * from here.
 */

/**
 * AS-039, EN-121. The attention does not exist or is of a site the requester
 * cannot reach: one answer for both. Its own code because `encounter`'s
 * belongs to that module, which no other module imports.
 */
export class AssistantEncounterNotFoundError extends NotFoundError {
  readonly code = 'ASSISTANT_ENCOUNTER_NOT_FOUND';
  override readonly userTitle =
    'Esa atención no existe en las sedes a las que usted tiene acceso. Actualice la lista';

  constructor() {
    super('Encounter not found within the caller site scope');
  }
}

/** AS-039 (M-02). Only the attention's own professional asks the assistant. */
export class AssistantNotEncounterOwnerError extends ForbiddenError {
  readonly code = 'ASSISTANT_NOT_ENCOUNTER_OWNER';
  override readonly userTitle =
    'Sólo el profesional de la atención puede pedir y decidir las propuestas del asistente';

  constructor() {
    super('The requester is not the practitioner of the encounter');
  }
}

/**
 * AS-039. The attention no longer takes new clinical content. Moved here in
 * the third cut (A11): the listening answers it too.
 */
export class AssistantEncounterClosedError extends ConflictError {
  readonly code = 'ASSISTANT_ENCOUNTER_CLOSED';
  override readonly userTitle =
    'La atención ya no admite propuestas nuevas del asistente';

  constructor() {
    super('The encounter does not accept new clinical content');
  }
}
