import { describe, expect, it, vi } from 'vitest';

import { AssistantEncounterNotFoundError } from '../../../shared/domain/errors/encounter-access.errors';

import {
  AssistantStatusService,
  STATUS_PROBE_TTL_MS,
} from './assistant-status.service';

import type { ServiceProbe } from '../../../shared/language-model/service-probe.port';
const ENCOUNTER = {
  id: 'enc-1',
  patientId: 'pat-1',
  siteId: 'site-1',
  practitionerUserId: 'user-1',
  status: 'OPEN' as const,
  clinicalDate: new Date().toISOString().slice(0, 10),
};

function service(options: {
  probe?: ServiceProbe['probe'];
  headroom?: 'ok' | 'ceiling' | 'not-configured';
  demo?: boolean;
  enabledSites?: string[];
  encounter?: typeof ENCOUNTER | null;
  now?: () => number;
}) {
  const probe = vi.fn(
    options.probe ??
      (() => Promise.resolve({ reachable: true, speech: 'ok' as const })),
  );
  let instant = 0;
  const clock = options.now ?? (() => instant);
  const subject = new AssistantStatusService(
    {
      encounter: vi.fn(() =>
        Promise.resolve(
          options.encounter === undefined ? ENCOUNTER : options.encounter,
        ),
      ),
    },
    { probe },
    { headroom: () => Promise.resolve(options.headroom ?? 'ok') },
    { enabledSites: () => Promise.resolve(options.enabledSites ?? ['site-1']) },
    options.demo ?? false,
    () => new Date(clock()),
  );
  return {
    subject,
    probe,
    advance: (ms: number) => {
      instant += ms;
    },
  };
}

describe('AssistantStatusService', () => {
  it('AS-548 everything answering: active, service ok, speech ok, not the demo', async () => {
    const { subject } = service({});

    await expect(subject.status('enc-1', 'all')).resolves.toEqual({
      active: true,
      service: 'ok',
      speech: 'ok',
      demo: false,
    });
  });

  it('AS-548 clinica-ai not answering: service and speech unreachable', async () => {
    const { subject } = service({
      probe: () => Promise.resolve({ reachable: false, speech: 'unreachable' }),
    });

    await expect(subject.status('enc-1', 'all')).resolves.toMatchObject({
      service: 'unreachable',
      speech: 'unreachable',
    });
  });

  it('AS-548 the month at its ceiling, or no chain: said without calling a model', async () => {
    await expect(
      service({ headroom: 'ceiling' }).subject.status('enc-1', 'all'),
    ).resolves.toMatchObject({ service: 'ceiling', speech: 'ok' });
    await expect(
      service({ headroom: 'not-configured' }).subject.status('enc-1', 'all'),
    ).resolves.toMatchObject({ service: 'not-configured' });
  });

  it('AS-548 clinica-ai down wins over the ceiling: nothing can be asked either way', async () => {
    const { subject } = service({
      headroom: 'ceiling',
      probe: () => Promise.resolve({ reachable: false, speech: 'unreachable' }),
    });

    await expect(subject.status('enc-1', 'all')).resolves.toMatchObject({
      service: 'unreachable',
    });
  });

  it('AS-548 the speech of /v1/status passes as it is: no recogniser, no voice detection', async () => {
    const { subject } = service({
      probe: () =>
        Promise.resolve({ reachable: true, speech: 'no-voice-detection' }),
    });

    await expect(subject.status('enc-1', 'all')).resolves.toMatchObject({
      service: 'ok',
      speech: 'no-voice-detection',
    });
  });

  it('AS-548 in the demonstration the text does not depend on clinica-ai: its pseudonymiser is the fake', async () => {
    const { subject } = service({
      demo: true,
      probe: () => Promise.resolve({ reachable: false, speech: 'unreachable' }),
    });

    await expect(subject.status('enc-1', 'all')).resolves.toEqual({
      active: true,
      service: 'ok',
      speech: 'unreachable',
      demo: true,
    });
  });

  it('AS-548 two readings within 15 s probe clinica-ai once; after, again (control)', async () => {
    const { subject, probe, advance } = service({});

    await subject.status('enc-1', 'all');
    advance(STATUS_PROBE_TTL_MS - 1);
    await subject.status('enc-1', 'all');
    expect(probe).toHaveBeenCalledTimes(1);

    advance(1);
    await subject.status('enc-1', 'all');
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('AS-548 readings at once share one probe in flight', async () => {
    const { subject, probe } = service({});

    await Promise.all([
      subject.status('enc-1', 'all'),
      subject.status('enc-1', 'all'),
    ]);

    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('AS-548 a probe that throws reads as unreachable, and is not kept', async () => {
    let calls = 0;
    const { subject } = service({
      probe: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error('boom'))
          : Promise.resolve({ reachable: true, speech: 'ok' });
      },
    });

    await expect(subject.status('enc-1', 'all')).resolves.toMatchObject({
      service: 'unreachable',
      speech: 'unreachable',
    });
    await expect(subject.status('enc-1', 'all')).resolves.toMatchObject({
      service: 'ok',
    });
  });

  it('AS-548 AS-161 a site with the assistant off: active false', async () => {
    const { subject } = service({ enabledSites: ['site-2'] });

    await expect(subject.status('enc-1', 'all')).resolves.toMatchObject({
      active: false,
    });
  });

  it('AS-548 EN-121 an attention out of reach answers like an absent one', async () => {
    const { subject, probe } = service({ encounter: null });

    await expect(subject.status('enc-1', ['site-9'])).rejects.toBeInstanceOf(
      AssistantEncounterNotFoundError,
    );
    expect(probe).not.toHaveBeenCalled();
  });
});
