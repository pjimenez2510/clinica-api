import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import { AssistantRecordingNotAuthorizedError } from '../domain/assistant.errors';

import type { LlmClient } from './llm-client.port';

/**
 * AS-573 (AS-169). The model, for a reading of what the patient said: the
 * authorization to record is asked again right before each call, not only
 * when the reading began, so one revoked while it was prepared sends nothing.
 */
export function whileAuthorized(
  llm: LlmClient,
  recording: RecordingAuthorization,
  patientId: string,
): LlmClient {
  return {
    generate: async (request) => {
      if (!(await recording.isAuthorized(patientId))) {
        throw new AssistantRecordingNotAuthorizedError();
      }
      return llm.generate(request);
    },
  };
}
