import { Inject, Injectable } from '@nestjs/common';

import type { Principal } from '../../../shared/authorisation/principal';
import { assertSitesInScope } from '../../../shared/authorisation/site-scope';
import { resolveDuration } from '../../../shared/domain/duration-resolution';
import { LiveEventBus } from '../../../shared/events/live-event-bus';
import {
  ConsultationNotFoundError,
  SpecialtyNotFoundError,
} from '../../../shared/domain/errors/master-data.errors';
import {
  assertDurationFitsSlotAtom,
  clinicSlotAtom,
} from '../../../shared/domain/slot-atom';
import {
  InactiveSpecialtyAssignmentError,
  PractitionerNotFoundError,
  PrimarySpecialtyRequiredError,
} from '../domain/staff.errors';
import {
  type AttendRoleView,
  PractitionerSiteView,
  type PractitionerSpecialtyView,
  STAFF_REPOSITORY,
  type SpecialtyAssignment,
  type StaffRepository,
} from '../domain/staff.repository';

import { StaffAuditTrail } from './staff-audit.trail';
import type { Requester } from '../../../shared/kernel/requester';

/** One row of the duration listing, with the D-010 hierarchy resolved (ST-009). */
export interface PractitionerDurationView {
  serviceId: string;
  serviceName: string;
  specialtyId: string;
  specialtyName: string;
  baseMinutes: number;
  exceptionMinutes: number | null;
  /** exception → base, by `resolveDuration`; the rule level belongs to agenda. */
  resolvedMinutes: number;
}

/**
 * WHERE a practitioner attends and WHAT they practise: sites (ST-007),
 * specialties (ST-008) and their own durations (ST-009).
 *
 * SPLIT FROM `PractitionerService` BECAUSE THEY CHANGE FOR DIFFERENT REASONS.
 * The profile answers to the habilitación — the ACESS, the MSP code, whether
 * the person is still employed. These three answer to the clinic's map and its
 * catalogue: a new site, a specialty deactivated, a duration the doctor
 * insists on. Together they would be fourteen public use cases in one class,
 * which is over the limit ADR-008 §2 sets, and the limit is there because a
 * class nobody can hold in their head is a class where an invariant gets
 * added twice.
 *
 * ST-008 AND ST-009 ARRIVED HERE FROM `specialties` ON 13-08-2026, settling
 * the debt that SPEC declared on the 12th. The behaviour is unchanged and so
 * are the error codes; only the owner and the path did.
 */
@Injectable()
export class PractitionerAssignmentsService {
  constructor(
    @Inject(STAFF_REPOSITORY)
    private readonly repository: StaffRepository,
    private readonly trail: StaffAuditTrail,
    private readonly liveEvents: LiveEventBus,
  ) {}

  // --- Sites (ST-007) --------------------------------------------------------

  async listSites(
    practitionerId: string,
  ): Promise<readonly PractitionerSiteView[]> {
    await this.requirePractitioner(practitionerId);
    return this.repository.listPractitionerSites(practitionerId);
  }

  /**
   * ST-054 (D-367). The roles with `ATTEND_PERMISSION` the practitioner's
   * account already holds somewhere: what the sites screen proposes to grant
   * where `canAttend` is false. It proposes; it never grants.
   */
  async listAttendRoles(
    practitionerId: string,
  ): Promise<readonly AttendRoleView[]> {
    await this.requirePractitioner(practitionerId);
    return this.repository.listAttendRoles(practitionerId);
  }

  /** ST-054. See `StaffRepository.accountActive`. */
  async accountActive(practitionerId: string): Promise<boolean> {
    return this.repository.accountActive(practitionerId);
  }

