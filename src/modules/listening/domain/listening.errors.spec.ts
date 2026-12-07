import { describe, expect, it } from 'vitest';

import {
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';
import { DOMAIN_ERROR_CODES } from '../../../shared/domain/errors/error-catalogue';

import {
  ListeningFailedError,
  ListeningNotOpenError,
  ListeningUnavailableError,
  TranscriptLineNotFoundError,
  TranscriptSignedError,
  TranscriptTurnMovedError,
  VoiceNotHeardError,
  VoiceprintConsentRequiredError,
  VoiceprintMissingError,
  VoiceUnavailableError,
} from './listening.errors';

/** Moved from `assistant.errors.spec.ts` with the errors (A11, third cut). */
describe('listening errors', () => {
  it.each([
    [
      'AS-048',
      () => new ListeningUnavailableError('no-voice-detection'),
      'ASSISTANT_LISTENING_UNAVAILABLE',
      ExternalServiceError,
      /detector de voz/,
    ],
    [
      'AS-058',
      () => new ListeningFailedError(),
      'ASSISTANT_LISTENING_FAILED',
      ExternalServiceError,
      /Vuelva a intentarlo/,
    ],
    [
      'AS-049',
      () => new ListeningNotOpenError(),
      'ASSISTANT_LISTENING_NOT_OPEN',
      ConflictError,
      /Escuchar/,
    ],
    [
      'AS-683',
      () => new TranscriptTurnMovedError(),
      'ASSISTANT_TRANSCRIPT_TURN_MOVED',
      ConflictError,
      /vuelva a tocar/,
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

  it.each([
    ['no-recognizer', /no está instalado/],
    ['no-voice-detection', /detector de voz/],
    ['unreachable', /no responde/],
  ] as const)(
    'AS-048 says why %s cannot listen, and the reason is a code',
    (reason, title) => {
      const error = new ListeningUnavailableError(reason);

      expect(error.reason).toBe(reason);
      expect(error.userTitle).toMatch(title);
      expect(error.message).toBe(`clinica-ai cannot listen: ${reason}`);
    },
  );
});

describe('E17 la huella de voz: códigos, estados y mensajes', () => {
  it('AS-310 answers ASSISTANT_VOICEPRINT_CONSENT_REQUIRED as a 422 that asks for the consent', () => {
    const error = new VoiceprintConsentRequiredError();

    expect(error.code).toBe('ASSISTANT_VOICEPRINT_CONSENT_REQUIRED');
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.userTitle).toBe(
      'Para registrar su voz, marque que consiente que se guarde su huella de voz',
    );
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-311 answers ASSISTANT_VOICE_NOT_HEARD as a 422 with the sentence of the spec', () => {
    const error = new VoiceNotHeardError();

    expect(error.code).toBe('ASSISTANT_VOICE_NOT_HEARD');
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.userTitle).toBe(
      'No se oyó voz suficiente. Lee el texto completo, a la distancia de una consulta.',
    );
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-311 answers ASSISTANT_VOICE_UNAVAILABLE as a retryable 503 with the reason', () => {
    const error = new VoiceUnavailableError('falta el modelo de voz');

    expect(error.code).toBe('ASSISTANT_VOICE_UNAVAILABLE');
    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.isRetryable).toBe(true);
    expect(error.userTitle).toBe(
      'No se puede registrar la voz ahora: falta el modelo de voz',
    );
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-313 answers ASSISTANT_VOICEPRINT_MISSING as a 409 that says where to register', () => {
    const error = new VoiceprintMissingError();

    expect(error.code).toBe('ASSISTANT_VOICEPRINT_MISSING');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toContain('«Mi voz»');
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-317 answers ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND as a 404', () => {
    const error = new TranscriptLineNotFoundError();

    expect(error.code).toBe('ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND');
    expect(error).toBeInstanceOf(NotFoundError);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-424 answers ASSISTANT_TRANSCRIPT_SIGNED as a 409, saying the attention is signed', () => {
    const error = new TranscriptSignedError();

    expect(error.code).toBe('ASSISTANT_TRANSCRIPT_SIGNED');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toMatch(/firmada/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});
