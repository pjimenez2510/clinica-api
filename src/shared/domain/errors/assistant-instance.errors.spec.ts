import { describe, expect, it } from 'vitest';

import { AssistantOtherInstanceError } from './assistant-instance.errors';
import { ExternalServiceError } from './domain-error';
import { DOMAIN_ERROR_CODES } from './error-catalogue';

/** Moved from `assistant.errors.spec.ts` with the error (A11, third cut). */
describe('the error of the assistant running elsewhere', () => {
  it('AS-619 answers ASSISTANT_OTHER_INSTANCE as a retryable 503 when another instance holds the lock', () => {
    const error = new AssistantOtherInstanceError();

    expect(error.code).toBe('ASSISTANT_OTHER_INSTANCE');
    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.isRetryable).toBe(true);
    expect(error.userTitle).toMatch(/Vuelva a intentarlo/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});
