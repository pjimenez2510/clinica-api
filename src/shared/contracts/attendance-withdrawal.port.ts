import type { WriteAudit } from '../audit/access-audit.port';

/**
 * ST-061 (D-382 §2). How `staff` says «no atenderá sus citas» without writing
 * `agenda_entry` (ADR-011: the appointment and its mark of AG-221 are the
 * agenda's). `staff` judges WHO may ask —the practitioner's file and the sites
 * of the marked appointments— and `agenda` decides what «pending» is and
 * clears its own column with its own trail.
 */
export interface AttendanceWithdrawalInput {
  practitionerId: string;
  /**
   * The sites where the caller holds `staff:manage` (D-385 §1): nothing
   * outside them is cleared.
   */
  siteIds: readonly string[];
  /** Start of today's clinical day in Guayaquil, from the app's clock. */
  todayStartsAt: Date;
  /** Who asks: one trail row per appointment, without its id. */
  audit: WriteAudit;
}

export interface AttendanceWithdrawal {
  /**
   * How many of the practitioner's pending appointments (booked or
   * confirmed, unreleased, from `todayStartsAt`) carry the mark, by site.
   */
  confirmedBySite(
    practitionerId: string,
    todayStartsAt: Date,
  ): Promise<readonly { siteId: string; count: number }[]>;
  /**
   * Clears those marks at `siteIds`, in one transaction with one trail row
   * per appointment; how many, by site. Announces nothing: the caller does,
   * after the commit.
   */
  withdraw(
    input: AttendanceWithdrawalInput,
  ): Promise<readonly { siteId: string; count: number }[]>;
}

export const ATTENDANCE_WITHDRAWAL = Symbol('AttendanceWithdrawal');
