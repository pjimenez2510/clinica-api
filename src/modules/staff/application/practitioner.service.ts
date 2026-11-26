import { Inject, Injectable } from '@nestjs/common';

import { writeAudit } from '../../../shared/audit/access-audit.port';
import {
  ATTENDANCE_WITHDRAWAL,
  type AttendanceWithdrawal,
} from '../../../shared/contracts/attendance-withdrawal.port';
import {
  type ClinicalDate,
  addDays,
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import { LiveEventBus } from '../../../shared/events/live-event-bus';
import {
  ACESS_WARNING_DAYS,
  type AcessStatus,
  acessStatusOn,
} from '../domain/acess-eligibility';
import {
  AcessExpiredError,
  AcessMissingError,
  PractitionerNotFoundError,
} from '../domain/staff.errors';
import {
  type AcessExpiryRow,
  type FutureAppointmentsView,
  type PractitionerView,
  STAFF_REPOSITORY,
  type StaffRepository,
} from '../domain/staff.repository';

import { StaffAuditTrail } from './staff-audit.trail';
import type {
  Requester,
  SiteScopeFilter,
} from '../../../shared/kernel/requester';

/**
 * ST-052. The fields of the file this service edits, and nothing else: the
 * name and the e-mail belong to the account and are audited by `auth`.
 *
 * NOT the emergency contact's phone: it is a third person's data, outside
 * what D-150.1 lists, and this trail is never purged.
 */
export function practitionerSnapshot(view: PractitionerView): object {
  return {
    cedula: view.cedula,
    acessRegistration: view.acessRegistration,
    acessExpiresOn: view.acessExpiresOn,
    mspCode: view.mspCode,
    schedulable: view.schedulable,
    active: view.active,
  };
}

/** ST-005, as the warning screen reads it: the row plus how long is left. */
export interface AcessExpiryWarning extends AcessExpiryRow {
  daysToExpiry: number;
}

/**
 * The practitioner's file and their habilitación (S1).
 *
 * The authorisation decision is NOT here — the guard settled it from the
 * route's `@RequirePermission`. What IS here is what must hold whichever
 * endpoint asked: the audit entry on every mutation (ST-010), and the fact
 * that a practitioner with history is DEACTIVATED and never deleted.
 *
 * WHAT THIS SERVICE DOES NOT DO: check for a duplicate cedula, a duplicate
 * profile or existing history before writing. Two administrators registering
 * the same person in the same millisecond both read "free"; only the unique
 * index on `app_user.cedula`, the one on `practitioner.user_id` and the
 * RESTRICT foreign keys can arbitrate, and the adapter translates their
 * refusal into the codes the SPEC fixes.
 *
 * THE CLOCK ENTERS HERE AND NOWHERE DEEPER. `acessStatusOn` takes the clinical
 * date as a parameter so it can be tested without travelling in time; this
 * layer is where "today" is resolved, and it is resolved in
 * `America/Guayaquil` — a `::date` on the host's zone shifts the evening by a
 * day, which is exactly the kind of error that refuses a signature on a day
 * the ACESS paper says is valid.
 */
@Injectable()
export class PractitionerService {
  constructor(
    @Inject(STAFF_REPOSITORY)
    private readonly repository: StaffRepository,
    private readonly trail: StaffAuditTrail,
    private readonly liveEvents: LiveEventBus,
    /** ST-061: the marks are the agenda's to clear (ADR-011). */
    @Inject(ATTENDANCE_WITHDRAWAL)
    private readonly attendance: AttendanceWithdrawal,
  ) {}

  /** ST-010: administration lists everything on demand; selection defaults to active. */
  async list(includeInactive: boolean): Promise<readonly PractitionerView[]> {
    return this.repository.listPractitioners(includeInactive);
  }

  /** One practitioner, active or not; `PractitionerNotFoundError` when there is none. */
  async get(id: string): Promise<PractitionerView> {
    const practitioner = await this.repository.findPractitioner(id);
    if (!practitioner) throw new PractitionerNotFoundError();
    return practitioner;
  }

  /**
   * ST-055 (D-367 §5). What is still booked with this practitioner, so that
   * switching «Toma citas» off says it: the appointments are not touched —
   * it may be an urgent leave — but somebody has to move them.
   */
  async futureAppointments(
    id: string,
    now: Date,
    /** ST-060 (D-380 §3). The caller's `staff:read` scope. */
    sites: SiteScopeFilter,
  ): Promise<FutureAppointmentsView> {
    await this.get(id);
    return this.repository.futureAppointments(id, now, sites);
  }

  /** ST-001..ST-003, ST-006. */
  async create(
    input: { userId: string; mspCode?: string | null; schedulable?: boolean },
    requester: Requester,
  ): Promise<PractitionerView> {
    const created = await this.repository.createPractitioner({
      userId: input.userId,
      mspCode: input.mspCode ?? null,
      schedulable: input.schedulable ?? true,
    });
    await this.trail.record('CREATE', created.id, requester, {
      after: practitionerSnapshot(created),
    });
    return created;
  }

  /**
   * ST-001..ST-003, ST-006, ST-010. The cedula and the ACESS travel in this
   * patch even though they are stored on `app_user`: from the screen they are
   * the professional's file, and splitting the form across two endpoints would
   * mean a half-registered practitioner every time the second call failed.
   */
  async update(
    id: string,
    patch: {
      mspCode?: string | null;
      emergencyContactPhone?: string | null;
      schedulable?: boolean;
      active?: boolean;
      cedula?: string | null;
      acessRegistration?: string | null;
      acessExpiresOn?: ClinicalDate | null;
    },
    requester: Requester,
  ): Promise<PractitionerView> {
    // ST-052. The file as it stood, so the trail can say what was replaced.
    const before = await this.repository.findPractitioner(id);
    if (!before) throw new PractitionerNotFoundError();

    const updated = await this.repository.updatePractitioner(id, patch, {
      requester,
      at: new Date(),
    });
    if (!updated) throw new PractitionerNotFoundError();

    await this.trail.record('UPDATE', updated.id, requester, {
      before: practitionerSnapshot(before),
      after: practitionerSnapshot(updated),
    });
    if (
      before.schedulable !== updated.schedulable ||
      before.active !== updated.active
    ) {
      await this.announceToSites(updated.id);
    }
    return updated;
  }

  /**
   * ST-061 (D-382 §2, D-385 §1). «No atenderá sus citas»: the marks of
   * AG-221 on the pending appointments at `siteIds` (where the caller holds
   * `staff:manage`) are cleared, «Toma citas» untouched — the same clearing
   * the trigger does when it changes. Each site with one cleared hears
   * `agenda` after the commit: its button recounts now. `remaining` is what
   * is still confirmed afterwards, at whichever site: another site's
   * administrator says those.
   */
  async withdrawAttendanceConfirmations(
    id: string,
    siteIds: readonly string[],
    now: Date,
    requester: Requester,
  ): Promise<{
    cleared: number;
    bySite: readonly SiteCount[];
    remaining: readonly SiteCount[];
  }> {
    await this.get(id);
    const todayStartsAt = clinicalDayBounds(clinicalDateOf(now)).startsAt;
    const cleared = await this.attendance.withdraw({
      practitionerId: id,
      siteIds,
      todayStartsAt,
      audit: writeAudit(
        requester,
        'agenda_entry_attendance_confirmation',
        'DELETE',
      ),
    });
    if (cleared.length > 0) {
      // Clinical review (minor 1): the file says it too, so the history of
      // the practitioner tells the urgent leave from a reception «Deshacer».
      await this.trail.record('UPDATE', id, requester);
      for (const { siteId } of cleared) {
        this.liveEvents.publish({ kind: 'agenda', siteId });
      }
    }
    const left = await this.attendance.confirmedBySite(id, todayStartsAt);
    const names = await this.repository.siteNames(
      [...cleared, ...left].map((site) => site.siteId),
    );
    const named = (sites: readonly { siteId: string; count: number }[]) =>
      sites
        .map((site) => ({ ...site, siteName: names.get(site.siteId) ?? '' }))
        .sort((a, b) => a.siteName.localeCompare(b.siteName, 'es'));
    const bySite = named(cleared);
    return {
      cleared: bySite.reduce((sum, site) => sum + site.count, 0),
      bySite,
      remaining: named(left),
    };
  }

  /**
   * ST-055 (D-376 §1). «Toma citas» or the profile switched on or off moves
   * AG-220's list at every site the practitioner attends: the agenda open
   * there reads «N sin quien atienda» again now, not on focus. After the
   * write and the trail; a failed read of the sites loses the event —the
   * screen reads again on focus— never the response (AU-058).
   */
  private async announceToSites(practitionerId: string): Promise<void> {
    let sites: readonly { siteId: string }[];
    try {
      sites = await this.repository.listPractitionerSites(practitionerId);
    } catch {
      return;
    }
    for (const { siteId } of sites) {
      this.liveEvents.publish({ kind: 'agenda', siteId });
    }
  }

  /**
   * ST-010. The attempt is a DELETE and the outcome is usually not: the
   * RESTRICT foreign keys refuse the moment there is an appointment, an
   * encounter or a signed document, and the adapter turns that into
   * `PRACTITIONER_IN_USE`, whose sentence offers deactivation instead.
   *
   * Deleting a practitioner who never worked stays possible on purpose — a
   * profile created against the wrong account is a typo, and forcing the
   * clinic to keep a deactivated ghost of it forever is not caution, it is
   * clutter.
   */
  async delete(id: string, requester: Requester): Promise<void> {
    const deleted = await this.repository.deletePractitioner(id);
    if (!deleted) throw new PractitionerNotFoundError();

    await this.trail.record('UPDATE', id, requester);
  }

  /**
   * ST-005. Who has 30 days or fewer left, WITHOUT blocking anything.
   *
   * The window is a parameter with the requirement's number as its default:
   * the SPEC fixes 30 days as what the clinic is entitled to, not as the only
   * question anybody may ask.
   */
  async listAcessExpiring(
    withinDays: number = ACESS_WARNING_DAYS,
    today: ClinicalDate = clinicalDateOf(new Date()),
  ): Promise<readonly AcessExpiryWarning[]> {
    const rows = await this.repository.listAcessExpiringThrough(
      addDays(today, withinDays),
    );

    return rows.map((row) => ({
      ...row,
      // Through the same function the refusal uses, so the warning and the
      // block can never disagree about which day is the last one.
      daysToExpiry:
        acessStatusOn(
          {
            registration: row.acessRegistration,
            expiresOn: row.acessExpiresOn,
          },
          today,
        ).daysToExpiry ?? 0,
    }));
  }

  /**
   * ST-002, ST-004 — THE signature-time check (D-009, REQ-041).
   *
   * It REFUSES rather than reporting, and that is the requirement: whoever is
   * about to sign a note, a prescription or a certificate asks this, and an
   * expired registration has to stop them. Reporting `{eligible: false}` with
   * a 200 would make the refusal optional for every future caller, and the one
   * that forgot to read the flag would sign anyway.
   *
   * `agenda` DOES NOT CALL THIS AND MUST NOT. D-009 settled that an expired
   * ACESS blocks the signature and never the booking, so this module stays
   * outside the booking path entirely.
   */
  async assertMaySign(
    practitionerId: string,
    on: ClinicalDate = clinicalDateOf(new Date()),
  ): Promise<AcessStatus> {
    const practitioner = await this.get(practitionerId);
    const status = acessStatusOn(
      {
        registration: practitioner.acessRegistration,
        expiresOn: practitioner.acessExpiresOn,
      },
      on,
    );

    if (status.reason === 'MISSING') throw new AcessMissingError();
    // Non-null: `EXPIRED` is only reachable with a date in hand.
    if (status.reason === 'EXPIRED') {
      throw new AcessExpiredError(status.expiresOn ?? on);
    }
    return status;
  }
}

/** ST-061. Appointments of one site, with its name. */
interface SiteCount {
  siteId: string;
  siteName: string;
  count: number;
}
