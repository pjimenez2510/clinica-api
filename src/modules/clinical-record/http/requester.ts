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
 * The site scope is always resolved, and whether it binds depends on the
 * route: the allergy routes are `'global'` (read network-wide, for the
 * patient's safety) and carry it unused, while the history routes are
 * `'query'` and `PatientHistoryService` refuses a caller with no appointment
 * or attention at its sites (`PATIENT_HISTORY_OUT_OF_SCOPE`, EN-318). The
 * declaration on each route is what `route-authorisation.spec.ts` reads.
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