  /**
   * ST-007. Replace-set, which is why it is a PUT: the body is the whole list
   * of sites the practitioner attends at, and what is not named disappears.
   *
   * NOTHING VERIFIES THE SITES EXIST FIRST. The foreign key does, and
   * `staff.constraints.ts` turns its refusal into `SITE_NOT_FOUND` with the
   * field pointing at the list — one round trip instead of two, and no window
   * between the check and the write in which a site is deactivated.
   *
   * ST-047 IS CHECKED HERE AND NOT BY THE GUARD, and the reason is the same
   * one AG-105 gives for the room: guards run before the pipes, so a site that
   * travels in the BODY is unvalidated and unusable for an authorisation
   * decision. The route declares `'query'` and the caller's own resolved scope
   * — never anything taken from the request — is what narrows it.
   *
   * BOTH ENDS OF THE REPLACEMENT ARE JUDGED, and that is not belt and braces:
   * a caller scoped to Norte sending `[Norte]` over a practitioner who also
   * attends Sur would DROP the Sur row, and the practitioner would vanish from
   * another city's list of bookable people (AG-108) without anybody there
   * deciding it. What is being set and what is being replaced are both changes
   * to a site's agenda, so both have to be inside the caller's scope.
   */
  async replaceSites(
    practitionerId: string,
    siteIds: readonly string[],
    requester: Requester,
    caller: Principal,
  ): Promise<readonly PractitionerSiteView[]> {
    await this.requirePractitioner(practitionerId);

    const current = await this.repository.listPractitionerSites(practitionerId);
    // ST-047. Before the write and before any refusal that could describe the
    // clinic's map: `SITE_SCOPE_DENIED` names the permission, never a site.
    assertSitesInScope(caller, 'staff:manage', [
      ...siteIds,
      ...current.map((site) => site.siteId),
    ]);

    // ST-058 (D-378 §1). The last site taken away switches the practitioner
    // off in the same transaction: one who attends nowhere is anybody's to
    // administer (ST-057), and must not come back bookable by accident. Only
    // an active one: an inactive file is not «deactivated» twice in the trail.
    const wasActive =
      (await this.repository.findPractitioner(practitionerId))?.active ?? false;
    const deactivate = wasActive && siteIds.length === 0 && current.length > 0;
    await this.repository.replacePractitionerSites(practitionerId, siteIds, {
      deactivate,
      actor: { requester, at: new Date() },
    });
    const after = await this.repository.listPractitionerSites(practitionerId);
    // ST-052. The list of sites before and after the replacement, and ST-058
    // whether it was active, so the deactivation reads as one.
    await this.trail.record('UPDATE', practitionerId, requester, {
      before: {
        siteIds: current.map((site) => site.siteId),
        active: wasActive,
      },
      after: {
        siteIds: after.map((site) => site.siteId),
        active: wasActive && !deactivate,
      },
    });

    // ST-056 (D-374 §4). A site unmarked leaves its appointments without
    // anybody to attend them, and one marked anew may take them back: the
    // agenda open there reads «N sin quien atienda» again now, not on focus.
    // After the write and the trail; `publish` never throws (AU-058).
    const was = new Set(current.map((site) => site.siteId));
    const is = new Set(after.map((site) => site.siteId));
    for (const siteId of [
      ...[...was].filter((id) => !is.has(id)),
      ...[...is].filter((id) => !was.has(id)),
    ]) {
      this.liveEvents.publish({ kind: 'agenda', siteId });
    }

    return after;
  }

  // --- Specialties (ST-008) --------------------------------------------------

  /** ST-008: the primary flag travels with each row, primary first. */
  async listSpecialties(
    practitionerId: string,
  ): Promise<readonly PractitionerSpecialtyView[]> {
    await this.requirePractitioner(practitionerId);
    return this.repository.listPractitionerSpecialties(practitionerId);
  }

  /**
   * ST-008: the whole assignment in one request — at least one specialty,
   * exactly one primary. SP-004 survives the move: a deactivated specialty is
   * refused for ids the practitioner did not already hold; the ones already
   * assigned survive intact, deactivated or not, because deactivating a
   * specialty must not amputate existing references.
   */
  async replaceSpecialties(
    practitionerId: string,
    items: readonly SpecialtyAssignment[],
    requester: Requester,
  ): Promise<readonly PractitionerSpecialtyView[]> {
    await this.requirePractitioner(practitionerId);

    const primaries = items.filter((item) => item.isPrimary).length;
    if (items.length === 0 || primaries !== 1) {
      throw new PrimarySpecialtyRequiredError(primaries);
    }

    const specialties = await this.repository.findSpecialtiesByIds(
      items.map((item) => item.specialtyId),
    );
    const byId = new Map(specialties.map((specialty) => [specialty.id, specialty])); // prettier-ignore
    const current =
      await this.repository.listPractitionerSpecialties(practitionerId);
    const alreadyHeld = new Set(current.map((row) => row.specialtyId));

    for (const item of items) {
      const specialty = byId.get(item.specialtyId);
      if (!specialty) throw new SpecialtyNotFoundError();
      if (!specialty.active && !alreadyHeld.has(item.specialtyId)) {
        throw new InactiveSpecialtyAssignmentError();
      }
    }

    await this.repository.replacePractitionerSpecialties(practitionerId, items);
    const after =
      await this.repository.listPractitionerSpecialties(practitionerId);
    // ST-052. The assignment before and after, primary flag included.
    await this.trail.record('UPDATE', practitionerId, requester, {
      before: { specialties: specialtyAssignmentsOf(current) },
      after: { specialties: specialtyAssignmentsOf(after) },
    });

    return after;
  }

