import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * AU-087. The deployed proxy answers 404 to the measurement from outside,
 * before it reaches `reverse_proxy api`. Read from the file that is deployed,
 * the way `postgres-slow-log.spec.ts` reads the compose.
 *
 * LIMIT: Caddy sorts `handle` blocks by their matchers, not by their place in
 * the file, so the text order below is a proxy. `caddy adapt` on this file
 * (30-11-2026, code review) puts `@metrics` before `/api/*`; repeat it after
 * touching the blocks, since the binary is not part of this suite.
 */
function caddyfile(): string {
  return readFileSync(join(process.cwd(), 'deploy/Caddyfile'), 'utf8');
}

/** The matcher's pattern, compiled as Caddy would (RE2, `(?i)` as a flag). */
function metricsMatcher(text: string): RegExp {
  const pattern = /@metrics path_regexp metrics (\S+)/.exec(text)?.[1];
  expect(pattern).toBeDefined();
  const caseless = pattern!.startsWith('(?i)');
  return new RegExp(pattern!.replace(/^\(\?i\)/, ''), caseless ? 'i' : '');
}

describe('AU-087: Caddy cierra /api/v1/metrics desde fuera', () => {
  it('AU-087: la ruta, en cualquier caja, responde 404 antes del proxy a la API', () => {
    const text = caddyfile();
    const matcher = metricsMatcher(text);

    expect(matcher.test('/api/v1/metrics')).toBe(true);
    // Express routes ignore case: /api/v1/METRICS reaches the same handler.
    expect(matcher.test('/api/v1/METRICS')).toBe(true);
    // Control: the rest of the API is not caught by it.
    expect(matcher.test('/api/v1/patients')).toBe(false);

    const handled = text.indexOf('handle @metrics {');
    const proxied = text.indexOf('handle /api/* {');
    expect(handled).toBeGreaterThan(-1);
    expect(handled).toBeLessThan(proxied);
    expect(text.slice(handled, text.indexOf('}', handled))).toContain(
      'respond 404',
    );
  });
});
