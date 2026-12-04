import { describe, expect, it } from 'vitest';

import {
  ConflictError,
  ExternalServiceError,
  ForbiddenError,
  NotFoundError,
  QuotaExceededError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';
import { DOMAIN_ERROR_CODES } from '../../../shared/domain/errors/error-catalogue';

import {
  AssistantAllergyCheckFailedError,
  AssistantExportNotRecordedError,
  AssistantDraftCancelledError,
  AssistantAllergyContraindicationError,
  AssistantPrescriptionLineNotReadyError,
  SuggestionPrescriptionMismatchError,
  SuggestionOrderMismatchError,
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNoteEmptyError,
  AssistantNotConfiguredError,
  AssistantNotEncounterOwnerError,
  AssistantProposalNotKeptError,
  AssistantSpendingCeilingReachedError,
  SuggestionChartMismatchError,
  SuggestionDiagnosisMismatchError,
  LlmCallFailed,
  SuggestionAlreadyDecidedError,
  SuggestionInvalidError,
  SuggestionNotFoundError,
  ListeningFailedError,
  ListeningNotOpenError,
  ListeningUnavailableError,
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
  AssistantNoteNotOpenError,
  AssistantDraftInterruptedError,
  AssistantDraftFailedError,
  AssistantDraftRetryLimitError,
  ClinicalHistoryChartNotOpenError,
  DictationNotHeardError,
  AssistantOtherInstanceError,
  DictationUnavailableError,
  TranscriptLineNotFoundError,
  TranscriptSignedError,
  AssistantDraftTranscriptChangedError,
  TranscriptTurnMovedError,
  VoiceNotHeardError,
  VoiceprintConsentRequiredError,
  VoiceprintMissingError,
  VoiceUnavailableError,
} from './assistant.errors';

/**
 * The error contract: stable code, the category that decides the HTTP status
 * (`problem-details.filter.ts`: a retryable external failure is 503, any other
 * 502; a quota is 429), and a sentence the user can act on.
 */
describe('assistant errors', () => {
  it('AS-006 answers ASSISTANT_NOT_CONFIGURED as a non-retryable external failure', () => {
    const error = new AssistantNotConfiguredError();

    expect(error.code).toBe('ASSISTANT_NOT_CONFIGURED');
    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.isRetryable).toBe(false);
    expect(error.userTitle).toMatch(/asistente/i);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-007 AS-008 answers ASSISTANT_PROVIDER_FAILED, retryable only when no provider could attend', () => {
    const unavailable = new LlmCallFailed('gemini', 'provider-error', {
      model: 'm',
      raw: null,
      status: 503,
    });
    const badAnswer = new LlmCallFailed('gemini', 'invalid-answer', {
      model: 'm',
      raw: '{}',
    });

    for (const error of [unavailable, badAnswer]) {
      expect(error.code).toBe('ASSISTANT_PROVIDER_FAILED');
      expect(error).toBeInstanceOf(ExternalServiceError);
      expect(error.userTitle).toMatch(/asistente/i);
    }
    expect(unavailable.isRetryable).toBe(true);
    expect(badAnswer.isRetryable).toBe(false);
    expect(DOMAIN_ERROR_CODES).toContain('ASSISTANT_PROVIDER_FAILED');
  });

  it('AS-017 answers ASSISTANT_SPENDING_CEILING_REACHED as a quota', () => {
    const error = new AssistantSpendingCeilingReachedError();

    expect(error.code).toBe('ASSISTANT_SPENDING_CEILING_REACHED');
    expect(error).toBeInstanceOf(QuotaExceededError);
    expect(error.userTitle).toMatch(/gasto/i);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-023 answers SUGGESTION_ALREADY_DECIDED as a conflict', () => {
    const error = new SuggestionAlreadyDecidedError();

    expect(error.code).toBe('SUGGESTION_ALREADY_DECIDED');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toBe(
      'Esta propuesta ya se aceptó o se descartó. Recargue para ver lo que quedó',
    );
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-023 answers SUGGESTION_NOT_FOUND as a 404 that says what to do', () => {
    const error = new SuggestionNotFoundError();

    expect(error.code).toBe('SUGGESTION_NOT_FOUND');
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.userTitle).toBe(
      'No se encontró la propuesta del asistente. Recargue la atención',
    );
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-020 answers SUGGESTION_INVALID as a 422 that says what to do, without the content', () => {
    const error = new SuggestionInvalidError('source');

    expect(error.code).toBe('SUGGESTION_INVALID');
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.userTitle).toBe(
      'La propuesta del asistente no se pudo guardar. Vuelva a pedirla',
    );
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-019 never puts the text of the call in a message', () => {
    const prompt = 'Paciente refiere dolor torácico desde ayer';
    const error = new LlmCallFailed('gemini', 'invalid-answer', {
      model: 'm',
      raw: prompt,
    });

    expect(error.message).not.toContain(prompt);
    expect(error.userTitle).not.toContain(prompt);
    expect(JSON.stringify(error.params)).not.toContain(prompt);
    // The raw answer stays reachable for the exchange log, but no serializer sees it.
    expect(error.received.raw).toBe(prompt);
    expect(Object.keys(error)).not.toContain('received');
    expect(JSON.stringify(error)).not.toContain(prompt);
  });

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
    [
      'AS-200',
      () => new ClinicalHistoryChartNotOpenError(),
      'CLINICAL_HISTORY_CHART_NOT_OPEN',
      ConflictError,
      /historia clínica abierta/,
    ],
    [
      'AS-028',
      () => new AssistantNoteEmptyError(),
      'ASSISTANT_NOTE_EMPTY',
      ValidationError,
      /nota/,
    ],
    [
      'AS-037',
      () => new SuggestionDiagnosisMismatchError(),
      'SUGGESTION_DIAGNOSIS_MISMATCH',
      ValidationError,
      /diagnóstico/,
    ],
    [
      'AS-265',
      () => new SuggestionChartMismatchError(),
      'SUGGESTION_CHART_MISMATCH',
      ValidationError,
      /para este paciente/,
    ],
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
    [
      'AS-086',
      () => new AssistantNoteNotOpenError(),
      'ASSISTANT_NOTE_NOT_OPEN',
      ConflictError,
      /Abrir nota clínica/,
    ],
    [
      'AS-093',
      () => new AssistantDraftInterruptedError(),
      'ASSISTANT_DRAFT_INTERRUPTED',
      ExternalServiceError,
      /Vuelva a pedir/,
    ],
    [
      'AS-093',
      () => new AssistantDraftFailedError(),
      'ASSISTANT_DRAFT_FAILED',
      ExternalServiceError,
      /Vuelva a pedirlo/,
    ],
    [
      'AS-093',
      () => new AssistantDraftRetryLimitError(),
      'ASSISTANT_DRAFT_RETRY_LIMIT',
      QuotaExceededError,
      /falló tres veces/,
    ],
    [
      'AS-147',
      () => new AssistantDraftCancelledError(),
      'ASSISTANT_DRAFT_CANCELLED',
      ConflictError,
      /volver a pedirlo/,
    ],
    [
      'AS-680',
      () => new AssistantDraftTranscriptChangedError(),
      'ASSISTANT_DRAFT_TRANSCRIPT_CHANGED',
      ConflictError,
      /cambió/,
    ],
    [
      'AS-683',
      () => new TranscriptTurnMovedError(),
      'ASSISTANT_TRANSCRIPT_TURN_MOVED',
      ConflictError,
      /vuelva a tocar/,
    ],
    [
      'AS-040',
      () => new AssistantProposalNotKeptError(),
      'ASSISTANT_PROPOSAL_NOT_KEPT',
      ExternalServiceError,
      /Vuelva a pedir/,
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

  it('AS-621 answers ASSISTANT_EXPORT_NOT_RECORDED as a retryable 503 that says the assistant is not available', () => {
    const error = new AssistantExportNotRecordedError();

    expect(error.code).toBe('ASSISTANT_EXPORT_NOT_RECORDED');
    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.isRetryable).toBe(true);
    expect(error.userTitle).toMatch(/no está disponible en este momento/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-619 answers ASSISTANT_OTHER_INSTANCE as a retryable 503 when another instance holds the lock', () => {
    const error = new AssistantOtherInstanceError();

    expect(error.code).toBe('ASSISTANT_OTHER_INSTANCE');
    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.isRetryable).toBe(true);
    expect(error.userTitle).toMatch(/Vuelva a intentarlo/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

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

  it('AS-040 a proposal that could not be kept may be asked for again', () => {
    expect(new AssistantProposalNotKeptError().isRetryable).toBe(true);
  });

  it('AS-070 answers ASSISTANT_ALLERGY_CHECK_FAILED as a retryable 503 that says nothing was proposed', () => {
    const error = new AssistantAllergyCheckFailedError();

    expect(error.code).toBe('ASSISTANT_ALLERGY_CHECK_FAILED');
    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.isRetryable).toBe(true);
    expect(error.userTitle).toMatch(/alergias/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-071 AS-073 answers ASSISTANT_ALLERGY_CONTRAINDICATION as a 409 naming the lines by id, no medicine', () => {
    const error = new AssistantAllergyContraindicationError(['s-1', 's-2']);

    expect(error).toBeInstanceOf(ConflictError);
    expect(error.code).toBe('ASSISTANT_ALLERGY_CONTRAINDICATION');
    expect(error.fieldErrors?.map((each) => each.field)).toEqual(['suggestions.s-1', 'suggestions.s-2']); // prettier-ignore
    expect(JSON.stringify(error)).not.toMatch(/amoxi|penici/i);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-073 answers ASSISTANT_PRESCRIPTION_LINE_NOT_READY as a 422 naming the lines', () => {
    const error = new AssistantPrescriptionLineNotReadyError(['s-9']);

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fieldErrors?.[0]?.field).toBe('suggestions.s-9');
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-074 answers SUGGESTION_PRESCRIPTION_MISMATCH as a 422', () => {
    const error = new SuggestionPrescriptionMismatchError();

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe('SUGGESTION_PRESCRIPTION_MISMATCH');
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it('AS-109 answers SUGGESTION_ORDER_MISMATCH as a 422', () => {
    const error = new SuggestionOrderMismatchError();

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe('SUGGESTION_ORDER_MISMATCH');
    expect(error.userTitle).toContain('Recargue la atención');
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });

  it.each([
    [{ kind: 'empty' } as const, /No llegó ninguna grabación/],
    [{ kind: 'unreadable' } as const, /No se pudo leer la grabación/],
    [{ kind: 'silent', seconds: 0.6 } as const, /Solo llegaron 0,6 s/],
    [
      { kind: 'silent', seconds: 7.25 } as const,
      /Llegaron 7,3 s de grabación pero no se oyó ninguna voz/,
    ],
  ])(
    'AS-186 answers ASSISTANT_DICTATION_NOT_HEARD as a 422 that says what to do (%o)',
    (heard, title) => {
      const error = new DictationNotHeardError(heard);

      expect(error.code).toBe('ASSISTANT_DICTATION_NOT_HEARD');
      expect(error).toBeInstanceOf(ValidationError);
      expect(error.userTitle).toMatch(title);
      expect(DOMAIN_ERROR_CODES).toContain(error.code);
    },
  );

  it.each([
    ['no-recognizer', /no está instalado/],
    ['unreachable', /no responde/],
  ] as const)(
    'AS-186 answers ASSISTANT_DICTATION_UNAVAILABLE as a retryable 503 when %s',
    (reason, title) => {
      const error = new DictationUnavailableError(reason);

      expect(error.code).toBe('ASSISTANT_DICTATION_UNAVAILABLE');
      expect(error).toBeInstanceOf(ExternalServiceError);
      expect(error.isRetryable).toBe(true);
      expect(error.userTitle).toMatch(title);
      expect(error.userTitle).toMatch(/escriba los signos/);
      expect(error.message).toBe(
        `clinica-ai cannot transcribe the dictation: ${reason}`,
      );
      expect(DOMAIN_ERROR_CODES).toContain(error.code);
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
