import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { concatMap, from, map, type Observable } from 'rxjs';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import type { Permission } from '../../shared/authorisation/permission.catalogue';
import type { Principal } from '../../shared/authorisation/principal';
import { REQUIRED_PERMISSION_KEY } from '../../shared/http/auth.decorators';
import {
  MEASURED_TASK_KEY,
  type MeasuredTaskMetadata,
  TASK_TIMING_HEADER,
} from '../../shared/telemetry/measured-task';

import { TelemetryService } from './application/telemetry.service';
import { parseTaskTiming } from './domain/task-timing';

/**
 * TM-010 to TM-014. Ported from SIGMAI's `task-timing.interceptor.ts`: every
 * route marked `@MeasuredTask` is timed without the professional doing
 * anything. Here the time is not the request's but the screen's — the active
 * time since the task was opened, sent in `X-Task-Timing` — and the route only
 * vouches that the task really closed.
 *
 * Recorded only after the route answered with success (TM-013), and awaited
 * so the measure is a fact when the answer leaves — but for one second at
 * most: a measure held up (by an evaluation being closed, a slow pool) goes
 * on in the background, and the action that already committed answers.
 * `recordQuietly` swallows its own failure, so measuring can never break or
 * hold up the encounter (TM-014). A
 * route without the marker, or a request without a valid header, goes through
 * untouched (TM-012).
 */
@Injectable()
export class TaskTimingInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly telemetry: TelemetryService,
    private readonly currentUser: CurrentUserService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const measured = this.reflector.get<MeasuredTaskMetadata | undefined>(
      MEASURED_TASK_KEY,
      context.getHandler(),
    );
    if (!measured) return next.handle();

    const request = context.switchToHttp().getRequest<Request>();
    const timing = parseTaskTiming(request.headers[TASK_TIMING_HEADER]);
    const principal = this.principal();
    const [param] = Object.values(measured.subject);
    const subjectId = param === undefined ? undefined : request.params?.[param];
    if (!timing || !principal || typeof subjectId !== 'string') {
      return next.handle();
    }

    const routePermissions = this.permissionsOf(context);
    return next.handle().pipe(
      concatMap((answer: unknown) =>
        from(
          withinBudget(
            this.telemetry.recordQuietly({
              measured,
              subjectId,
              principal,
              timing,
              routePermissions,
            }),
          ),
        ).pipe(map((): unknown => answer)),
      ),
    );
  }

  private principal(): Principal | null {
    try {
      return this.currentUser.requirePrincipal();
    } catch {
      return null;
    }
  }

  private permissionsOf(context: ExecutionContext): readonly Permission[] {
    const declared = this.reflector.getAllAndOverride<
      Permission | readonly Permission[] | undefined
    >(REQUIRED_PERMISSION_KEY, [context.getHandler(), context.getClass()]);
    if (declared === undefined) return [];
    return typeof declared === 'string' ? [declared] : declared;
  }
}

/** TM-014. How long an action that already committed may wait for its measure. */
export const MEASURE_BUDGET_MS = 1_000;

function withinBudget(measure: Promise<void>): Promise<void> {
  return Promise.race([
    measure,
    new Promise<void>((resolve) => {
      setTimeout(resolve, MEASURE_BUDGET_MS).unref();
    }),
  ]);
}
