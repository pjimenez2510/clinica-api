import {
  ConflictError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';

import type { UnavailableReason } from './listening';

/*
 * The errors only the listening answers (audit A11, third cut): moved from
 * `assistant.errors.ts` without touching them. Same code, status and text.
 */

const UNAVAILABLE_TITLES: Record<UnavailableReason, string> = {
  'no-recognizer':
    'El reconocimiento de voz no está instalado en este equipo. La consulta sigue sin escucha',
  'no-voice-detection':
    'Falta el detector de voz del reconocimiento: sin él se escribirían frases que nadie dijo. La consulta sigue sin escucha',
  unreachable:
    'El reconocimiento de voz no responde. Vuelva a intentarlo en unos minutos o siga sin escucha',
};

/**
 * AS-048. `clinica-ai` cannot listen: it is not installed, it has no voice
 * detector (whisper would write sentences nobody said), or it does not
 * answer. Nothing is opened.
 */
export class ListeningUnavailableError extends ExternalServiceError {
  readonly code = 'ASSISTANT_LISTENING_UNAVAILABLE';
  readonly service = 'clinica-ai';
  readonly isRetryable: boolean;
  override readonly userTitle: string;

  constructor(readonly reason: UnavailableReason) {
    super(`clinica-ai cannot listen: ${reason}`, { reason });
    this.isRetryable = reason === 'unreachable';
    this.userTitle = UNAVAILABLE_TITLES[reason];
  }
}

/** AS-049. A pause, or a frame, on a channel that is not listening. */
export class ListeningNotOpenError extends ConflictError {
  readonly code = 'ASSISTANT_LISTENING_NOT_OPEN';
  override readonly userTitle =
    'La escucha no está abierta en esta pantalla. Pulse «Escuchar»';

  constructor() {
    super('No listening is open on this channel');
  }
}

/**
 * AS-058. A command of the listening failed for a reason that is not the
 * physician's to know (the database, a bug): the screen says it could not,
 * and the log keeps the error's name, never what was said.
 */
export class ListeningFailedError extends ExternalServiceError {
  readonly code = 'ASSISTANT_LISTENING_FAILED';
  readonly service = 'listening';
  readonly isRetryable = true;
  override readonly userTitle =
    'No se pudo usar la escucha. Vuelva a intentarlo';

  constructor() {
    super('A listening command failed');
  }
}

/**
 * AS-240, AS-244 (B3, revisión). The consultation's listening has begun: what
 * is said from now on is the consultation, which only its professional hears
 * (D-247 §3), never the preparation, which whoever prepares reads.
 */
export class AssistantPreparationOverError extends ConflictError {
  readonly code = 'ASSISTANT_PREPARATION_OVER';
  override readonly userTitle =
    'La consulta ya empezó a escucharse: dicte o escriba los signos';

  constructor() {
    super('The consultation listening of this attention has begun');
  }
}

/**
 * AS-310. The recording of a voice arrived without its owner's consent: a
 * voiceprint is biometric data (LOPDP art. 26), and nothing is sent on.
 */
export class VoiceprintConsentRequiredError extends ValidationError {
  readonly code = 'ASSISTANT_VOICEPRINT_CONSENT_REQUIRED';
  override readonly userTitle =
    'Para registrar su voz, marque que consiente que se guarde su huella de voz';

  constructor() {
    super('A voiceprint was sent without consent');
  }
}

/** AS-311. Fewer than ten phrases with voice: the voiceprint would say little. */
export class VoiceNotHeardError extends ValidationError {
  readonly code = 'ASSISTANT_VOICE_NOT_HEARD';
  override readonly userTitle =
    'No se oyó voz suficiente. Lee el texto completo, a la distancia de una consulta.';

  constructor() {
    super('Not enough voice was heard for a voiceprint');
  }
}

/**
 * AS-311, AS-313. `clinica-ai` or its voice model is not there. The reason is
 * `clinica-ai`'s own sentence, never anything of the recording.
 */
export class VoiceUnavailableError extends ExternalServiceError {
  readonly code = 'ASSISTANT_VOICE_UNAVAILABLE';
  readonly service = 'clinica-ai';
  readonly isRetryable = true;
  override readonly userTitle: string;

  constructor(readonly reason: string) {
    super('clinica-ai cannot make a voiceprint');
    this.userTitle = `No se puede registrar la voz ahora: ${reason}`;
  }
}

/** AS-313. «Distinguir mi voz» needs a voice registered first. */
export class VoiceprintMissingError extends ConflictError {
  readonly code = 'ASSISTANT_VOICEPRINT_MISSING';
  override readonly userTitle =
    'Registre su voz en «Mi voz» antes de encender «Distinguir mi voz de la del paciente»';

  constructor() {
    super('No voiceprint is registered');
  }
}

/** AS-317. The line whose speaker is corrected is not in that listening. */
export class TranscriptLineNotFoundError extends NotFoundError {
  readonly code = 'ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND';
  override readonly userTitle =
    'No se encontró esa línea de la transcripción. Recargue la escucha';

  constructor() {
    super('Transcript line not found');
  }
}

/**
 * AS-683. The turn whose speaker is corrected is now inside another one:
 * another correction merged it. Nothing is changed; the screen reads again.
 */
export class TranscriptTurnMovedError extends ConflictError {
  readonly code = 'ASSISTANT_TRANSCRIPT_TURN_MOVED';
  override readonly userTitle =
    'La conversación cambió: esa línea ahora es parte de otra. Revise la conversación y vuelva a tocar la línea';

  constructor() {
    super('The turn was merged into another one');
  }
}

/**
 * AS-424 (D-269 §3). Who said each line is part of what the physician
 * signed: once the 002 is signed, it closes like the rest of the note.
 */
export class TranscriptSignedError extends ConflictError {
  readonly code = 'ASSISTANT_TRANSCRIPT_SIGNED';
  override readonly userTitle =
    'La atención ya está firmada: quién dijo cada línea ya no se corrige';

  constructor() {
    super('The attention is signed: the transcript labels are closed');
  }
}
