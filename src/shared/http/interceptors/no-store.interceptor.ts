import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { Observable } from 'rxjs';

/** Metadata key written by `@AllowHttpCache()` and read by the interceptor. */
export const ALLOW_HTTP_CACHE_KEY = 'http:allow_cache';

/**
 * AU-061. Exempts a route from the `no-store` default: it answers `no-cache`
 * instead, so a cache may keep it but must revalidate it every time. Never
 * no header at all: a proxy would then keep it for as long as it likes, and
 * the lobby screen would show a tariff that no longer applies.
 *
 * Only for a response that holds nobody's data and is meant for anyone — the
 * public tariff — or that carries no data at all: the live-events stream
 * (AU-055, only «what changed»). Chromium reports as `ERR_ABORTED` the end of
 * a stream answered `no-store`, so the channel cannot carry it. The exact list
 * is asserted in `route-authorisation.spec.ts`, so adding one is a decision
 * somebody has to write down.
 */
export const AllowHttpCache = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ALLOW_HTTP_CACHE_KEY, true);

/**
 * An SSE response is written by Nest with its own `Cache-Control` (including
 * `no-store`) passed to `writeHead`, which wins over `setHeader`. For an
 * exempt route, whatever `writeHead` is given for it becomes `no-cache`.
 */
function keepNoCacheOnWriteHead(response: Response): void {
  const original = response.writeHead.bind(response) as (
    ...args: unknown[]
  ) => Response;
  response.writeHead = ((...args: unknown[]): Response => {
    const headers = args[args.length - 1];
    if (Array.isArray(headers)) {
      // The flat form `[name, value, name, value…]`.
      for (let at = 0; at < headers.length - 1; at += 2) {
        if (String(headers[at]).toLowerCase() === 'cache-control') {
          headers[at + 1] = 'no-cache';
        }
      }
    } else if (typeof headers === 'object' && headers !== null) {
      for (const name of Object.keys(headers)) {
        if (name.toLowerCase() === 'cache-control') {
          (headers as Record<string, unknown>)[name] = 'no-cache';
        }
      }
    }
    return original(...args);
  }) as Response['writeHead'];
}

/**
 * AU-061. No cache on the way keeps a response of this API, unless the route
 * says otherwise.
 *
 * Closed by default, like permissions: the consultation, the chart, the
 * patient and the access token all travel in responses, and a list of «the
 * routes that need it» goes stale the day somebody adds one (it did: the
 * assistant had it route by route and the note did not).
 *
 * Written BEFORE the handler and only when absent, because of where each
 * other source sets it:
 *   · `@Header()` is applied by Nest before the interceptors run → kept;
 *   · a handler that writes it itself (`no-store, private` on documents)
 *     overwrites it afterwards, as before;
 *   · the live-events stream sets its own in `writeHead`, which an exempt
 *     route corrects there (`keepNoCacheOnWriteHead`);
 *   · an error thrown by the handler is rendered by the filter on the same
 *     response, so it carries the header too. Rejections by the guards come
 *     before this and carry no data.
 */
@Injectable()
export class NoStoreInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const exempt = this.reflector.getAllAndOverride<boolean | undefined>(
      ALLOW_HTTP_CACHE_KEY,
      [context.getHandler(), context.getClass()],
    );
    const response = context.switchToHttp().getResponse<Response>();
    if (!response.hasHeader('Cache-Control')) {
      response.setHeader('Cache-Control', exempt === true ? 'no-cache' : 'no-store'); // prettier-ignore
    }
    if (exempt === true) keepNoCacheOnWriteHead(response);

    return next.handle();
  }
}
