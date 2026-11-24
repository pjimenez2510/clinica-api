/**
 * The port through which the bell reads the state and keeps what each person
 * read. The service never sees Prisma (ADR-008).
 */

export const NOTICES_STORE = Symbol('NOTICES_STORE');
export const NOTICES_CLOCK = Symbol('NOTICES_CLOCK');
export type NoticesClock = () => Date;

import type { SiteScopeFilter } from '../../../shared/kernel/requester';
import type { TriageColour, TriageStep } from '../domain/notice';

/** The site of a notice, by name: the bell says where when it is not here. */
interface Placed {
  siteId: string;
  siteName: string;
  patientName: string;
  encounterId: string;
}

/** EN-300 to EN-312. The taking the screen classifies (AV-007). */
export interface ReadyVitals {
  systolicBp: number | null;
  diastolicBp: number | null;
  heartRate: number | null;
  respiratoryRate: number | null;
  temperatureC: number | null;
  oxygenSaturation: number | null;
  bmi: number | null;
}

/** AV-006, AV-007. An open attention whose patient is ready. */
export interface ReadyRow extends Placed {
  readyAt: Date;
  ageYears: number | null;
  siteAltitudeMeters: number | null;
  careSetting: 'INTRAMURAL' | 'EXTRAMURAL';
  vitals: ReadyVitals | null;
}

/** AV-008. A note or a prescription still in draft. */
export interface DraftRow extends Placed {
  draftClass: 'note' | 'prescription';
  id: string;
  createdAt: Date;
}

/** AV-014. A waiting patient whose current colour is red or orange. */
export interface PriorityRow {
  agendaEntryId: string;
  siteId: string;
  siteName: string;
  patientName: string;
  level: TriageColour;
  /** The colours given to this entry, as the database keeps them. */
  trail: TriageStep[];
  /**
   * AV-019. The last time the patient went back to waiting after being taken
   * in — the attention annulled (EN-166, AG-147) —, or `null`.
   */
  waitingAgainAt: Date | null;
}

export interface NoticesStore {
  /**
   * AV-014, AV-015. Patients of the site still waiting for the doctor (in
   * the room, in preparation or ready, appointment not released) whose
   * current colour is red or orange.
   */
  priorityAt(siteId: string): Promise<PriorityRow[]>;
  /** AV-006. Ready patients of the attentions of this user's practitioner. */
  readyFor(userId: string, siteId: string): Promise<ReadyRow[]>;
  /**
   * AV-008, AV-009. This user's drafts, at the sites given (`'all'` when the
   * permission holds everywhere).
   */
  draftsFor(userId: string, siteIds: SiteScopeFilter): Promise<DraftRow[]>;
  /** AV-001. Which of these keys this user has read. */
  readAmong(userId: string, keys: string[]): Promise<Set<string>>;
  /** AV-004. The keys of the orders queues this user has read. */
  queueKeysReadBy(userId: string): Promise<string[]>;
  /** AV-002. Idempotent: a key already read keeps its first instant. */
  markRead(userId: string, keys: string[], at: Date): Promise<void>;
}
