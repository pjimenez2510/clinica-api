import type { AgendaEntryView } from '../domain/agenda.repository';

/**
 * One appointment as the controller hands it over. Nothing here is trusted:
 * the channel, the window, the grid and the chart are each judged by the
 * booking policy, and the author travels apart as the `Requester`.
 */
export interface BookAppointmentRequest {
  siteId: string;
  practitionerId: string;
  patientId: string;
  roomId?: string;
  startsAt: Date;
  endsAt: Date;
  /** Unvalidated: `checkBookingChannel` decides (AG-034). */
  bookingChannel: string;
  /**
   * SP-028: the consultation service recepción chose, left registered on the
   * entry. Must be an ACTIVE service of kind CONSULTATION.
   */
  serviceId?: string;
  reason?: string;
  /**
   * AG-035, D-005. Present when the caller DECLARES an overbooking: the
   * documented way of booking off the grid, with a reason and somebody else's
   * authorisation.
   *
   * ITS ABSENCE IS ALSO A DECLARATION. A booking without it is judged by the
   * grid (AG-028, AG-104) and no reason or authoriser can reach the row — the
   * exception has to be asked for, never inferred from an interval that
   * happens not to fit.
   */
  overbooking?: DeclaredOverbooking;
}

/** AG-035, AG-101, AG-103: what the caller declares when breaking the grid. */
export interface DeclaredOverbooking {
  /** AG-035. Optional, from a short list; stored trimmed or `null`. */
  reason?: string;
  /**
   * AG-101, AG-103. The account that authorises it — never the one booking,
   * unless that person holds `agenda:overbook:self`.
   */
  authorisedById: string;
}

/**
 * AG-110. The appointment that WAS created, and what is worth saying about it.
 *
 * The warnings are a field of the RESULT and not an exception, because the
 * booking succeeded: an empty array is the ordinary case and means there is
 * nothing to say, never a refusal. Same shape as `RolePermissions.warnings`
 * in `auth` (AU-034), which is the precedent for «advertirlo sin impedirlo».
 */
export interface BookedAppointment {
  entry: AgendaEntryView;
  warnings: readonly string[];
}

/**
 * AG-050, AG-162 (D-127). An edit of an appointment in place. Every field is
 * optional and absent means «as it is». `null` clears the room or the motive.
 */
export interface EditEntryRequest {
  siteId: string;
  entryId: string;
  /** AG-050. Both or neither: the DTO refuses one without the other. */
  startsAt?: Date;
  endsAt?: Date;
  /** AG-115. Who will attend it now. */
  practitionerId?: string;
  /** AG-115, SP-028. */
  serviceId?: string;
  roomId?: string | null;
  /** The motive of the visit. Written, never served back (AG-072). */
  reason?: string | null;
  /** Unvalidated: `checkBookingChannel` decides (AG-034). */
  bookingChannel?: string;
  /** AG-162. Only before the arrival. */
  patientId?: string;
}

/** AG-050, AG-162. The edited entry and what is worth saying about it. */
export interface EditedAppointment {
  entry: AgendaEntryView;
  /** AG-110, exactly as booking answers it. Empty is the ordinary case. */
  warnings: readonly string[];
}
