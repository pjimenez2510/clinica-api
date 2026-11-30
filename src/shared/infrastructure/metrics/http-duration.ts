import type { NextFunction, Request, Response } from 'express';

/**
 * AU-085. How long each request took, by route TEMPLATE.
 *
 * A MIDDLEWARE THAT WAITS FOR `close`, NOT AN INTERCEPTOR. An interceptor runs
 * after the guards, so it never sees a 401, a 403, a 429 or a 404 — which are
 * exactly what an attack, an expired session or a stuck pool look like. The
 * middleware is mounted first in `configureApp` and reads the outcome once
 * the socket is done with the response, whoever produced it.
 */

/**
 * Seconds. The SLO thresholds of DESPLIEGUE.md §11 (0.3, 0.5, 0.8, 1, 1.5,
 * 2 s) are bucket edges on purpose: «95 % under 300 ms» is then an exact
 * ratio of two counters, not an interpolation.
 */
export const HTTP_DURATION_BUCKETS: readonly number[] = Object.freeze([
  0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 1, 1.5, 2, 3, 8, 15,
]);

export const HTTP_DURATION_LABELS = [
  'method',
  'route',
  'status_class',
] as const;
export type HttpDurationLabel = (typeof HTTP_DURATION_LABELS)[number];

/** The route of a request that reached the router and matched none. */
export const UNMATCHED_ROUTE = 'unmatched';
/**
 * The route of a response produced before the router: a body too large or
 * not JSON, a Nest middleware that answers itself (the assistant's switch to
 * another instance), a CORS preflight, a path outside the API. Its own label
 * and not `unmatched`, so a 503 there is not mistaken for «not the API».
 */
export const PRE_ROUTE = 'pre_route';
/** The method of a request that is none of HTTP's. */
export const OTHER_METHOD = 'OTHER';
/** The status of a response the client did not wait for. */
export const ABORTED = 'aborted';

const HTTP_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
]);

/**
 * Every label comes from a closed set or from the routes the code declares:
 * a value typed by the client — an id, a search, an invented method — would
 * mint a new series per request and, in a path, carry a patient's data
 * (REQ-116).
 */
export function methodLabelOf(method: string | undefined): string {
  const upper = (method ?? '').toUpperCase();
  return HTTP_METHODS.has(upper) ? upper : OTHER_METHOD;
}

/**
 * Express's matched route, as declared (`/api/v1/patients/:id`).
 *
 * A wildcard is `unmatched`: no controller of this API declares one, and the
 * one Express does report is Nest's own fallback for the global prefix
 * (`/api/{*path}`), which is how a path that matches no route answers 404.
 * No route at all means the router never decided: `pre_route`.
 */
export function routeLabelOf(req: Pick<Request, 'route'>): string {
  const path: unknown = (req.route as { path?: unknown } | undefined)?.path;
  if (path === undefined) return PRE_ROUTE;
  if (typeof path !== 'string' || path.includes('{*')) return UNMATCHED_ROUTE;
  return path;
}

export function statusClassOf(
  res: Pick<Response, 'statusCode' | 'writableFinished'>,
): string {
  if (!res.writableFinished) return ABORTED;
  return `${Math.floor(res.statusCode / 100)}xx`;
}

/** What the middleware writes to; the histogram, in the application. */
export interface DurationObserver {
  observeHttp(labels: Record<HttpDurationLabel, string>, seconds: number): void;
}

export function httpDurationMiddleware(observer: DurationObserver) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const started = process.hrtime.bigint();
    // `close` and not `finish`: `finish` never comes for a client that hung
    // up, and a request nobody waited for is the slowest kind.
    res.once('close', () => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      observer.observeHttp(
        {
          method: methodLabelOf(req.method),
          route: routeLabelOf(req),
          status_class: statusClassOf(res),
        },
        seconds,
      );
    });
    next();
  };
}
