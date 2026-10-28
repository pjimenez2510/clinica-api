/**
 * The port through which the bell reads the state and keeps what each person
 * read. The service never sees Prisma (ADR-008).
 */

export const NOTICES_STORE = Symbol('NOTICES_STORE');
export const NOTICES_CLOCK = Symbol('NOTICES_CLOCK');
export type NoticesClock = () => Date;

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

export interface NoticesStore {
  /** AV-006. Ready patients of the attentions of this user's practitioner. */
  readyFor(userId: string, siteId: string): Promise<ReadyRow[]>;
  /**
   * AV-008, AV-009. This user's drafts, at the sites given (`'all'` when the
   * permission holds everywhere).
   */
  draftsFor(userId: string, siteIds: string[] | 'all'): Promise<DraftRow[]>;
  /** AV-001. Which of these keys this user has read. */
  readAmong(userId: string, keys: string[]): Promise<Set<string>>;
  /** AV-004. The keys of the orders queues this user has read. */
  queueKeysReadBy(userId: string): Promise<string[]>;
  /** AV-002. Idempotent: a key already read keeps its first instant. */
  markRead(userId: string, keys: string[], at: Date): Promise<void>;
}
