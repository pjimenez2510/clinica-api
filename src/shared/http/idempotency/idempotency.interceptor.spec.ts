import { Logger } from '@nestjs/common';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { ModuleRef, Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { firstValueFrom, from, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type CurrentUserService,
  MissingTokenError,
} from '../../authorisation/current-user.service';
import {
  IdempotencyKeyInProgressError,
  IdempotencyKeyInvalidError,
  IdempotencyKeyReusedError,
} from '../../domain/errors/idempotency.errors';
import { RedisIdempotencyStore } from '../../infrastructure/idempotency/redis-idempotency.store';

import {
  IDEMPOTENCY_DONE_TTL_MS,
  IDEMPOTENCY_LOCK_MS,
  IdempotencyInterceptor,
  type IdempotentRoute,
  keyOf,
} from './idempotency.interceptor';
import {
  type IdempotencyStore,
  type IdempotentRef,
  MemoryIdempotencyStore,
} from './idempotency.store';

interface Created {
  id: string;
  buyerName: string;
}

class FakeController {
  readonly reads: string[] = [];
  read(id: string): Promise<Created> {
    this.reads.push(id);
    return Promise.resolve({ id, buyerName: 'como está ahora' });
  }
}

const ROUTE: IdempotentRoute<FakeController, Created, { id: string }> = {
  locate: (body) => ({ id: body.id }),
  replay: (controller, ref) => controller.read(ref.id),
};

function setup(
  store: IdempotencyStore = new MemoryIdempotencyStore(),
  route: IdempotentRoute<FakeController, Created, { id: string }> = ROUTE,
) {
  const controller = new FakeController();
  let user: string | undefined = 'cajera-1';
  const interceptor = new IdempotencyInterceptor(
    { get: () => route } as unknown as Reflector,
    { get: () => controller } as unknown as ModuleRef,
    store,
    {
      requireUserId: () => {
        if (!user) throw new MissingTokenError();
        return user;
      },
    } as unknown as CurrentUserService,
  );
  let runs = 0;

  function call(options: {
    key?: string;
    body?: unknown;
    path?: string;
    work?: () => Promise<Created>;
  }): { result: Observable<unknown>; headers: Record<string, string> } {
    const headers: Record<string, string> = {};
    const request = {
      method: 'POST',
      originalUrl:
        options.path ?? '/api/v1/billing/sites/s/invoices/i/payments',
      body: options.body ?? { amount: '10.00' },
      get: (name: string) =>
        name === 'Idempotency-Key' ? options.key : undefined,
    } as unknown as Request;
    const response = {
      setHeader: (name: string, value: string) => (headers[name] = value),
    } as unknown as Response;
    const context = {
      getType: () => 'http',
      getHandler: () => () => undefined,
      getClass: () => FakeController,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
    const next: CallHandler = {
      handle: () => {
        runs += 1;
        return from(
          options.work?.() ??
            Promise.resolve({ id: `pago-${runs}`, buyerName: 'al cobrar' }),
        );
      },
    };
    return { result: interceptor.intercept(context, next), headers };
  }

  return {
    call,
    controller,
    runs: () => runs,
    signInAs: (id: string | undefined) => (user = id),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Idempotency-Key (B31)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('BI-361 the same key and body answer what the first created, re-read, without running again', async () => {
    const { call, runs, controller } = setup();
    const first = await firstValueFrom(call({ key: 'k-1' }).result);
    expect(first).toEqual({ id: 'pago-1', buyerName: 'al cobrar' });

    const again = call({ key: 'k-1' });
    expect(await firstValueFrom(again.result)).toEqual({
      id: 'pago-1',
      buyerName: 'como está ahora',
    });
    expect(again.headers['Idempotent-Replayed']).toBe('true');
    expect(runs()).toBe(1);
    expect(controller.reads).toEqual(['pago-1']);
  });

  it('BI-361 the body is compared with its keys in any order; control: another key runs again', async () => {
    const { call, runs } = setup();
    await firstValueFrom(call({ key: 'k-1', body: { a: 1, b: [{ c: 2, d: 3 }] } }).result); // prettier-ignore
    await firstValueFrom(call({ key: 'k-1', body: { b: [{ d: 3, c: 2 }], a: 1 } }).result); // prettier-ignore
    expect(runs()).toBe(1);
    await firstValueFrom(call({ key: 'k-2', body: { a: 1, b: [{ c: 2, d: 3 }] } }).result); // prettier-ignore
    expect(runs()).toBe(2);
  });

  it('BI-362 the same key with another body or another route is refused with 422, and nothing runs', async () => {
    const { call, runs } = setup();
    await firstValueFrom(call({ key: 'k-1', body: { amount: '10.00' } }).result); // prettier-ignore

    await expect(
      firstValueFrom(call({ key: 'k-1', body: { amount: '12.00' } }).result),
    ).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
    await expect(
      firstValueFrom(
        call({ key: 'k-1', path: '/api/v1/billing/sites/s/invoices/otra/payments' }).result, // prettier-ignore
      ),
    ).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
    expect(runs()).toBe(1);
  });

  it('BI-363 while the first is running, the same key is refused with 409 and nothing runs', async () => {
    const { call, runs } = setup();
    const work = deferred<Created>();
    const first = firstValueFrom(call({ key: 'k-1', work: () => work.promise }).result); // prettier-ignore
    await Promise.resolve();

    await expect(firstValueFrom(call({ key: 'k-1' }).result)).rejects.toBeInstanceOf(IdempotencyKeyInProgressError); // prettier-ignore
    expect(runs()).toBe(1);
    work.resolve({ id: 'pago-lento', buyerName: 'x' });
    await first;
  });

  it('BI-363 while the first is running, the same key with another body is still «in progress», not «already registered»', async () => {
    const { call, runs } = setup();
    const work = deferred<Created>();
    const first = firstValueFrom(call({ key: 'k-1', body: { amount: '10.00' }, work: () => work.promise }).result); // prettier-ignore
    await Promise.resolve();

    await expect(firstValueFrom(call({ key: 'k-1', body: { amount: '15.00' } }).result)).rejects.toBeInstanceOf(IdempotencyKeyInProgressError); // prettier-ignore
    expect(runs()).toBe(1);
    work.resolve({ id: 'pago-lento', buyerName: 'x' });
    await first;
  });

  it('BI-363 a request whose deadline answered keeps its key until its work ends, and then it is remembered', async () => {
    const { call, runs } = setup();
    const work = deferred<Created>();
    // The timeout unsubscribes from the request: the answer is gone, not the work.
    const subscription = call({ key: 'k-1', work: () => work.promise }).result.subscribe({ error: () => undefined }); // prettier-ignore
    await Promise.resolve();
    subscription.unsubscribe();

    await expect(firstValueFrom(call({ key: 'k-1' }).result)).rejects.toBeInstanceOf(IdempotencyKeyInProgressError); // prettier-ignore
    work.resolve({ id: 'pago-que-quedo', buyerName: 'x' });
    await new Promise((resolve) => setImmediate(resolve));

    const replay = await firstValueFrom(call({ key: 'k-1' }).result);
    expect(replay).toMatchObject({ id: 'pago-que-quedo' });
    expect(runs()).toBe(1);
  });

  it('BI-364 the same key from another account runs as its own and never sees the first answer', async () => {
    const { call, runs, signInAs, controller } = setup();
    await firstValueFrom(call({ key: 'k-1' }).result);
    signInAs('cajera-2');
    const other = await firstValueFrom(call({ key: 'k-1', body: { amount: '99.00' } }).result); // prettier-ignore
    expect(other).toEqual({ id: 'pago-2', buyerName: 'al cobrar' });
    expect(runs()).toBe(2);
    expect(controller.reads).toEqual([]);
  });

  it('BI-365 a request that failed is not remembered: the retry with its key runs again', async () => {
    const { call, runs } = setup();
    const refused = new Error('INVOICE_NOT_PAYABLE');
    await expect(
      firstValueFrom(call({ key: 'k-1', work: () => Promise.reject(refused) }).result), // prettier-ignore
    ).rejects.toBe(refused);
    const retried = await firstValueFrom(call({ key: 'k-1' }).result);
    expect(retried).toMatchObject({ id: 'pago-2' });
    expect(runs()).toBe(2);
  });

  it('BI-366 a key with nobody signed in is refused, never run unprotected', async () => {
    const { call, runs, signInAs } = setup();
    signInAs(undefined);
    await expect(firstValueFrom(call({ key: 'k-1' }).result)).rejects.toBeInstanceOf(MissingTokenError); // prettier-ignore
    expect(runs()).toBe(0);
  });

  it('BI-361 a charge that committed is answered even if remembering it fails', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const broken = { ...ROUTE, locate: () => { throw new Error('shape changed'); } }; // prettier-ignore
    const { call } = setup(new MemoryIdempotencyStore(), broken);
    expect(await firstValueFrom(call({ key: 'k-1' }).result)).toMatchObject({ id: 'pago-1' }); // prettier-ignore
  });

  it('BI-366 without the header the route runs as before, every time', async () => {
    const { call, runs } = setup();
    await firstValueFrom(call({}).result);
    await firstValueFrom(call({}).result);
    expect(runs()).toBe(2);
  });

  it('BI-366 an empty, too long or non-ASCII key is refused with 422 and nothing runs; quoted or bare is one key', async () => {
    const { call, runs } = setup();
    for (const key of [
      '',
      '   ',
      'x'.repeat(256),
      'clave con espacio',
      'ñandú',
    ]) {
      await expect(firstValueFrom(call({ key }).result)).rejects.toBeInstanceOf(IdempotencyKeyInvalidError); // prettier-ignore
    }
    expect(runs()).toBe(0);
    expect(keyOf('"8e03978e-40d5"')).toBe(keyOf('8e03978e-40d5'));
    expect(keyOf('x'.repeat(255))).toHaveLength(255);
  });

  it('BI-366 what is stored is the hashed account and key, the fingerprint and the ids: nothing of the patient', async () => {
    const memory = new MemoryIdempotencyStore();
    const writes: unknown[] = [];
    const spy: IdempotencyStore = {
      claim: (...args: [string, string, number]) => {
        writes.push(args);
        return memory.claim(...args);
      },
      complete: (...args: [string, string, IdempotentRef, number]) => {
        writes.push(args);
        return memory.complete(...args);
      },
      release: (...args: [string, string]) => memory.release(...args),
    };
    const { call } = setup(spy);
    await firstValueFrom(call({ key: 'clave-secreta', body: { name: 'María José' } }).result); // prettier-ignore

    const stored = JSON.stringify(writes);
    expect(stored).not.toContain('María');
    expect(stored).not.toContain('al cobrar');
    expect(stored).not.toContain('clave-secreta');
    expect(stored).not.toContain('cajera-1');
    expect(stored).toContain('pago-1');
    expect(writes[0]).toEqual([expect.stringMatching(/^[0-9a-f]{64}:[0-9a-f]{64}$/), expect.stringMatching(/^[0-9a-f]{64}$/), IDEMPOTENCY_LOCK_MS]); // prettier-ignore
    expect((writes[1] as unknown[])[3]).toBe(IDEMPOTENCY_DONE_TTL_MS);
  });

  it('BI-367 with Redis away the keys are kept in this process, and the log says so once', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const store = new RedisIdempotencyStore('redis://127.0.0.1:1', 'clinica:idem:prueba'); // prettier-ignore
    try {
      const { call, runs } = setup(store);
      await firstValueFrom(call({ key: 'k-1' }).result);
      const replay = call({ key: 'k-1' });
      expect(await firstValueFrom(replay.result)).toMatchObject({
        id: 'pago-1',
      });
      expect(replay.headers['Idempotent-Replayed']).toBe('true');
      await expect(firstValueFrom(call({ key: 'k-1', body: { amount: '1' } }).result)).rejects.toBeInstanceOf(IdempotencyKeyReusedError); // prettier-ignore
      expect(runs()).toBe(1);
      const outages = warn.mock.calls.filter(([fields]) => (fields as { error_code?: string }).error_code === 'IDEMPOTENCY_IN_MEMORY'); // prettier-ignore
      expect(outages).toHaveLength(1);
    } finally {
      store.onModuleDestroy();
    }
  });

  /** A Redis that answers the three scripts, and fails when told to. */
  function flakyRedis(store: RedisIdempotencyStore) {
    const data = new Map<string, string>();
    const failing = new Set<'claim' | 'complete'>();
    const client = {
      isOpen: false,
      eval: (
        script: string,
        { keys, arguments: args }: { keys: string[]; arguments: string[] },
      ) => {
        // prettier-ignore
        const kind = script.includes('return held') ? 'claim' : script.includes("'SET'") ? 'complete' : 'release'; // prettier-ignore
        if (kind !== 'release' && failing.has(kind)) {
          failing.delete(kind);
          return Promise.reject(new Error('redis timed out'));
        }
        const held = data.get(keys[0]!);
        if (kind === 'claim') {
          if (held !== undefined) return Promise.resolve(held);
          data.set(keys[0]!, args[0]!);
          return Promise.resolve(null);
        }
        if (held === args[0]) {
          if (kind === 'complete') data.set(keys[0]!, args[1]!);
          else data.delete(keys[0]!);
        }
        return Promise.resolve(1);
      },
      destroy: () => undefined,
    };
    (store as unknown as { client: unknown }).client = client;
    return { failOnce: (kind: 'claim' | 'complete') => failing.add(kind) };
  }

  it('BI-367 a key kept in this process while Redis was away still answers once Redis is back: no second charge', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const store = new RedisIdempotencyStore('redis://127.0.0.1:1', 'clinica:idem:prueba'); // prettier-ignore
    try {
      const redis = flakyRedis(store);
      const { call, runs } = setup(store);
      redis.failOnce('claim');
      await firstValueFrom(call({ key: 'k-1' }).result);
      // Redis is back: the retry finds what this process kept.
      expect(await firstValueFrom(call({ key: 'k-1' }).result)).toMatchObject({ id: 'pago-1' }); // prettier-ignore
      expect(runs()).toBe(1);
    } finally {
      store.onModuleDestroy();
    }
  });

  it('BI-367 a success Redis could not record is kept in this process: the retry gets it, not «in progress» and then a second charge', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const store = new RedisIdempotencyStore('redis://127.0.0.1:1', 'clinica:idem:prueba'); // prettier-ignore
    try {
      const redis = flakyRedis(store);
      const { call, runs } = setup(store);
      redis.failOnce('complete');
      await firstValueFrom(call({ key: 'k-1' }).result);
      const retry = call({ key: 'k-1' });
      expect(await firstValueFrom(retry.result)).toMatchObject({
        id: 'pago-1',
      });
      expect(retry.headers['Idempotent-Replayed']).toBe('true');
      expect(runs()).toBe(1);
    } finally {
      store.onModuleDestroy();
    }
  });

  it('BI-363 a lock ends by itself if its process never finished, so a key is not held for a day', () => {
    vi.useFakeTimers();
    try {
      const memory = new MemoryIdempotencyStore();
      void memory.claim('k', 'f', IDEMPOTENCY_LOCK_MS);
      vi.advanceTimersByTime(IDEMPOTENCY_LOCK_MS + 1);
      return expect(memory.claim('k', 'f', IDEMPOTENCY_LOCK_MS)).resolves.toMatchObject({ kind: 'claimed' }); // prettier-ignore
    } finally {
      vi.useRealTimers();
    }
  });
});
