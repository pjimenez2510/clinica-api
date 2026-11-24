/**
 * WHO IS ASKING: the audit context every use case receives from its
 * controller (ADR-008 amendment of 23-11-2026, rule 3; audit M31). Declared
 * once, so a module that forgets `userAgent` or changes the type of `sites`
 * is a compile error and not a sixteenth copy that drifted.
 */

/** A caller's resolved site scope: every site, or the listed ones. */
export type SiteScopeFilter = 'all' | readonly string[];

/** The account, and where the request came from, for the access trail. */
export interface Requester {
  /** The account id. Never a cedula (REQ-110). */
  userId: string;
  ip?: string;
  userAgent?: string;
}

/**
 * A requester whose use case narrows by site: the caller's OWN resolved
 * scope, never a site they named (EN-121, ORD-090, PR-091).
 */
export interface ScopedRequester extends Requester {
  sites: SiteScopeFilter;
}
