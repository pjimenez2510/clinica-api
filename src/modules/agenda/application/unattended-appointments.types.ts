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
   * and the holidays it could observe, between two clinical dates inclusive.
   */
  agendaDays(
    siteId: string,
    from: ClinicalDate,
    to: ClinicalDate,
  ): Promise<{ rules: AgendaDayRule[]; holidays: Holiday[] }>;
}

/** AG-221. Writing and withdrawing «confirmed that they attend it». */
export interface AttendanceConfirmationWriterPort {
  /**
   * Sets (`confirmedById` given) or clears (`null`) the confirmation of an
   * appointment of the site that is still pending: booked or confirmed, not
   * released, starting from `todayStartsAt`. The trail row goes in the same
   * transaction. `NOT_FOUND` when no appointment of the site has that id.
   */
  write(input: {
    siteId: string;
    entryId: string;
    confirmedById: string | null;
    actorId: string;
    at: Date;
    todayStartsAt: Date;
    ip?: string;
    userAgent?: string;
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
