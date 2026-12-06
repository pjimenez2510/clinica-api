import type { HistoryView } from '../../contracts/patient-background.port';

import type { HistoryResponse } from './background.schemas';

/** Shared with the chart summary, so the two reads cannot disagree. */
export function toHistoryResponse(entry: HistoryView): HistoryResponse {
  return {
    id: entry.id,
    patientId: entry.patientId,
    kind: entry.kind,
    description: entry.description,
    relative: entry.relative,
    recordedAt: entry.recordedAt.toISOString(),
    recordedBy: entry.recordedBy,
    refutedAt: entry.refutedAt?.toISOString() ?? null,
    refutedNotes: entry.refutedNotes,
    refutedBy: entry.refutedBy,
    changedAt: entry.changedAt?.toISOString() ?? null,
  };
}
