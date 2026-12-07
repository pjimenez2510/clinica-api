import { describe, expect, it } from 'vitest';

import { AssistantExportNotRecordedError } from './assistant-export.errors';
import { ExternalServiceError } from './domain-error';
import { DOMAIN_ERROR_CODES } from './error-catalogue';

describe('the error of the export trail', () => {
  it('AS-621 answers ASSISTANT_EXPORT_NOT_RECORDED as a retryable 503 that says the assistant is not available', () => {
    const error = new AssistantExportNotRecordedError();

    expect(error.code).toBe('ASSISTANT_EXPORT_NOT_RECORDED');
    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.isRetryable).toBe(true);
    expect(error.userTitle).toMatch(/no está disponible en este momento/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});
