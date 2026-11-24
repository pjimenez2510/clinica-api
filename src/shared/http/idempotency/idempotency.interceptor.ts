import { createHash } from 'node:crypto';

import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { ApiHeader } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { from, lastValueFrom, type Observable } from 'rxjs';

import { CurrentUserService } from '../../authorisation/current-user.service';
import {
  IdempotencyKeyInProgressError,
  IdempotencyKeyInvalidError,
  IdempotencyKeyReusedError,
} from '../../domain/errors/idempotency.errors';

import { IdempotencyStore, type IdempotentRef } from './idempotency.store';

/** Metadata key written by `@Idempotent()` and read by the interceptor. */
export const IDEMPOTENT_KEY = 'http:idempotent';

/** The request header (`draft-ietf-httpapi-idempotency-key-header-09`). */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/** On a repeated answer (BI-361), as Stripe does: the screen can tell. */
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';

/** BI-361. How long a key that succeeded is remembered: Stripe's 24 h. */
export const IDEMPOTENCY_DONE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * BI-363. How long a key stays «in progress» if its process dies before it
 * finishes. Longer than every deadline of the five routes —issuing waits the
 * most, `ISSUANCE_ROUTE_TIMEOUT_MS`, which `billing` asserts is below this—,
 * so a slow request is never run twice; short enough that a crash leaves the
 * cashier waiting two minutes, not a day.
 */
export const IDEMPOTENCY_LOCK_MS = 120_000;

/** 1–255 visible ASCII characters: what Stripe admits and a UUID fits. */
const VALID_KEY = /^[!-~]{1,255}$/;

/**
 * What a route declares to be idempotent. `locate` keeps the ids of what the
 * request created —never a patient's data, BI-366—; `replay` reads it back
 * through the route's own controller, with the request's path parameters.
 */
export interface IdempotentRoute<Controller, Body, Ref extends IdempotentRef> {
  locate(response: Body): Ref;
  replay(controller: Controller, ref: Ref, request: Request): Promise<Body>;
}

/**
 * BI-361 to BI-366. Makes a write route safe to repeat with
 * `Idempotency-Key`. Only where a repetition charges or issues twice: the
 * five routes of B31, each with its own re-read.
 */
export function Idempotent<Controller, Body, Ref extends IdempotentRef>(
  route: IdempotentRoute<Controller, Body, Ref>,
): MethodDecorator {
  return applyDecorators(
    SetMetadata(IDEMPOTENT_KEY, route),
    ApiHeader({
      name: IDEMPOTENCY_KEY_HEADER,
      required: false,
      description:
        'Una clave por intento (1–255 caracteres ASCII visibles). Repetida con el mismo cuerpo, devuelve lo que hizo la primera; con otro cuerpo, 422; mientras la primera sigue, 409.',
    }),
  );
}

/**
 * BI-361 to BI-367 (ADR-001 §5, revised 24-11-2026). The `Idempotency-Key`
 * of the routes that declare `@Idempotent()`.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * THE WORK IS NOT TIED TO THE ANSWER
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Registered AFTER `TimeoutInterceptor`, so it runs inside it. When the
 * deadline answers 408 the timeout unsubscribes — but the handler is awaited
 * here in a promise of its own, which goes on: the key stays «in progress»
 * until the work ends and then remembers it. Tying the key to the
 * subscription would release it on the 408 and let the retry charge again,
 * the very case BC-05 describes.
 *
 * ONLY SUCCESS IS REMEMBERED (BI-365). Each of the five routes writes in one
 * transaction: an error wrote nothing, so the key is released and a retry
 * runs again. Stripe does the same for whatever failed before executing.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly moduleRef: ModuleRef,
    private readonly store: IdempotencyStore,
    private readonly currentUser: CurrentUserService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const route = this.reflector.get<
      IdempotentRoute<unknown, unknown, IdempotentRef> | undefined
    >(IDEMPOTENT_KEY, context.getHandler());
    if (!route) return next.handle();

    const request = context.switchToHttp().getRequest<Request>();
    const header = request.get(IDEMPOTENCY_KEY_HEADER);
    // BI-366: without the header, the route works as it always did.
    if (header === undefined) return next.handle();

    return from(this.run(context, next, route, request, header));
  }

  private async run(
    context: ExecutionContext,
    next: CallHandler,
    route: IdempotentRoute<unknown, unknown, IdempotentRef>,
    request: Request,
    header: string,
  ): Promise<unknown> {
    const key = keyOf(header);
    // Every one of the five routes is behind a permission, so there is
    // always someone; were there not, there is nobody to bind the key to.
    const userId = this.currentUser.get()?.sub;
    if (userId === undefined) return lastValueFrom(next.handle());

    // BI-364, BI-366: the account's, and hashed — a key is the client's
    // secret against the other accounts (draft §5), so it is not stored.
    const storeKey = `${digestOf(userId)}:${digestOf(key)}`;
    const fingerprint = fingerprintOf(request);

    const claim = await this.store.claim(
      storeKey,
      fingerprint,
      IDEMPOTENCY_LOCK_MS,
    );
    if (claim.kind !== 'claimed') {
      if (claim.fingerprint !== fingerprint) {
        throw new IdempotencyKeyReusedError();
      }
      if (claim.kind === 'pending') throw new IdempotencyKeyInProgressError();
      context
        .switchToHttp()
        .getResponse<Response>()
        .setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
      const controller: unknown = this.moduleRef.get(context.getClass(), {
        strict: false,
      });
      return route.replay(controller, claim.ref, request);
    }

    let body: unknown;
    try {
      body = await lastValueFrom(next.handle());
    } catch (error) {
      await this.store.release(storeKey, claim.token);
      throw error;
    }
    await this.store.complete(
      storeKey,
      claim.token,
      route.locate(body),
      IDEMPOTENCY_DONE_TTL_MS,
    );
    return body;
  }
}

/**
 * A path parameter of the request being replayed. The route's guard and pipes
 * already checked it on the way in (`ParseUUIDPipe`); a replay reads the same
 * request, so it is there and it is one string.
 */
export function pathParam(request: Request, name: string): string {
  const value: unknown = request.params[name];
  if (typeof value !== 'string') {
    throw new TypeError('a replayed route lost a path parameter');
  }
  return value;
}

/** The key as sent, or `IDEMPOTENCY_KEY_INVALID` (BI-366). */
export function keyOf(header: string): string {
  // The draft writes it as a Structured Field string, quoted; Stripe and
  // most clients send it bare. Both are the same key.
  const trimmed = header.trim();
  const bare =
    trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
      ? trimmed.slice(1, -1)
      : trimmed;
  if (!VALID_KEY.test(bare)) throw new IdempotencyKeyInvalidError();
  return bare;
}

/**
 * BI-362. The method, the path —with its parameters, so the same key on
 * another invoice is another request— and the body with its keys sorted.
 */
export function fingerprintOf(request: Request): string {
  const path = request.originalUrl.split('?')[0];
  return digestOf(
    JSON.stringify([request.method, path, canonical(request.body)]),
  );
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value ?? null;
}

function digestOf(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
