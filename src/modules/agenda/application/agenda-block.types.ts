/**
 * AG-037, AG-038. Closing a stretch of a practitioner's agenda: leave,
 * theatre, a meeting.
 *
 * NO PATIENT AND NO CHANNEL: a block has neither, and the base says so
 * (`agenda_entry_patient_coherence`, `agenda_entry_booking_channel_coherence`).
 * NO SERVICE TYPE either — nothing is being attended.
 */
export interface BlockAgendaRequest {
  siteId: string;
  practitionerId: string;
  roomId?: string;
  startsAt: Date;
  endsAt: Date;
  /** Why the agenda is closed. Stored; not served back — see the adapter. */
  reason?: string;
}

/** AG-164. An edit of a block. */
export interface EditBlockRequest {
  siteId: string;
  entryId: string;
  startsAt?: Date;
  endsAt?: Date;
  roomId?: string | null;
  reason?: string;
}
