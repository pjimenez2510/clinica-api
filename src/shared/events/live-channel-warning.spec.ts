import { describe, expect, it } from 'vitest';

import { liveChannelWarning } from './live-channel-warning';

/**
 * 18-10-2026: the APIs of the branches and of the tests shared the
 * development Redis and the default channel with the author's API on :3000,
 * and its screen received their warnings. A branch's API says so at startup.
 */
describe('the startup warning about a shared live-events channel', () => {
  const branch = {
    NODE_ENV: 'development' as const,
    PORT: 3420,
    REDIS_URL: 'redis://localhost:6379',
    LIVE_EVENTS_CHANNEL: 'clinica:live-events',
  };

  it('AU-058 warns an API on another port that publishes on the default channel of a Redis', () => {
    expect(liveChannelWarning(branch)).toMatch(/LIVE_EVENTS_CHANNEL/);
  });

  it('AU-058 stays quiet on port 3000, the installation itself', () => {
    expect(liveChannelWarning({ ...branch, PORT: 3000 })).toBeUndefined();
  });

  it('AU-058 stays quiet with a channel of its own', () => {
    expect(
      liveChannelWarning({
        ...branch,
        LIVE_EVENTS_CHANNEL: 'clinica:live-events:canal-vivo',
      }),
    ).toBeUndefined();
  });

  it('AU-058 stays quiet in production, whatever its port', () => {
    expect(
      liveChannelWarning({ ...branch, NODE_ENV: 'production' }),
    ).toBeUndefined();
  });

  it('AU-058 stays quiet without Redis: the bus is the process', () => {
    expect(
      liveChannelWarning({ ...branch, REDIS_URL: undefined }),
    ).toBeUndefined();
  });
});
