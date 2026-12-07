import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError } from './domain-error';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from './encounter-access.errors';
import { DOMAIN_ERROR_CODES } from './error-catalogue';

/**
 * Moved from `assistant.errors.spec.ts` with the errors (A11, second cut;
 * `ASSISTANT_ENCOUNTER_CLOSED` in the third).
 */
describe('the errors of reaching an attention, for the assistant and the patient sheet', () => {
  it.each([
    [
      'AS-039',
      () => new AssistantEncounterNotFoundError(),
      'ASSISTANT_ENCOUNTER_NOT_FOUND',
      NotFoundError,
      /no existe en las sedes/,
    ],
    [
      'AS-039',
      () => new AssistantNotEncounterOwnerError(),
      'ASSISTANT_NOT_ENCOUNTER_OWNER',
      ForbiddenError,
      /profesional de la atención/,
    ],
    [
      'AS-039',
      () => new AssistantEncounterClosedError(),
      'ASSISTANT_ENCOUNTER_CLOSED',
      ConflictError,
      /ya no admite/,
    ],
  ])('%s answers %s', (_ag, build, code, category, title) => {
    const error = build();

    expect(error.code).toBe(code);
    expect(error).toBeInstanceOf(category);
    expect(error.userTitle).toMatch(title);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});
