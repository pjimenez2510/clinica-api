import { DEFAULT_LIVE_EVENTS_CHANNEL, type Env } from '../config/env.schema';

/** The port of the installation's own API (and of the author's, by the tunnel). */
const INSTALLATION_PORT = 3000;

/**
 * AU-058. An API on another port — a branch, a test — that publishes on the
 * default channel of a Redis shares it with the installation's API: Redis
 * pub/sub ignores the logical database, and the installation's screens would
 * receive every warning (18-10-2026). Said at startup, never refused: the
 * channel is the operator's choice.
 */
export function liveChannelWarning(
  env: Pick<Env, 'NODE_ENV' | 'PORT' | 'REDIS_URL' | 'LIVE_EVENTS_CHANNEL'>,
): string | undefined {
  // An installation chooses its own port; the warning is for development.
  if (env.NODE_ENV === 'production') return undefined;
  if (!env.REDIS_URL) return undefined;
  if (env.PORT === INSTALLATION_PORT) return undefined;
  if (env.LIVE_EVENTS_CHANNEL !== DEFAULT_LIVE_EVENTS_CHANNEL) return undefined;
  return 'LIVE_EVENTS_CHANNEL is the default one on a shared Redis: the live events of this API reach the screens of the API on port 3000. Give this .env a channel of its own.';
}
