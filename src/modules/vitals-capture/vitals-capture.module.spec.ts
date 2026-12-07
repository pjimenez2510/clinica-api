import { describe, expect, it, vi } from 'vitest';

import {
  PREPARATION_VITALS_READING,
  type PreparationVitalsReading,
} from '../../shared/contracts/preparation-vitals-reading.port';
import type { PreparationReadingService } from './application/preparation-reading.service';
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
