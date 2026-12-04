import type { Principal } from './principal';

/**
 * AS-679 (clinical review I4 of feat/escucha-una-pasada). Who someone is NOW,
 * for work that runs without their request —a proposal asked once a run
 * settles, at a retry or at start—: built from the base, never from a token
 * that was valid when they last asked.
 *
 * A request reads its principal from the token's grants, resolved by the
 * guard. A background task has no token: acting in someone's name, it must
 * see their account and grants as they stand, so a nurse who lost the site
 * or a deactivated account proposes nothing (closed by default).
 */
export const BACKGROUND_PRINCIPAL = Symbol('BACKGROUND_PRINCIPAL');

export interface BackgroundPrincipals {
  /**
   * The account's principal: its role grants not revoked, of roles active,
   * with the permissions the catalogue knows. `null` when the account is
   * absent or not active: nothing is done in its name.
   */
  of(userId: string): Promise<Principal | null>;
}
