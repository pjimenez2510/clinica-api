import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';

import type { LlmClient } from '../../../shared/language-model/llm-client.port';

/**
 * AS-573 (AS-169). The model, for a reading of what the patient said: the
 * authorization to record is asked again right before each call, not only
 * when the reading began, so one revoked while it was prepared sends nothing
 * — and again before the routing passes it to the next provider.
 */
export function whileAuthorized(
  llm: LlmClient,
  recording: RecordingAuthorization,
  patientId: string,
): LlmClient {
  const standing = async () => {
    if (!(await recording.isAuthorized(patientId))) {
      throw new AssistantRecordingNotAuthorizedError();
    }
  };
  return {
    generate: async (request) => {
      await standing();
      return llm.generate({ ...request, beforeRetry: standing });
    },
  };
}
