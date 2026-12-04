import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Controller } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, it } from 'vitest';

import { AllowHttpCache, NoStoreInterceptor } from './no-store.interceptor';

/**
 * AU-061. Every response is `no-store` unless the route says otherwise. What
 * is tested: the default, a header the route already declared (kept), and the
 * opt-out on the handler and on the controller (`no-cache`, revalidated). Each case
 * carries its own control: the same response object starts empty.
 */
function responseDouble(preset?: string) {
  const headers = new Map<string, string>();
  if (preset !== undefined) headers.set('cache-control', preset);
  return {
    headers,
    /** What reached the socket: `writeHead` is where Nest puts an SSE header. */
    written: undefined as Record<string, string> | undefined,
    writeHead(
      this: { written?: Record<string, string> },
      _status: number,
      h?: Record<string, string>,
    ) {
      this.written = h;
    },
    hasHeader: (name: string) => headers.has(name.toLowerCase()),
    setHeader: (name: string, value: string) => {
      headers.set(name.toLowerCase(), value);
    },
  };
}

function contextOf(
  controller: new () => object,
  handler: () => void,
  response: ReturnType<typeof responseDouble>,
): ExecutionContext {
  return {
    getType: () => 'http',
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ExecutionContext;
}

const passThrough: CallHandler = { handle: () => of('body') };

describe('ninguna respuesta se guarda en caché salvo la que lo declara', () => {
  const interceptor = new NoStoreInterceptor(new Reflector());

  @Controller()
  class Routes {
    ordinary(this: void): void {}
    @AllowHttpCache()
    cacheable(this: void): void {}
  }

  @Controller()
  @AllowHttpCache()
  class CacheableRoutes {
    any(this: void): void {}
  }

  it('AU-061 sin cabecera previa pone no-store, y deja pasar la respuesta', async () => {
    const response = responseDouble();

    const body = await firstValueFrom(
      interceptor.intercept(
        contextOf(Routes, Routes.prototype.ordinary, response),
        passThrough,
      ),
    );

    expect(body).toBe('body');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('AU-061 una cabecera que la ruta ya declaró se conserva', async () => {
    const response = responseDouble('no-store, private');

    await firstValueFrom(
      interceptor.intercept(
        contextOf(Routes, Routes.prototype.ordinary, response),
        passThrough,
      ),
    );

    expect(response.headers.get('cache-control')).toBe('no-store, private');
  });

  it('AU-061 con @AllowHttpCache() en el handler o en el controlador responde no-cache', async () => {
    const onHandler = responseDouble();
    const onController = responseDouble();

    await firstValueFrom(
      interceptor.intercept(
        contextOf(Routes, Routes.prototype.cacheable, onHandler),
        passThrough,
      ),
    );
    await firstValueFrom(
      interceptor.intercept(
        contextOf(CacheableRoutes, CacheableRoutes.prototype.any, onController),
        passThrough,
      ),
    );

    expect(onHandler.headers.get('cache-control')).toBe('no-cache');
    expect(onController.headers.get('cache-control')).toBe('no-cache');
  });

  it('AU-061 en una ruta exenta, el Cache-Control que escribe writeHead (el flujo SSE) también es no-cache; en una común no se toca', async () => {
    const exempt = responseDouble();
    const ordinary = responseDouble();
    await firstValueFrom(
      interceptor.intercept(
        contextOf(Routes, Routes.prototype.cacheable, exempt),
        passThrough,
      ),
    );
    await firstValueFrom(
      interceptor.intercept(
        contextOf(Routes, Routes.prototype.ordinary, ordinary),
        passThrough,
      ),
    );
    const nest = { 'Cache-Control': 'private, no-store', Pragma: 'no-cache' };

    exempt.writeHead(200, { ...nest });
    ordinary.writeHead(200, { ...nest });

    expect(exempt.written).toEqual({
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    });
    expect(ordinary.written).toEqual(nest);
  });

  it('AU-061 la corrección de writeHead cubre la forma de tres argumentos, la de lista y la clave en minúsculas', async () => {
    const response = responseDouble();
    await firstValueFrom(
      interceptor.intercept(
        contextOf(Routes, Routes.prototype.cacheable, response),
        passThrough,
      ),
    );
    const record = response as unknown as {
      writeHead: (...args: unknown[]) => void;
      written?: unknown;
    };
    const seen: unknown[] = [];
    // The double records the last argument as `written` only for two
    // arguments; here the wrapped call is observed through a spy instead.
    const wrapped = record.writeHead;
    const list = ['Cache-Control', 'no-store', 'Pragma', 'no-cache'];
    const lower = { 'cache-control': 'no-store' };
    try {
      wrapped.call(response, 200, 'OK', lower);
    } catch {
      /* the double's writeHead takes two arguments */
    }
    seen.push(lower['cache-control']);
    try {
      wrapped.call(response, 200, list);
    } catch {
      /* same */
    }
    seen.push(list[1]);

    expect(seen).toEqual(['no-cache', 'no-cache']);
  });
});
