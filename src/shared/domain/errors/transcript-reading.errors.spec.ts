import { describe, expect, it } from 'vitest';

import { ConflictError, ValidationError } from './domain-error';
import { DOMAIN_ERROR_CODES } from './error-catalogue';
import {
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
} from './transcript-reading.errors';

describe('the errors of reading a transcript', () => {
  it.each([
    [
      'AS-648',
      () => new AssistantTranscriptNotSettledError(),
      'ASSISTANT_TRANSCRIPT_NOT_SETTLED',
      ConflictError,
      /se está preparando/,
    ],
    [
      'AS-086',
      () => new AssistantTranscriptEmptyError(),
      'ASSISTANT_TRANSCRIPT_EMPTY',
      ValidationError,
      /Escuchar/,
    ],
  ] as const)(
    '%s answers its code, its category and a sentence for the user',
    (_id, make, code, base, title) => {
      const error = make();

      expect(error.code).toBe(code);
      expect(error).toBeInstanceOf(base);
      expect(error.userTitle).toMatch(title);
      expect(DOMAIN_ERROR_CODES).toContain(error.code);
    },
  );
});
