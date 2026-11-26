import { Inject, Injectable } from '@nestjs/common';

import {
  ALL_SITES,
  type Principal,
} from '../../../shared/authorisation/principal';
import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import {
  assertClinicWideScope,
  assertScopesInScope,
  SiteScopeDeniedError,
} from '../../../shared/authorisation/site-scope';
import { UserNotFoundError } from '../domain/auth.errors';
import {
  ACCOUNT_ADMIN_REPOSITORY,
  type AccountAdminRepositoryPort,
} from './admin-ports';

/**
 * AU-076, AU-077 (D-375 §2, §4). WHO MAY ADMINISTER WHICH ACCOUNT, by site.
 *
 * An account is not a resource OF a site, but its grants are (AU-032): the
 * person behind an account that only holds roles at Sur works at Sur, and an
 * administrator of Norte deactivating them, re-inviting them or editing their
 * name is acting on another site's staff. So the account's scope is the set
 * of sites of its LIVE grants, and a clinic-wide grant (`siteId: null`) makes
 * it clinic-wide — exactly the two ends `replaceGrants` already judges
 * (AU-038).
 *
 * AN ACCOUNT WITH NO LIVE GRANT BELONGS TO NO SITE. It is the account somebody
 * has just created and is about to give its first role, so any holder of the
 * permission reaches it; otherwise the administrator of one site could create
 * an account and never see it again.
 *
 * ITS OWN COLLABORATOR, not three more methods on `AccountsService`: that one
 * is at ADR-008 §2's limit, and this changes for a different reason — who may
 * administer whom, not how somebody is hired and let go. The controller asks
 * it before the use case, so the refusal comes before any write.
 */
@Injectable()
export class AccountAdministrationScope {
  constructor(
    @Inject(ACCOUNT_ADMIN_REPOSITORY)
    private readonly accounts: AccountAdminRepositoryPort,
  ) {}

  /**
   * AU-076. `user:manage` at every site of the account's live grants, and
   * clinic-wide for a clinic-wide grant. `SITE_SCOPE_DENIED` never names which
   * site was missing. An unknown id has no grants and passes: the use case
   * answers its 404.
   *
   * Reactivating only (AU-022): deactivating, re-inviting and resetting the
   * second factor (AU-080) also ask where the practitioner file attends —
   * `assertMayReachPractitioner`, AU-082.
   */
  async assertMayManage(caller: Principal, userId: string): Promise<void> {
    const grants = await this.accounts.listGrants(userId);
    assertScopesInScope(
      caller,
      'user:manage',
      grants.map((grant) => grant.siteId),
    );
  }

  /**
   * AU-081 (D-378 §5). Editing the name and cedula of an account: AU-076, and
   * also `user:manage` at every site where its practitioner file attends —
   * that name and cedula are the prescriber's on the prescriptions of those
   * sites, whoever holds the account's grants.
   */
  async assertMayEditIdentity(
    caller: Principal,
    userId: string,
  ): Promise<void> {
    await this.assertMayReachPractitioner(caller, userId, 'user:manage');
  }

  /**
   * AU-082 (D-380 §1). Deactivating, re-inviting and resetting the second
   * factor of an account: AU-076 (or AU-080), and also the route's permission
   * at every site where its practitioner file attends — one site does not
   * leave without access whoever attends at another, nor that site's
   * appointments without anybody to attend them.
   */
  async assertMayReachPractitioner(
    caller: Principal,
    userId: string,
    permission: Permission,
  ): Promise<void> {
    const [grants, attends] = await Promise.all([
      this.accounts.listGrants(userId),
      this.accounts.listPractitionerSites(userId),
    ]);
    assertScopesInScope(caller, permission, [
      ...grants.map((grant) => grant.siteId),
      ...attends,
    ]);
  }

  /**
   * AU-081, AU-082, as a yes or no for a row of the list already read: the
   * same two ends `assertMayReachPractitioner` judges, without a query per row.
   */
  mayReachPractitioner(
    caller: Principal,
    permission: Permission,
    grantSites: readonly (string | null)[],
    attends: readonly string[] | null,
  ): boolean {
    // Not held anywhere: no. An account with no grants and no file judges an
    // empty set, which `assertScopesInScope` lets through.
    const held = caller.sitesFor(permission);
    if (held !== ALL_SITES && held.length === 0) return false;
    try {
      assertScopesInScope(caller, permission, [
        ...grantSites,
        ...(attends ?? []),
      ]);
      return true;
    } catch (error) {
      if (error instanceof SiteScopeDeniedError) return false;
      throw error;
    }
  }

  /** AU-076. A role is the clinic's: creating or changing one is clinic-wide. */
  assertMayManageRoles(caller: Principal): void {
    assertClinicWideScope(caller, 'user:manage');
  }

  /**
   * AU-077. The account must be one the caller's `user:read` lists: a grant at
   * one of its sites, a clinic-wide grant, or none at all. Otherwise it is
   * answered like an account that does not exist — the same 404, so guessing
   * identifiers does not tell another site's staff apart from nobody.
   */
  async assertVisible(caller: Principal, userId: string): Promise<void> {
    const sites = caller.sitesFor('user:read');
    if (sites === ALL_SITES) return;

    const grants = await this.accounts.listGrants(userId);
    const visible =
      grants.length === 0 ||
      grants.some(
        (grant) => grant.siteId === null || sites.includes(grant.siteId),
      );
    if (!visible) throw new UserNotFoundError();
  }
}
