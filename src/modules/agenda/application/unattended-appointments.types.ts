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
  facts: AttendanceFacts;
}

/** AG-220. What the listing needs from storage, and nothing else. */
export interface UnattendedAppointmentsReaderPort {
  /**
   * A page of the pending appointments of `siteId` —booked or confirmed from
   * the start of `today` (the clinical day of the app's clock), checked in or
   * in progress whatever the hour— whose practitioner cannot attend there, in
   * start order, and how many there are: `total`, and `toMove`, those whose
   * reason is not `NOT_BOOKING` (D-376 §2) plus the `NOT_BOOKING` that start
   * before `today` ends (D-377 §1). The query narrows; the domain names the
   * reason.
   */
  page(
    siteId: string,
    today: { startsAt: Date; endsAtExclusive: Date },
    page: { skip: number; take: number },
  ): Promise<{
    total: number;
    toMove: number;
    items: readonly UnattendedCandidate[];
  }>;
}

export const UNATTENDED_APPOINTMENTS_READER = Symbol(
  'UNATTENDED_APPOINTMENTS_READER',
);

export interface UnattendedAppointment extends Omit<
  UnattendedCandidate,
  'facts'
> {
  reason: UnattendedReason;
}
