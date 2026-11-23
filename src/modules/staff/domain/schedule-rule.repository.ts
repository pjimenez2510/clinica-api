import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import type { BookedInterval } from './schedule-conflicts';

/**
 * What editing a practitioner's schedule needs from storage (ST-040..ST-046).
 *
 * A SEPARATE PORT FROM `StaffRepository`, and not for size: the two have
 * different reasons to change. The profile answers to the habilitación and the
 * catalogue; the schedule answers to the exclusion constraint and to what the
 * agenda derives from it. Nothing here overlaps with anything there.
 *
 * WHAT IS DELIBERATELY ABSENT: `wouldOverlap()`. ST-042 lives in the base as
 * `schedule_rule_no_overlap`, and a method that answered it would be a read
 * that is stale before it returns — which is the exact bug the EXCLUDE exists
 * to make impossible.
 */

/** A schedule rule as the administration screen lists it. */
export interface ScheduleRuleView {
  id: string;
  practitionerId: string;
  siteId: string;
  /** ISO-8601: 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** `HH:MM`, wall clock. Never an instant: this is "Mondays from 08:00". */
  startTime: string;
  endTime: string;
  validFrom: ClinicalDate;
  /** `null` means still in force (ST-041). */
  validTo: ClinicalDate | null;
  active: boolean;
}

/** A rule as it is written. No `active`: a new rule is active, and closing is `update`. */
export interface ScheduleRuleWrite {
  practitionerId: string;
  siteId: string;
  weekday: number;
  startTime: string;
  endTime: string;
  validFrom: ClinicalDate;
  validTo: ClinicalDate | null;
}

/** ST-053. One rule of the clinic's schedule, with whose and where. */
export interface ClinicScheduleRuleView extends ScheduleRuleView {
  /** «Apellidos, Nombres», as every list of people in the clinic. */
  practitionerName: string;
  siteName: string;
}

/** ST-053. What the clinic's schedule is narrowed by. */
export interface ClinicScheduleFilter {
  siteIds?: readonly string[];
  weekday?: number;
  practitionerId?: string;
  /**
   * D-360 §1. The status pill: in force (the default), closed —deactivated or
   * ended before today— or both.
   */
  status: ClinicScheduleStatus;
}

/** ST-053. In force, closed, or both. */
export type ClinicScheduleStatus = 'current' | 'closed' | 'all';

/** ST-053 (D-360 §1). How many in force and closed match the other filters. */
export interface ClinicScheduleStatusCounts {
  current: number;
  closed: number;
}

// The port described at the top of this file.
export interface ScheduleRuleRepository {
  /** ST-053. A page of every practitioner's rules, by weekday, start and surname. */
  listClinic(
    filter: ClinicScheduleFilter,
    page: { page: number; pageSize: number },
    today: ClinicalDate,
  ): Promise<{
    items: readonly ClinicScheduleRuleView[];
    total: number;
    statusCounts: ClinicScheduleStatusCounts;
  }>;

  listByPractitioner(
    practitionerId: string,
    includeClosed: boolean,
  ): Promise<readonly ScheduleRuleView[]>;

  findRule(id: string): Promise<ScheduleRuleView | null>;

  /**
   * ST-040. Nothing is checked for overlap first: PostgreSQL arbitrates and
   * the refusal reaches the client as `SCHEDULE_RULE_OVERLAP` (ST-042).
   */
  create(rule: ScheduleRuleWrite): Promise<ScheduleRuleView>;

  /** `null` when the row is gone. */
  update(
    id: string,
    patch: Partial<Omit<ScheduleRuleWrite, 'practitionerId'>> & {
      active?: boolean;
    },
  ): Promise<ScheduleRuleView | null>;

  /**
   * ST-050. Closes the rule on `closesOn` and opens `opens`, AS ONE
   * TRANSACTION: apart, there would be a day with no schedule or an overlap
   * the exclusion constraint refuses. `null` when the row is gone.
   */
  split(
    id: string,
    closesOn: ClinicalDate,
    opens: ScheduleRuleWrite,
  ): Promise<ScheduleRuleView | null>;

  /** ST-007: whether the practitioner attends at that site at all. */
  practitionerWorksAt(practitionerId: string, siteId: string): Promise<boolean>;

  /** ST-006: a non-schedulable practitioner admits no new rule. */
  isSchedulable(practitionerId: string): Promise<boolean | null>;

  /**
   * ST-043. Appointments of this practitioner, at this site, still standing
   * from `from` onwards. Released and cancelled entries are excluded — a freed
   * slot is not a conflict, it is a free slot — and so are blocks, which is
   * what `kind` distinguishes.
   *
   * OVERBOOKINGS ARE INCLUDED. An urgent case squeezed in outside the calendar
   * (`blocks_calendar = false`) is a patient who is expecting to be seen, so
   * it is one of the appointments a schedule change strands; the adapter's
   * comment explains why the agenda's exclusion predicate does not transfer.
   *
   * Asked once per site. The caller passes the site the rule LEFT as well when
   * a rule moved, which is why this takes one site and not the rule.
   */
  bookedFrom(
    practitionerId: string,
    siteId: string,
    from: ClinicalDate,
  ): Promise<readonly BookedInterval[]>;

  /**
   * D-021, ST-045. What that site dices its day into.
   *
   * THE RULE NO LONGER CARRIES ITS OWN SLOT LENGTH, so the one check that
   * needed it — «el turno cabe al menos una vez en la franja» — has to read the
   * site's atom. `null` when the site has no parameter row, which is the
   * AG-095 case and means «nothing to compare against», never «zero minutes».
   *
   * It reads `site_parameter`, `configuration`'s table, through this module's
   * own adapter; see `SpecialtiesRepository.siteSlotAtoms` for why that is what
   * a port is for.
   */
  slotAtomOfSite(siteId: string): Promise<number | null>;
}

export const SCHEDULE_RULE_REPOSITORY = Symbol('ScheduleRuleRepository');
