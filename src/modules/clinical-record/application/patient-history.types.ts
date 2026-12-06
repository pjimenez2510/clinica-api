import type {
  HistoryChanges,
  PatientHistoryKind,
} from '../domain/patient-history.repository';

export interface RecordHistoryRequest {
  patientId: string;
  kind: PatientHistoryKind;
  description: string;
  relative?: string;
}

export interface RefuteHistoryRequest {
  patientId: string;
  historyId: string;
  /** EN-224. Optional, from the screen's list. */
  notes?: string;
}

/** EN-225. Editing one entry in its row. */
export interface EditHistoryRequest {
  patientId: string;
  historyId: string;
  changes: HistoryChanges;
}
