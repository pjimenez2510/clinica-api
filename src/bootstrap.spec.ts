import type { NestExpressApplication } from '@nestjs/platform-express';
import { describe, expect, it, vi } from 'vitest';

import { configureApp } from './bootstrap';
import { LIVE_ANNOUNCES_HEADER } from './shared/events/announces-clinical-change';

/**
 * What `configureApp` asks of CORS, through an app that only records. The
 * browser reads a response header from another origin only when CORS
 * exposes it: without `X-Live-Announces` there, the screen on :3001 never
 * sees it, and EN-308 stops working without anything turning red.
 */
function corsOf(): { exposedHeaders?: string[] } {
  const env: Record<string, unknown> = {
    NODE_ENV: 'production',
    TRUST_PROXY_HOPS: 1,
    CORS_ORIGINS: ['http://localhost:3001'],
  };
  let cors: { exposedHeaders?: string[] } = {};
  const app = new Proxy(
    {},
    {
      get: (_target, name) => {
        if (name === 'get') return () => ({ get: (key: string) => env[key] });
        if (name === 'enableCors') {
          return (options: typeof cors) => {
            cors = options;
          };
        }
        return vi.fn();
      },
    },
  ) as NestExpressApplication;
  configureApp(app);
  return cors;
}

describe('configureApp', () => {
  it('EN-307: CORS expone `X-Live-Announces` al navegador, junto a lo que ya exponía', () => {
    const { exposedHeaders } = corsOf();

    expect(exposedHeaders).toContain(LIVE_ANNOUNCES_HEADER);
    // Control positivo: the list read is the real one.
    expect(exposedHeaders).toContain('X-Request-Id');
  });
});
