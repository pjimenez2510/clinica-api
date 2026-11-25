import { Inject, Injectable } from '@nestjs/common';

import {
  PERMISSION_DEFINITIONS,
  PERMISSIONS,
  type PermissionDefinition,
} from '../../../shared/authorisation/permission.catalogue';
import {
  CannotDemoteSelfError,
  RoleNotFoundError,
  SystemRoleProtectedError,
} from '../domain/auth.errors';
// AU-033. En `shared/` desde el 14-08-2026: `configuration` guarda un código de
// permiso como dato (AG-094) y necesita responder los mismos dos códigos.
import {
  PermissionNotInstalledError,
  UnknownPermissionError,
} from '../../../shared/domain/errors/permission.errors';
import { ATTEND_PERMISSION } from '../../../shared/authorisation/attendance';
import { warningsFor } from '../domain/role-risk';

import { AttendanceChangeAnnouncer } from './attendance-change.announcer';

import {
  ROLE_ADMIN_REPOSITORY,
  type RoleAdminRepositoryPort,
  ROLE_PERMISSION_CACHE,
  type RolePermissionCachePort,
  type RoleView,
} from './admin-ports';
import {
  AuthAdminAuditTrail,
  permissionsSnapshot,
  roleSnapshot,
} from './auth-admin-audit.trail';
import type { Requester } from '../../../shared/kernel/requester';

/** The permission whose loss locks the installation (AU-024). */
const ADMINISTERS_USERS = 'user:manage';

/**
 * AU-033: the catalogue declared in code (D-002). Checked before any write so a
 * typo is refused instead of half-applying the role.
 */
const KNOWN_PERMISSIONS: ReadonlySet<string> = new Set(PERMISSIONS);

/**
 * AU-030. A clinic-defined role; its permissions are set separately through
 * `replacePermissions`.
 */
export interface CreateRoleCommand {
  code: string;
  name: string;
  description?: string | null;
}

/**
 * AU-030, AU-031. `active: false` is how a role that cannot be deleted — a
 * system role, or one with live grants — is retired.
 */
export interface UpdateRoleCommand {
  /** AU-051. */
  code?: string;
  name?: string;
  description?: string | null;
  active?: boolean;
}

/**
 * What a role is and what it carries: AU-030, AU-031, AU-033, AU-034, and the
 * two shapes of AU-024 that are about roles rather than about accounts.
 *
 * ROLES ARE DATA; PERMISSIONS ARE CODE. That asymmetry is the whole design and
 * it shows up in every method here: a clinic invents a role — an external
 * auditor, an insurance liaison — without a deploy, and cannot invent a
 * permission, because a permission only protects something if a route asks for
 * it. `UNKNOWN_PERMISSION` is what enforces the second half (AU-033, D-002).
 */
@Injectable()
export class RolesService {
  constructor(
    @Inject(ROLE_ADMIN_REPOSITORY)
    private readonly roles: RoleAdminRepositoryPort,
    @Inject(ROLE_PERMISSION_CACHE)
    private readonly cache: RolePermissionCachePort,
    private readonly trail: AuthAdminAuditTrail,
    /** AU-075. A collaborator of this module, like the trail. */
    private readonly attendance: AttendanceChangeAnnouncer,
  ) {}

  /** AU-031: deactivated roles travel only when explicitly asked for. */
  async list(includeInactive: boolean): Promise<readonly RoleView[]> {
    return this.roles.list(includeInactive);
  }

  /**
   * AU-033. The catalogue WITH its resource and its description, because
   * whoever assigns a permission has to know what they are granting — a screen
   * showing `record:sign` and nothing else is a screen where people tick boxes
   * by their shape.
   *
   * Read from the CODE and not from the `permission` table: the table is a
   * mirror kept for referential integrity, and if the two ever drift, the code
   * is the one that decides what a route actually checks.
   */
  catalogue(): readonly PermissionDefinition[] {
    // `PERMISSION_DEFINITIONS` and not `PERMISSION_CATALOGUE`: the constant
    // also carries `explicitGrantOnly`, which is an internal rule about who
    // may grant a permission and not part of the published shape. See the
    // projection's own comment.
    return PERMISSION_DEFINITIONS;
  }

  /** AU-030. `ROLE_CODE_DUPLICATE` comes from the unique index, not a read. */
  async create(
    command: CreateRoleCommand,
    requester: Requester,
  ): Promise<RoleView> {
    const created = await this.roles.create({
      code: command.code,
      name: command.name,
      description: command.description ?? null,
    });

    await this.trail.record('CREATE', created.id, requester, {
      after: roleSnapshot(created),
    });
    return created;
  }

