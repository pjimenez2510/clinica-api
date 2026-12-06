import type { Request } from 'express';

import type { CurrentUserService } from '../../../shared/authorisation/current-user.service';
import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import { toSiteScope } from '../../../shared/authorisation/site-scope';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * Who is asking, for the access trail — the one shape the three controllers
 * of this module build (ADR-008 amendment of 23-11, rule 5: an HTTP utility
 * of one module lives in its `http/`, never exported from a controller).
 *
 * The site scope is resolved anyway and travels unused: `ScopedRequester` is
 * the module's one shape, and a second one that omitted the field would be a
 * shape somebody eventually passes to a method that needs it. What makes
 * these routes `'global'` is the declaration on each of them, which is what
 * `route-authorisation.spec.ts` reads.
 *
 * Until `@Requester()` exists in `shared/http` (audit BC-16).
 */
export function requesterOf(
  currentUser: CurrentUserService,
  req: Request,
  permission: Permission,
): ScopedRequester {
  const scope = currentUser.requirePrincipal().sitesFor(permission);

  return {
    userId: currentUser.requireUserId(),
    sites: toSiteScope(scope),
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

/** EN-323. The session prescribes: what it records is born confirmed. */
export function sessionPrescribes(currentUser: CurrentUserService): boolean {
  return currentUser.requirePrincipal().can('record:write');
}
