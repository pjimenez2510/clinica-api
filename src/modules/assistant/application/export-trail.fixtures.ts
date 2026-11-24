import type {
  AccessAuditRecorder,
  AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';

/**
 * AS-621. A test recorder that also answers `recordOrRefuse`, by the SAME
 * function as `record`: the doubles that collect entries see the EXPORT rows
 * where they always did, now that the EXPORT fails closed. The object is
 * extended in place, so a `vi.fn` kept by a test is still the one called.
 */
export function withStrictTrail<T extends AccessAuditRecorder>(
  recorder: T,
): T & AccessAuditStrictRecorder {
  return Object.assign(recorder, {
    recordOrRefuse: (entry: Parameters<AccessAuditRecorder['record']>[0]) =>
      recorder.record(entry),
  });
}
