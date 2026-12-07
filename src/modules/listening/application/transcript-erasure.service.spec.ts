import { describe, expect, it, vi } from 'vitest';

import { Principal } from '../../../shared/authorisation/principal';
import { SiteScopeDeniedError } from '../../../shared/authorisation/site-scope';

import type { ListeningAudioService } from './listening-audio.service';
import type { TranscriptErasureStore } from './transcript-erasure.port';
import { TranscriptErasureService } from './transcript-erasure.service';

const NORTH = '01900000-0000-7000-8000-000000000001';
const SOUTH = '01900000-0000-7000-8000-000000000002';
const AT = new Date(0);

function store() {
  const fakes = {
    stored: vi.fn().mockResolvedValue({
      encounters: 1,
      segments: 3,
      exchanges: 1,
      words: 0,
      inProgress: 0,
      lastErasedAt: null,
    }),
    erase: vi.fn().mockResolvedValue({
      id: 'e',
      erasedAt: AT,
      encounters: 1,
      segments: 3,
      exchanges: 1,
    }),
    erasedAt: vi.fn().mockResolvedValue(null),
  };
  return { ...fakes, port: fakes as TranscriptErasureStore };
}

const admin = (siteId: string | null) =>
  new Principal('u-1', [
    { roleCode: 'ADMIN', siteId, permissions: ['assistant:erase-transcripts'] },
  ]);

describe('TranscriptErasureService (AS-520 a AS-522)', () => {
  it('AS-520 erases the site asked for, with the clock and who asked', async () => {
    const kept = store();
    const service = new TranscriptErasureService(kept.port, () => AT);

    await service.erase(NORTH, { principal: admin(NORTH), ip: '10.0.0.1' });

    expect(kept.erase).toHaveBeenCalledWith(NORTH, AT, {
      userId: 'u-1',
      ip: '10.0.0.1',
      userAgent: undefined,
    });
  });

  it('AS-522 refuses another site with SITE_SCOPE_DENIED and erases nothing', async () => {
    const kept = store();
    const service = new TranscriptErasureService(kept.port, () => AT);

    await expect(
      service.erase(SOUTH, { principal: admin(NORTH) }),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    await expect(service.stored(SOUTH, admin(NORTH))).rejects.toBeInstanceOf(
      SiteScopeDeniedError,
    );
    expect(kept.erase).not.toHaveBeenCalled();
  });

  it('AS-521 every site needs the permission at every site', async () => {
    const kept = store();
    const service = new TranscriptErasureService(kept.port, () => AT);

    await expect(
      service.erase(null, { principal: admin(NORTH) }),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    expect(kept.erase).not.toHaveBeenCalled();

    await service.erase(null, { principal: admin(null) });
    expect(kept.erase).toHaveBeenCalledWith(null, AT, expect.anything());
  });

  it('AS-524 counts the site asked for', async () => {
    const kept = store();
    const service = new TranscriptErasureService(kept.port, () => AT);

    await expect(service.stored(NORTH, admin(null))).resolves.toMatchObject({
      segments: 3,
    });
    expect(kept.stored).toHaveBeenCalledWith(NORTH);
  });
});

describe('erasing now also erases the temporary audio (AS-577)', () => {
  function audio(eraseSite = vi.fn().mockResolvedValue(undefined)) {
    return {
      eraseSite,
      port: { eraseSite } as unknown as ListeningAudioService,
    };
  }

  it('AS-577 erases the audio of the same site, as who asked, after the transcripts', async () => {
    const kept = store();
    const sound = audio();
    const service = new TranscriptErasureService(
      kept.port,
      () => AT,
      sound.port,
    );

    await service.erase(NORTH, { principal: admin(NORTH) });

    expect(sound.eraseSite).toHaveBeenCalledWith(NORTH, 'u-1');
    expect(kept.erase.mock.invocationCallOrder[0]).toBeLessThan(
      sound.eraseSite.mock.invocationCallOrder[0]!,
    );
  });

  it('AS-577 every site, with no site named', async () => {
    const kept = store();
    const sound = audio();
    const service = new TranscriptErasureService(
      kept.port,
      () => AT,
      sound.port,
    );

    await service.erase(null, { principal: admin(null) });

    expect(sound.eraseSite).toHaveBeenCalledWith(null, 'u-1');
  });

  it('AS-579 the audio failing does not undo nor fail the erasure of the transcripts', async () => {
    const kept = store();
    const sound = audio(vi.fn().mockRejectedValue(new Error('down')));
    const service = new TranscriptErasureService(
      kept.port,
      () => AT,
      sound.port,
    );

    await expect(
      service.erase(NORTH, { principal: admin(NORTH) }),
    ).resolves.toMatchObject({ segments: 3 });
  });

  it('AS-522 refused, the audio is not touched either', async () => {
    const kept = store();
    const sound = audio();
    const service = new TranscriptErasureService(
      kept.port,
      () => AT,
      sound.port,
    );

    await expect(
      service.erase(SOUTH, { principal: admin(NORTH) }),
    ).rejects.toBeInstanceOf(SiteScopeDeniedError);
    expect(sound.eraseSite).not.toHaveBeenCalled();
  });
});
