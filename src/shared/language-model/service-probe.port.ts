/** AS-048. What `/v1/status` of `clinica-ai` says of speech, or that it did not answer. */
export type SpeechState =
  'ok' | 'no-recognizer' | 'no-voice-detection' | 'unreachable';

/** AS-548. One reading of `clinica-ai`'s `/v1/status`; never throws for a service that is down. */
export interface ServiceProbe {
  probe(): Promise<{ reachable: boolean; speech: SpeechState }>;
}
export const ASSISTANT_SERVICE_PROBE = Symbol('ASSISTANT_SERVICE_PROBE');
