import {
  Inject,
  Injectable,
  NotFoundException,
  type NestMiddleware,
} from '@nestjs/common';

import {
  ASSISTANT_INSTANCE_LOCK,
  type AssistantInstanceLock,
} from '../contracts/assistant-instance-lock.port';
import { ASSISTANT_ENABLED } from '../config/assistant-enabled';
import { AssistantOtherInstanceError } from '../domain/errors/assistant-instance.errors';

/**
 * AS-026. With `ASSISTANT_ENABLED` off, the assistant's routes answer the 404
 * of a route that does not exist — BEFORE the session, the permission and the
 * pipes, which run after middleware. A guard would come too late: the global
 * ones answer 401, 403 or 400 first, and any of those says the route is there.
 *
 * AS-619. On, but another instance holds the assistant's lock: 503, before
 * anything else either — this process has none of the assistant's state.
 */
@Injectable()
export class AssistantSwitchMiddleware implements NestMiddleware {
  constructor(
    @Inject(ASSISTANT_ENABLED) private readonly enabled: boolean,
    @Inject(ASSISTANT_INSTANCE_LOCK)
    private readonly lock: Pick<AssistantInstanceLock, 'isHeld'>,
  ) {}

  use(_req: unknown, _res: unknown, next: () => void): void {
    if (!this.enabled) throw new NotFoundException();
    if (!this.lock.isHeld()) throw new AssistantOtherInstanceError();
    next();
  }
}
