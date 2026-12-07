import type { SiteScopeFilter } from '../kernel/requester';
import { intersectScopes, scopeFor } from './site-scope';
import type { Permission } from './permission.catalogue';
import { type Principal } from './principal';

export type SiteScope = SiteScopeFilter;

/**
 * AS-026, AS-161. Where the requester may do `permission` AND use the
 * assistant: `@RequirePermission('assistant:use', 'query')` only checks the
 * assistant at SOME site, so a site where they write without the assistant is
 * cut here — and so is a site with the assistant switched off (A3), which
 * then answers like a site out of reach.
 */
export function withAssistant(
  principal: Principal,
  permission: Permission,
  enabledSites: readonly string[],
): SiteScope {
  return intersectScopes(
    intersectScopes(
      scopeFor(principal, permission),
      scopeFor(principal, 'assistant:use'),
    ),
    enabledSites,
  );
}

/**
 * AS-185, D-255 §1. Where the requester may take vital signs AND dictate
 * them. Not `assistant:use`: nursing dictates without the consultation's
 * assistant. AS-161 (D-255 §2): a site with the assistant switched off is
 * cut too; the authorization to record is not asked — nothing of the
 * conversation is kept or sent out.
 */
export function withDictation(
  principal: Principal,
  enabledSites: readonly string[],
): SiteScope {
  return intersectScopes(
    intersectScopes(
      scopeFor(principal, 'vitals:write'),
      scopeFor(principal, 'assistant:dictate-vitals'),
    ),
    enabledSites,
  );
}

/**
 * AS-629 (D-394). Where the requester writes the record: what the
 * preparation heard of allergies is decided by whoever prescribes, without
 * `assistant:use` and whatever the site's switch says — it is already kept.
 */
export function withRecordWrite(principal: Principal): SiteScope {
  return scopeFor(principal, 'record:write');
}