  /**
   * AU-030, AU-031, AU-024.
   *
   * The CODE is not patchable, and neither is `isSystem`. The code identifies
   * the role in seeds, in logs and in support conversations, and the database
   * refuses to change it on a system role anyway (`trg_role_protect_system`);
   * the name is what an administrator actually wants to change.
   */
  async update(
    id: string,
    command: UpdateRoleCommand,
    requester: Requester,
  ): Promise<RoleView> {
    const role = await this.roles.findById(id);
    if (!role) throw new RoleNotFoundError();

    // AU-024, shape three. Deactivating a role stops it granting ANYTHING from
    // the next request — `role-permission.registry.ts` excludes inactive roles
    // in the query — so deactivating the last one that administers users is
    // the same catastrophe as deleting it, arrived at more quietly.
    if (command.active === false) {
      await this.assertNotTheLastAdministrator(
        id,
        'deactivated',
        requester.userId,
      );
    }

    // AU-051. A system role's code is an identifier the product relies on;
    // the trigger refuses it anyway, this says so before reaching it.
    const code =
      command.code === undefined || command.code === role.code
        ? undefined
        : command.code;
    if (code !== undefined && role.isSystem) {
      throw new SystemRoleProtectedError();
    }

    const updated = await this.roles.update(
      id,
      {
        code,
        name: command.name,
        description: command.description,
        active: command.active,
      },
      requester.userId,
    );
    if (!updated) throw new RoleNotFoundError();

    this.cache.invalidate();
    await this.trail.record('UPDATE', updated.id, requester, {
      before: roleSnapshot(role),
      after: roleSnapshot(updated),
    });
    // AU-075 (D-374 §4). Switching on or off a role that carries
    // `record:write` changes who attends at its holders' sites: their agenda
    // reads «N sin quien atienda» again now. A rename changes nothing there.
    if (
      updated.active !== role.active &&
      (await this.roles.listPermissions(id)).includes(ATTEND_PERMISSION)
    ) {
      await this.attendance.role(id);
    }
    return updated;
  }

  /**
   * AU-031, AU-024.
   *
   * Two refusals, both offering deactivation, and the SERVICE checks them
   * before the database does. The base has the final word — the trigger and
   * the RESTRICT foreign key are what make the guarantee real against a script
   * — but an answer that depends on a PostgreSQL message is an answer whose
   * wording changes with a minor version.
   */
  async delete(id: string, requester: Requester): Promise<void> {
    const role = await this.roles.findById(id);
    if (!role) throw new RoleNotFoundError();
    if (role.isSystem) throw new SystemRoleProtectedError();

    await this.assertNotTheLastAdministrator(id, 'deleted', requester.userId);

    const deleted = await this.roles.delete(id);
    if (!deleted) throw new RoleNotFoundError();

    this.cache.invalidate();
    await this.trail.record('UPDATE', id, requester);
  }

  /** AU-033. */
  async listPermissions(roleId: string): Promise<readonly string[]> {
    const role = await this.roles.findById(roleId);
    if (!role) throw new RoleNotFoundError();

    return this.roles.listPermissions(roleId);
  }

  /**
   * AU-033, AU-034, AU-024, AU-012.
   *
   * THE WARNINGS DO NOT BLOCK. AU-034 is explicit about it, and the reason is
   * that refusing outright pushes a small clinic — where the owner is also the
   * doctor — to share one account, which is strictly worse for the trail. The
   * warning travels in the response so the screen can show it, and the change
   * is already saved when it does.
   */
  async replacePermissions(
    roleId: string,
    codes: readonly string[],
    requester: Requester,
  ): Promise<{ permissions: readonly string[]; warnings: readonly string[] }> {
    const role = await this.roles.findById(roleId);
    if (!role) throw new RoleNotFoundError();

    const desired = [...new Set(codes)];

    // AU-033. Unknown codes are refused BEFORE anything is written: a role
    // half-updated because the fourth code was a typo is worse than a refusal.
    const unknown = desired.filter((code) => !KNOWN_PERMISSIONS.has(code));
    if (unknown.length > 0) throw new UnknownPermissionError(unknown);

    /**
     * AND THE OTHER HALF OF THE SAME QUESTION: the code declares them, but does
     * the `permission` mirror of THIS installation have them?
     *
     * The check above compares against the catalogue in the code, so it can
     * never catch this: the screen read that same catalogue to draw the
     * checkbox. What the foreign key answers to is the table, and between
     * deploying a version that declares a new permission and running
     * `pnpm db:seed:auth` the two disagree. `user:reset-mfa` (AU-035) is the
     * first one where it mattered, because it is the one an installation MUST
     * grant deliberately — so somebody is at that screen ticking it on purpose,
     * and what they got was «Datos inválidos».
     *
     * ONE READ, BEFORE ANYTHING IS WRITTEN, for the reason the check above
     * gives: the alternative is a foreign-key violation mid-transaction whose
     * only honest rendering is a generic database problem.
     *
     * IT IS ADVISORY, AND THE FOREIGN KEY IS STILL THE GUARD. The read is not
     * in the write's transaction, so a `DELETE` landing on `permission` in
     * between still ends in `RELATED_RECORD_MISSING` — rolled back whole, never
     * half-written. That window is nearly unreachable in practice: the sync
     * never deletes rows and the key is `onDelete: Restrict`, so it takes
     * somebody deleting by hand a permission no role holds. Widening this into
     * a locking read would buy a better message for that case and pay for it on
     * every save.
     */
    const installed = new Set(await this.roles.installedPermissions(desired));
    const notInstalled = desired.filter((code) => !installed.has(code));
    if (notInstalled.length > 0) {
      throw new PermissionNotInstalledError(notInstalled);
    }

    // AU-024, shapes two and three at once: taking `user:manage` off a role
    // may leave nobody administering the system, and it may leave the CALLER
    // unable to put it back — which is the same disaster reached by a
    // different door.
    if (!desired.includes(ADMINISTERS_USERS)) {
      await this.assertAdministrationSurvivesWithout(roleId, requester.userId);
    }

    // AU-052. What the replacement is about to overwrite, for the trail.
    const previous = await this.roles.listPermissions(roleId);
    const permissions = await this.roles.replacePermissions(
      roleId,
      desired,
      requester.userId,
    );

    // AU-012, AU-032: permissions are resolved per request with a short cache,
    // so this is what makes the change take effect NOW instead of within the
    // TTL — and «within the TTL» is long enough for whoever changed it to
    // conclude it did not work and change it again.
    this.cache.invalidate();

    await this.trail.record('UPDATE', roleId, requester, {
      before: permissionsSnapshot(previous),
      after: permissionsSnapshot(permissions),
    });

    // AU-075 (D-374 §4). `record:write` in or out of an ACTIVE role changes
    // who attends at its holders' sites; an inactive one lets nobody attend.
    if (
      role.active &&
      previous.includes(ATTEND_PERMISSION) !==
        permissions.includes(ATTEND_PERMISSION)
    ) {
      await this.attendance.role(roleId);
    }

    // AU-034: computed on what was actually saved, not on what was asked for.
    return { permissions, warnings: warningsFor(permissions) };
  }

