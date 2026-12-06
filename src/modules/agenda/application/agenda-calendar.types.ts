import type { ClinicalDate } from '../../../shared/domain/clinic-time';

/**
 * AG-017, AG-018. One site's day, optionally narrowed to a practitioner or a
 * room. The date is Ecuadorian and becomes instants only inside the service
 * (AG-001), never in the client.
 */
export interface DailyAgendaRequest {
  siteId: string;
  /** The Ecuadorian calendar date, `YYYY-MM-DD`. */
  date: ClinicalDate;
  practitionerId?: string;
  roomId?: string;
  /** AG-018. Defaults to leaving released entries out. */
  includeReleased?: boolean;
}

/** AG-178. A day's request over several days, `to` included. */
export interface AgendaRangeRequest extends Omit<DailyAgendaRequest, 'date'> {
  from: ClinicalDate;
  to: ClinicalDate;
}

/**
 * AG-003. One practitioner at one site over a range of dates. No room and no
 * service type: availability is derived from that practitioner's schedule
 * rules minus what is already taken.
 */
export interface AvailabilityRequest {
  siteId: string;
  practitionerId: string;
  /** Inclusive Ecuadorian calendar dates, `YYYY-MM-DD`. */
  from: ClinicalDate;
  to: ClinicalDate;
}

/**
 * SP-028. What recepción has picked when it asks how long the appointment
 * would last.
 *
 * THE START TRAVELS, and it is not decoration: the third rung of SP-023 is the
 * schedule rule, and which rule governs depends on the day and the hour
 * (AG-010, AG-106). Asked without an instant, the answer would be «the minutes
 * of some rule», which is a different question from the one the screen asks.
 */
export interface DurationProposalRequest {
  siteId: string;
  practitionerId: string;
  startsAt: Date;
  /** Absent while recepción has not chosen a consultation: the third rung answers. */
  serviceId?: string;
}

/**
 * SP-023, SP-028: how long this appointment should last, and the grid it has
 * to fit into.
 *
 * IT USED TO CARRY THE GRID TOO, and D-021 removed it (14-08-2026). That field
 * existed so the screen could warn «no encaja en los turnos de N min» before
 * the click, because SP-021 admitted any multiple of 5 and nothing tied it to
 * the practitioner's grid. Every duration is now a multiple of the site's atom
 * by the time it can be saved, so the mismatch it warned about cannot exist —
 * and a warning that can never fire is a line of screen that teaches people to
 * ignore warnings.
 */
export interface DurationProposal {
  /** `null` when no rung knows a duration: no type, and no rule open then. */
  minutes: number | null;
}
