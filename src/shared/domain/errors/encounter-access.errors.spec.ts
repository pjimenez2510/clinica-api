import { describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError } from './domain-error';
import {
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from './encounter-access.errors';
import { DOMAIN_ERROR_CODES } from './error-catalogue';

/** Moved from `assistant.errors.spec.ts` with the two errors (A11, second cut). */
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
  ])('%s answers %s', (_ag, build, code, category, title) => {
    const error = build();

    expect(error.code).toBe(code);
    expect(error).toBeInstanceOf(category);
    expect(error.userTitle).toMatch(title);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});
