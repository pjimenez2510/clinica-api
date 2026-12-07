import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import {
  PREPARATION_VITALS_READING,
  type PreparationVitalsReading,
} from '../../shared/contracts/preparation-vitals-reading.port';
import {
  DEMO_LLM_ANSWERS,
  type DemoAnswers,
} from '../../shared/language-model/demo-script.port';
import { PREPARATION_PURPOSE } from '../../shared/language-model/preparation-purpose';
import { CONSULTATION_VITALS_PURPOSE } from './application/consultation-vitals.prompts';
import type { PreparationReadingService } from './application/preparation-reading.service';
import { AssistantPreparationReadingController } from './assistant-preparation-reading.controller';
import { VitalsCaptureDemoModule } from './vitals-capture-demo.module';
import { VitalsCaptureModule } from './vitals-capture.module';

type Factory = {
  provide?: unknown;
  useFactory?: (...args: unknown[]) => unknown;
};

const portFactory = (): Factory['useFactory'] => {
  const providers = Reflect.getMetadata('providers', VitalsCaptureModule) as Factory[]; // prettier-ignore
  return providers.find((p) => p.provide === PREPARATION_VITALS_READING)?.useFactory; // prettier-ignore
};

describe('what vitals-capture serves and lends (audit A11, fourth cut)', () => {
  it('AS-180 AS-245 AS-427 serves the dictated, the preparation read and the consultation read for Signos', () => {
    const controllers = (Reflect.getMetadata('controllers', VitalsCaptureModule) as { name: string }[]).map((c) => c.name); // prettier-ignore
    expect(controllers.sort()).toEqual(['AssistantConsultationVitalsController', 'AssistantPreparationReadingController', 'AssistantVitalsDictationController']); // prettier-ignore
  });

  it('AS-654 lends only the preparation reading, and is not global', () => {
    expect(Reflect.getMetadata('exports', VitalsCaptureModule)).toEqual([
      PREPARATION_VITALS_READING,
    ]);
    expect(Reflect.getMetadata('__module:global__', VitalsCaptureModule)).toBeUndefined(); // prettier-ignore
  });

  it('AS-654 the port lends the reading alone: nothing it returns, nothing else of the service', async () => {
    const read = vi.fn().mockResolvedValue({ status: 'proposed', reading: {} });
    const service = { read, latest: vi.fn() } as unknown as PreparationReadingService; // prettier-ignore
    const requester = { userId: 'user-1', sites: 'all' as const };

    const port = portFactory()!(service) as PreparationVitalsReading;

    expect(Object.keys(port)).toEqual(['read']);
    await expect(port.read('encounter-1', requester)).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledWith('encounter-1', requester); // control: it does read
  });
});

describe('what the fourth cut keeps for the screen and the demonstration', () => {
  it('AS-245 the preparation reading keeps the operationId the web client calls', () => {
    const operation = Reflect.getMetadata('swagger/apiOperation', Object.getOwnPropertyDescriptor(AssistantPreparationReadingController.prototype, 'readPreparation')!.value as object) as { operationId?: string }; // prettier-ignore
    expect(operation.operationId).toBe('AssistantPreparationController_readPreparation_v1'); // prettier-ignore
  });

  it('AS-029 AS-254 AS-432 lends the demonstration both readings of the vital signs, and nothing else', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [VitalsCaptureDemoModule] }).compile(); // prettier-ignore
    const answers = moduleRef.get<DemoAnswers>(DEMO_LLM_ANSWERS);
    expect(Object.keys(answers).sort()).toEqual([CONSULTATION_VITALS_PURPOSE, PREPARATION_PURPOSE].sort()); // prettier-ignore
    for (const answer of Object.values(answers)) expect(typeof answer).toBe('function'); // prettier-ignore
  });
});
