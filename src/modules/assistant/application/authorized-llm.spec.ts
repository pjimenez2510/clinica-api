import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';

import { whileAuthorized } from './authorized-llm';
import {
  instruction,
  type LlmAnswer,
  type LlmClient,
  type LlmRequest,
  type PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';

function model() {
  const sent: LlmRequest<z.ZodType>[] = [];
  const client: LlmClient = {
    generate<Shape extends z.ZodType>(request: LlmRequest<Shape>) {
      sent.push(request);
      return Promise.resolve({ value: { ok: true }, provider: 'fake', model: 'fake', requestId: 'r', runId: 'run-1' } as LlmAnswer<z.infer<Shape>>); // prettier-ignore
    },
  };
  return { client, sent };
}

function recording(standing: boolean) {
  const asked: string[] = [];
  const port: RecordingAuthorization = {
    isAuthorized: (patientId) => {
      asked.push(patientId);
      return Promise.resolve(standing);
    },
    grant: () => Promise.reject(new Error('nothing is granted here')),
  };
  return { port, asked };
}

const REQUEST = {
  tier: 'quality',
  purpose: 'note-draft',
  system: instruction`Redacta.`,
  prompt: '[L1] Me duele la garganta.' as PseudonymizedText,
  schema: {} as z.ZodType,
} as unknown as LlmRequest<z.ZodType>;

describe('whileAuthorized — the authorization asked right before the model (AS-573)', () => {
  it('AS-573 revoked: the model is not called and the reading is refused as without it', async () => {
    const llm = model();
    const revoked = recording(false);

    await expect(whileAuthorized(llm.client, revoked.port, 'pat-1').generate(REQUEST)).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(llm.sent).toHaveLength(0);
    expect(revoked.asked).toEqual(['pat-1']);
  });

  it('AS-573 standing: the model is called with the request as it came, and asked again on each call', async () => {
    const llm = model();
    const standing = recording(true);
    const gated = whileAuthorized(llm.client, standing.port, 'pat-1');

    await expect(gated.generate(REQUEST)).resolves.toMatchObject({ runId: 'run-1' }); // prettier-ignore
    await gated.generate(REQUEST);
    expect(llm.sent).toEqual([expect.objectContaining(REQUEST), expect.objectContaining(REQUEST)]); // prettier-ignore
    expect(standing.asked).toEqual(['pat-1', 'pat-1']);
  });

  it('AS-573 the routing asks it again before the next provider: revoked by then, it is refused there', async () => {
    let authorized = true;
    const llm = model();
    const gated = whileAuthorized(llm.client, { isAuthorized: () => Promise.resolve(authorized), grant: () => Promise.reject(new Error('no')) }, 'pat-1'); // prettier-ignore

    await gated.generate(REQUEST);
    const beforeRetry = llm.sent[0]!.beforeRetry!;
    await expect(beforeRetry()).resolves.toBeUndefined();
    authorized = false;
    await expect(beforeRetry()).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
  });
});
