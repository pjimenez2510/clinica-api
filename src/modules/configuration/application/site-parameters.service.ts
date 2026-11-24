import { Inject, Injectable } from '@nestjs/common';

import {
  PersonCannotWorkResultsError,
  RoleCannotWorkResultsError,
  SiteParametersNotFoundError,
} from '../domain/configuration.errors';
import {
  SITE_PARAMETER_REPOSITORY,
  type SiteParameterRepository,
  type SiteParameterView,
} from '../domain/site-parameter.repository';
import {
  assertAtomFitsStoredDurations,
  assertBpReferenceCoherent,
  assertLeadWindowCoherent,
  assertParametersInRange,
  assertPermissionIsDeclared,
  missingResultsWork,
  recordRetentionOf,
  type RecordRetention,
  type SiteParametersPatch,
} from '../domain/site-parameters';
import { PERMISSIONS } from '../../../shared/authorisation/permission.catalogue';
import { PermissionNotInstalledError } from '../../../shared/domain/errors/permission.errors';

import { ConfigurationAuditTrail } from './configuration-audit.trail';
import { LiveEventBus } from '../../../shared/events/live-event-bus';
import type { Requester } from '../../../shared/kernel/requester';

/**
 * The operating numbers of a site: CF-062, CF-064, CF-065, CF-066.
 *
 * CF-064 IS SATISFIED BY WHAT THIS SERVICE DOES NOT DO. Changing a parameter
 * writes one row of `site_parameter` and nothing else: no revalidation pass,
 * no query over `agenda_entry`, no cancellation. A shortened maximum lead
 * cannot un-book the appointment somebody already has, because the code that
 * would have to do it does not exist and there is a test asserting the rows
 * are untouched. Saying this out loud is the point — «rige hacia adelante» is
 * easy to break later by adding a helpful cleanup.
 */
@Injectable()
export class SiteParametersService {
  constructor(
    @Inject(SITE_PARAMETER_REPOSITORY)
    private readonly repository: SiteParameterRepository,
    private readonly trail: ConfigurationAuditTrail,
    /** ORD-164. A new deadline or on-call role moves the critical queue. */
    private readonly liveEvents: LiveEventBus,
  ) {}

  /**
   * EN-032, EN-157, EN-158. How long the clinical record is kept, as the
   * installation declares it: the longest of its sites, from the last
   * attention, and nothing is purged when it runs out.
   */
  async recordRetention(): Promise<RecordRetention> {
    return recordRetentionOf(await this.repository.declaredRetentionYears());
  }

  /**
   * CF-062. A site always has a row — the base writes it on insert — so a
   * missing one means the site is unknown.
   */
  async get(siteId: string): Promise<SiteParameterView> {
    const parameters = await this.repository.find(siteId);
    if (!parameters) throw new SiteParametersNotFoundError();

    return parameters;
  }