  // --- Duration exceptions (ST-009) ------------------------------------------

  /**
   * ST-009 as a listing: every consultation the practitioner can serve, with
   * the duration already resolved through the SAME function the agenda uses.
   * The rule level is absent on purpose — a base duration always exists here,
   * and the schedule rule belongs to the booking, not to the file.
   */
  async listDurations(
    practitionerId: string,
  ): Promise<readonly PractitionerDurationView[]> {
    await this.requirePractitioner(practitionerId);

    const rows =
      await this.repository.listPractitionerDurations(practitionerId);
    return rows.map((row) => ({
      ...row,
      // Non-null: `baseMinutes` is NOT NULL in the base, so the hierarchy
      // always lands somewhere before the rule level.
      resolvedMinutes:
        resolveDuration({
          exceptionMinutes: row.exceptionMinutes,
          serviceMinutes: row.baseMinutes,
        }) ?? row.baseMinutes,
    }));
  }

  /** ST-009. A PUT: setting it twice is the same exception, not two. */
  async setDurationException(
    practitionerId: string,
    serviceId: string,
    durationMinutes: number,
    requester: Requester,
  ): Promise<void> {
    await this.requirePractitioner(practitionerId);
    if (!(await this.repository.isActiveConsultation(serviceId))) {
      throw new ConsultationNotFoundError();
    }

    /**
     * SP-022, D-021. The exception has to be a whole number of slots too, and
     * it is refused HERE — at save time — for the same reason the base
     * duration is: a 25-minute exception on a 10-minute grid is inside
     * `duration_exception_range` and still impossible to book.
     *
     * IT IS THE RUNG THAT WINS (SP-023), so leaving it out would make the
     * guarantee cosmetic: every consultation could tile the grid and one
     * doctor's override would still strand every appointment of theirs.
     */
    assertDurationFitsSlotAtom(
      'durationMinutes',
      durationMinutes,
      clinicSlotAtom(await this.repository.siteSlotAtoms()),
    );

    const exceptionBefore = await this.currentException(
      practitionerId,
      serviceId,
    );
    await this.repository.upsertDurationException(
      practitionerId,
      serviceId,
      durationMinutes,
    );
    // ST-052. `null` before means there was no exception: this one is new.
    await this.trail.record('UPDATE', practitionerId, requester, {
      before: { serviceId, exceptionMinutes: exceptionBefore },
      after: { serviceId, exceptionMinutes: durationMinutes },
    });
  }

  /**
   * ST-009. Removing an exception that is not there is not an error: the
   * caller wanted it gone and it is gone. Only an actual removal is audited —
   * recording a no-op would write noise into the trail.
   */
  async removeDurationException(
    practitionerId: string,
    serviceId: string,
    requester: Requester,
  ): Promise<void> {
    await this.requirePractitioner(practitionerId);

    const exceptionBefore = await this.currentException(
      practitionerId,
      serviceId,
    );
    const removed = await this.repository.deleteDurationException(
      practitionerId,
      serviceId,
    );
    if (removed) {
      await this.trail.record('UPDATE', practitionerId, requester, {
        before: { serviceId, exceptionMinutes: exceptionBefore },
        after: { serviceId, exceptionMinutes: null },
      });
    }
  }

  /**
   * ST-052. The exception a practitioner holds for one consultation, or `null`.
   * Read only so the trail can say what an edit replaced; nothing is decided
   * on it — the upsert and the delete are single statements either way.
   */
  private async currentException(
    practitionerId: string,
    serviceId: string,
  ): Promise<number | null> {
    const rows =
      await this.repository.listPractitionerDurations(practitionerId);
    return (
      rows.find((row) => row.serviceId === serviceId)?.exceptionMinutes ?? null
    );
  }

  /** 404 before any assignment is touched, so a write never reaches an unknown practitioner. */
  private async requirePractitioner(practitionerId: string): Promise<void> {
    const practitioner = await this.repository.findPractitioner(practitionerId);
    if (!practitioner) throw new PractitionerNotFoundError();
  }
}

/** ST-052. The assignment as a plain list, without the display names. */
function specialtyAssignmentsOf(
  rows: readonly PractitionerSpecialtyView[],
): SpecialtyAssignment[] {
  return rows.map((row) => ({
    specialtyId: row.specialtyId,
    isPrimary: row.isPrimary,
  }));
}
