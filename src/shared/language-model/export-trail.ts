import type {
  AccessAuditEntry,
  AccessAuditStrictRecorder,
} from '../audit/access-audit.port';
import { AssistantExportNotRecordedError } from '../domain/errors/assistant-export.errors';

/**
 * AS-621 (D-369 §4, EN-122). The `EXPORT` row that precedes sending the
 * attention's text to a provider, FAIL CLOSED: if the trail refuses it, the
 * caller gets `AssistantExportNotRecordedError` and does not send — a
 * transfer to a processor nobody can account for is exactly what the LOPDP
 * asks us to prevent. The refusal itself is logged by the recorder.
 */
export async function recordExport(
  trail: AccessAuditStrictRecorder,
  entry: Omit<AccessAuditEntry, 'action'>,
): Promise<void> {
  try {
    await trail.recordOrRefuse({ ...entry, action: 'EXPORT' });
  } catch {
    throw new AssistantExportNotRecordedError();
  }
}