  /**
   * CF-064, CF-065, CF-066.
   *
   * THE RANGES ARE CHECKED HERE AND NOT ONLY IN THE DTO. The DTO refuses what
   * is not an integer, which is the shape of the transport; the RANGE is a
   * rule of the clinic, it has to answer `PARAM_OUT_OF_RANGE` naming the range
   * (CF-065), and the same rule must hold for any future caller that is not an
   * HTTP request. The base checks it a third time, because a `psql` skips both.
   */
  async update(
    siteId: string,
    patch: SiteParametersPatch,
    requester: Requester,
  ): Promise<SiteParameterView> {
    assertParametersInRange(patch);

    /**
     * AG-101, AU-033. The permission that authorises an overbooking is a CODE
     * OF THE CATALOGUE stored as data, and this is where that stops being a
     * hope. Two questions, two answers, exactly as the roles screen answers
     * them:
     *
     *   1. Does the CODE declare it? `UNKNOWN_PERMISSION` (422). The catalogue
     *      in `permission.catalogue.ts` is the enumeration — a code nothing
     *      checks protects nothing, and stored here it would silently mean
     *      «nobody may authorise a sobrecupo» with nothing on screen saying so.
     *   2. Does THIS INSTALLATION have it? `PERMISSION_NOT_INSTALLED` (409).
     *      Between deploying a version that declares a permission and running
     *      `pnpm db:seed:auth`, the code says yes and the mirror says no — and
     *      the foreign key would answer that with a generic database problem
     *      over a form where nothing is wrong.
     *
     * BOTH BEFORE ANYTHING IS WRITTEN. The trigger in the base is still the
     * guarantee: this read is not in the write's transaction, so a `DELETE` on
     * `permission` landing in between still ends in the generic refusal —
     * rolled back whole, never half-written. Same window `RolesService`
     * documents, and just as unreachable: the sync never deletes.
     */
    // AG-142: the late-arrival override is a permission code too, and is
    // checked the same two ways.
    for (const field of [
      'overbookingPermission',
      'lateArrivalOverridePermission',
    ] as const) {
      const code = patch[field];
      if (code === undefined) continue;
      assertPermissionIsDeclared(code, PERMISSIONS, field);

      const installed = await this.repository.installedPermissions([code]);
      if (!installed.includes(code)) {
        throw new PermissionNotInstalledError([code], field);
      }
    }

    /**
     * ORD-046, ORD-065. A role that answers for a results worklist has to be
     * able to work it. Read before writing, like the permission above; a role
     * that does not exist is left to the foreign key (`ROLE_NOT_FOUND`).
     */
    for (const field of [
      'criticalEscalationRoleId',
      'unmatchedResultOwnerRoleId',
    ] as const) {
      const roleId = patch[field];
      if (!roleId) continue;
      const granted = await this.repository.rolePermissions(roleId);
      if (granted === null) continue;
      const missing = missingResultsWork(granted);
      if (missing.length > 0) throw new RoleCannotWorkResultsError(field, missing); // prettier-ignore
    }

    /**
     * ORD-179 (D-207 §2). The person named as the on-call has to be able to
     * work the critical queue AT THIS SITE. Read before writing, like the
     * roles above; one that does not exist is left to the foreign key.
     */
    if (patch.criticalEscalationUserId) {
      const granted = await this.repository.personPermissions(patch.criticalEscalationUserId, siteId); // prettier-ignore
      if (granted !== null) {
        const missing = missingResultsWork(granted);
        if (missing.length > 0) throw new PersonCannotWorkResultsError(missing); // prettier-ignore
      }
    }

    /**
     * D-021, the second half of the guarantee. `assertParametersInRange` says
     * the atom is a sane increment; this says it does not strand a duration
     * somebody already configured against the atom it replaces.
     *
     * ONLY WHEN THE ATOM IS BEING TOUCHED: reading every service type on a
     * request that moves the minimum lead would be a query nothing needs, and
     * `undefined` here means «leave it as it is», which strands nothing.
     */
    if (patch.slotAtomMinutes !== undefined) {
      assertAtomFitsStoredDurations(
        patch.slotAtomMinutes,
        await this.repository.configuredDurations(),
      );
    }

    // Read before writing, so coherence is judged on the RESULT: the two lead
    // numbers can arrive in different requests, and a minimum that is fine
    // today becomes absurd the moment somebody lowers the maximum.
    const current = await this.repository.find(siteId);
    if (!current) throw new SiteParametersNotFoundError();

    // `??` and never `||`: `0` minutes of minimum lead and `false` for past
    // booking are values a site chose, and the falsy test would silently
    // replace them with what the row already had.
    assertLeadWindowCoherent({
      minLeadMinutes: patch.minLeadMinutes ?? current.minLeadMinutes,
      maxLeadDays: patch.maxLeadDays ?? current.maxLeadDays,
      overbookingCap: patch.overbookingCap ?? current.overbookingCap,
      slotAtomMinutes: patch.slotAtomMinutes ?? current.slotAtomMinutes,
      allowPastBooking: patch.allowPastBooking ?? current.allowPastBooking,
      overbookingEnabled:
        patch.overbookingEnabled ?? current.overbookingEnabled,
      overbookingPermission:
        patch.overbookingPermission ?? current.overbookingPermission,
      waitlistMaxContactAttempts:
        patch.waitlistMaxContactAttempts ?? current.waitlistMaxContactAttempts,
      lateArrivalGraceMinutes:
        patch.lateArrivalGraceMinutes ?? current.lateArrivalGraceMinutes,
      lateArrivalOverridePermission:
        patch.lateArrivalOverridePermission ??
        current.lateArrivalOverridePermission,
      cancelledRetention:
        patch.cancelledRetention ?? current.cancelledRetention,
      // `!== undefined` and not `??`: for the roles `null` is «quien pidió»,
      // a value the site chose, and `??` would put back what the row had.
      criticalNoticeWithinMinutes: chosen(patch.criticalNoticeWithinMinutes, current.criticalNoticeWithinMinutes), // prettier-ignore
      criticalEscalationRoleId: chosen(patch.criticalEscalationRoleId, current.criticalEscalationRoleId), // prettier-ignore
      criticalEscalationUserId: chosen(patch.criticalEscalationUserId, current.criticalEscalationUserId), // prettier-ignore
      criticalReadBackRequired:
        patch.criticalReadBackRequired ?? current.criticalReadBackRequired,
      unmatchedResultOwnerRoleId: chosen(patch.unmatchedResultOwnerRoleId, current.unmatchedResultOwnerRoleId), // prettier-ignore
      unmatchedResultDeadlineHours:
        patch.unmatchedResultDeadlineHours ??
        current.unmatchedResultDeadlineHours,
      bpReferenceSystolic:
        patch.bpReferenceSystolic ?? current.bpReferenceSystolic,
      bpReferenceDiastolic:
        patch.bpReferenceDiastolic ?? current.bpReferenceDiastolic,
      assistantEnabled: patch.assistantEnabled ?? current.assistantEnabled,
      assistantHistorySummaryEnabled:
        patch.assistantHistorySummaryEnabled ??
        current.assistantHistorySummaryEnabled,
    });
    // EN-272. Judged on the result, like the lead window above.
    assertBpReferenceCoherent({
      bpReferenceSystolic:
        patch.bpReferenceSystolic ?? current.bpReferenceSystolic,
      bpReferenceDiastolic:
        patch.bpReferenceDiastolic ?? current.bpReferenceDiastolic,
    });

    const change = await this.repository.update(siteId, patch);
    // Somebody deleted the site between the read and the write. Answering 404
    // is truthful; retrying would be guessing what the caller wanted.
    if (!change) throw new SiteParametersNotFoundError();

    // AG-097, CF-066: «desde qué valor», and it is `change.before` rather than
    // the `current` read above ON PURPOSE. That read exists to judge coherence
    // and is already stale; `change.before` is the row this very statement
    // overwrote, read inside the same transaction. When two administrators
    // save at once, the two entries chain — each one's `before` is the other's
    // `after` — instead of both claiming to have started from the same value.
    await this.trail.record('UPDATE', change.after.siteId, requester, change);
    // ORD-164 (revisión clínica M1). The deadline and the on-call role decide
    // «Vencido» and whom to call: the open queues read them again now, not
    // at their next fallback tick.
    if (
      patch.criticalNoticeWithinMinutes !== undefined ||
      patch.criticalEscalationRoleId !== undefined ||
      // ORD-179. Whom an overdue value escalates to.
      patch.criticalEscalationUserId !== undefined ||
      // ORD-177. Whether one click records a notice: the open queues say it.
      patch.criticalReadBackRequired !== undefined
    ) {
      this.liveEvents.publish({ kind: 'critical-results', siteId: change.after.siteId }); // prettier-ignore
    }
    return change.after;
  }
}

/** The patched value when one was sent — `null` included — else the stored one. */
function chosen<T>(sent: T | undefined, stored: T): T {
  return sent === undefined ? stored : sent;
}
