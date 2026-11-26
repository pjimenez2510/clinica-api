import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import type { Holiday } from '../domain/holiday-calendar';
import type { AgendaDayRule } from '../domain/next-agenda-day';
import type {
  AttendanceFacts,
  UnattendedReason,
} from '../domain/unattended-appointment';

/** AG-220. An appointment of the site and what is known of its practitioner. */
export interface UnattendedCandidate {
  entryId: string;
  startsAt: Date;
  endsAt: Date;
  status: 'BOOKED' | 'CONFIRMED' | 'CHECKED_IN' | 'IN_PROGRESS';
  patientId: string;
  patientName: string;
  practitionerId: string;
  practitionerName: string;
  /** AG-221: who confirmed that the practitioner attends it, and when. */
  attendanceConfirmed: { byName: string; at: Date } | null;
  facts: AttendanceFacts;
}

/** AG-220. What the listing needs from storage, and nothing else. */
export interface UnattendedAppointmentsReaderPort {
  /**
   * A page of the pending appointments of `siteId` —booked or confirmed from
   * the start of `today` (the clinical day of the app's clock), checked in or
   * in progress whatever the hour— whose practitioner cannot attend there, in
   * start order, and how many there are: `total`, and `toMove`, those whose
   * reason is not `NOT_BOOKING` (D-376 §2) plus the `NOT_BOOKING` not
   * confirmed (AG-221) that start before `notBookingUntil` (AG-222). The query
   * narrows; the domain names the reason.
   */
  page(
    siteId: string,
    window: { todayStartsAt: Date; notBookingUntil: Date },
    page: { skip: number; take: number },
  ): Promise<{
    total: number;
    toMove: number;
    items: readonly UnattendedCandidate[];
  }>;

  /**
   * AG-222. The active schedule rules of active practitioners at the site,
   * and the holidays it could observe, between two clinical dates inclusive
   * (a window of 14 days: two calendar years at most).
   */
  agendaDays(
    siteId: string,
    from: ClinicalDate,
    to: ClinicalDate,
  ): Promise<{
    rules: AgendaDayRule[];
    holidays: Holiday[];
    /** AG-093: the years of the range whose holidays were loaded. */
    calendarYears: number[];
  }>;
}

/** AG-221. Writing and withdrawing «confirmed that they attend it». */
export interface AttendanceConfirmationWriterPort {
  /**
   * Confirms (`confirm` given) or withdraws (`null`) on an appointment of the
   * site that is still pending: booked or confirmed, not released, starting
   * from `todayStartsAt`. Confirming also needs the row to be the one reception
   * asked about —that hour, that practitioner— and the practitioner still with
   * «Toma citas» off. The trail row is written only when the mark changes, in
   * the same transaction. Confirming what is already confirmed answers the
   * existing stamp; withdrawing what is not confirmed answers `null`.
   */
  write(input: {
    siteId: string;
    entryId: string;
    confirm: { startsAt: Date; practitionerId: string } | null;
    actorId: string;
    /** The trail row: who, from where, and whether it confirms or withdraws. */
    audit: WriteAudit;
    at: Date;
    todayStartsAt: Date;
  }): Promise<
    | {
        kind: 'WRITTEN';
        attendanceConfirmed: { byName: string; at: Date } | null;
      }
    | { kind: 'NOT_FOUND' }
    | { kind: 'NOT_OPEN' }
  >;
}

export const ATTENDANCE_CONFIRMATION_WRITER = Symbol(
  'ATTENDANCE_CONFIRMATION_WRITER',
);

export const UNATTENDED_APPOINTMENTS_READER = Symbol(
  'UNATTENDED_APPOINTMENTS_READER',
);

export interface UnattendedAppointment extends Omit<
  UnattendedCandidate,
  'facts'
> {
  reason: UnattendedReason;
}
