import 'reflect-metadata';
import { describe, expect, it } from 'vitest';

import { AssistantTranscriptsController } from './assistant-transcripts.controller';

describe('AssistantTranscriptsController', () => {
  it('AS-522 admits at most 5 erasures a minute: each one leaves rows nobody can delete', () => {
    const handler = Object.getOwnPropertyDescriptor(
      AssistantTranscriptsController.prototype,
      'erase',
    )?.value as object;

    expect(Reflect.getMetadata('THROTTLER:LIMITlong', handler)).toBe(5);
    expect(Reflect.getMetadata('THROTTLER:TTLlong', handler)).toBe(60_000);
  });
});