  /**
   * AU-024. Refuses when losing this role would leave the installation with
   * no administration that anybody actually holds.
   *
   * COUNTING ROLES IS NOT ENOUGH, and the first version of this counted them.
   * A role that nobody holds administers nothing, so three ordinary screen
   * actions bricked the installation: create `SUPERVISOR`, give it
   * `user:manage` — allowed, it grants nothing to nobody — and now the count
   * is two, so deactivating the real administrator role passes silently.
   * `role-permission.registry.ts` drops inactive roles in the query, so the
   * caller loses every permission on their very next request and nobody holds
   * `SUPERVISOR`. Unrecoverable without `psql`.
   *
   * The database does not catch it either: `trg_role_permission_keep_admin`
   * fires on `role_permission`, and deactivating a `role` row never reaches
   * it. So the check has to be right here.
   *
   * The standard is the one its sibling below already applies: what survives
   * has to be ACTIVE, HELD by somebody, and held by the CALLER — otherwise an
   * administrator locks themselves out while the installation technically
   * survives.
   */
  private async assertNotTheLastAdministrator(
    roleId: string,
    verb: string,
    callerId: string,
  ): Promise<void> {
    const administering = await this.roles.rolesGranting(ADMINISTERS_USERS);
    if (!administering.some((role) => role.id === roleId)) return;

    // `liveGrants` is what turns «a role exists» into «somebody administers».
    const remaining = administering.filter((role) => role.id !== roleId);
    if (remaining.length === 0) {
      throw new CannotDemoteSelfError(
        `The last active role granting ${ADMINISTERS_USERS} cannot be ${verb}`,
      );
    }

    const held = new Set(await this.roles.liveRoleIdsOf(callerId));
    if (remaining.some((role) => held.has(role.id))) return;
    // The caller does not hold this one either, so nothing of theirs changes.
    if (!held.has(roleId)) return;

    throw new CannotDemoteSelfError(
      `An administrator cannot leave themselves without administration by having it ${verb}`,
    );
  }

  /**
   * AU-024. Refuses when removing `user:manage` from this role would leave
   * either the installation or the CALLER without administration.
   *
   * The two are checked together because they fail together in practice: the
   * administrator editing the role they themselves hold is the ordinary way
   * this happens, not an exotic one.
   */
  private async assertAdministrationSurvivesWithout(
    roleId: string,
    callerId: string,
  ): Promise<void> {
    const administering = await this.roles.rolesGranting(ADMINISTERS_USERS);
    const remaining = administering.filter((role) => role.id !== roleId);

    if (remaining.length === 0) {
      throw new CannotDemoteSelfError(
        `The last active role granting ${ADMINISTERS_USERS} cannot lose it`,
      );
    }

    const held = new Set(await this.roles.liveRoleIdsOf(callerId));
    if (remaining.some((role) => held.has(role.id))) return;
    // The caller does not hold this role either, so nothing of theirs changes.
    if (!held.has(roleId)) return;

    throw new CannotDemoteSelfError(
      'An administrator cannot remove their own user administration',
    );
  }
}
