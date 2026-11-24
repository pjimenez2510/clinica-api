import type { TransactionScope } from './transaction-scope';

/**
 * AG-215 (D-361 §1, audit A1/BA-1). How `encounter` tells the appointment
 * what happened to its attention, without writing `agenda_entry`.
 *
 * `agenda` owns the appointment (ADR-011) and its status machine. Before this
 * port `encounter` wrote the row and its history with statements copied from
 * agenda's adapter, so a change of the table on one side left the other
 * writing the old one — and the history showed `IN_PROGRESS → CHECKED_IN`, a
 * step the agenda declared impossible (AG-004). Now `encounter` names the
 * FACT and `agenda` decides the steps, applies its table, stamps the patient
 * axis and writes one history row per step.
 *
 * `record` RUNS INSIDE THE CALLER'S TRANSACTION (`scope`): an attention
 * closed with its appointment still open must not exist, so whatever it
 * throws undoes the attention's write too. `announce` runs AFTER the commit,
 * like every live event (AU-058), and never throws.
 */
export type AttentionFact =
  /** AG-146. The note was opened: the appointment goes into attendance. */
  | 'STARTED'
  /** AG-149. Interrupted with a clinical act: attended, the patient left. */
  | 'ENDED_ATTENDED'
  /** AG-149, D-099 §2. Interrupted with none: nobody attended them. */
  | 'ENDED_UNATTENDED'
  /** AG-147. The attention never should have existed: back to the room. */
  | 'ANNULLED'
  /** AG-124, EN-128. Suspended: the patient is out of the building. */
  | 'HELD'
  /** AG-124, EN-128. Resumed: back in the attention they left. */
  | 'RESUMED';

export interface AttentionFactRecord {
  agendaEntryId: string;
  fact: AttentionFact;
  /** The application's clock, the same instant the attention stamped. */
  at: Date;
  /** The user whose act it was; the history row names them (AG-004). */
  changedById: string;
}

export interface AppointmentFlow {
  /** Applies the fact to the appointment inside the caller's transaction. */
  record(scope: TransactionScope, record: AttentionFactRecord): Promise<void>;
  /**
   * After the commit of an attention that ENDED (`ENDED_ATTENDED`,
   * `ENDED_UNATTENDED`): the appointment left the building, and its emergency
   * notices leave every banner (AG-175 enmendado, AG-182), as
   * `transitionTouchesNotices` says for the status route. Never throws.
   */
  announceDeparture(agendaEntryId: string): Promise<void>;
}

export const APPOINTMENT_FLOW = Symbol('AppointmentFlow');
