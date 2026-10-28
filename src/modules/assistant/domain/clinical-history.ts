import {
  addDays,
  addMonths,
  clinicalDateOf,
  type ClinicalDate,
} from '../../../shared/domain/clinic-time';

/**
 * AS-200 to AS-207. THE PATIENT'S HISTORY WITHOUT A MODEL (B1).
 *
 * Adapted from SigmAI `modules/history/timeline.ts` (E-066: P95 12 ms). Two
 * things it did are NOT here, on purpose:
 *
 *  - `reference-range.ts` read a range out of the laboratory's free text.
 *    Here every result keeps the range and the flag it was reported with,
 *    structured and frozen (ORD-037, ORD-122): they are shown as they are, and
 *    that is what makes the figures the same as the report's (SC-098).
 *  - its timeline stopped a drug when a later prescription left it out. Here a
 *    course ends by the days its prescription states (AS-204, D-256 §2): the
 *    prescription for a cold does not stop the enalapril.
 */

/** The flag the report stored (`abnormal_flag`); `null` is «no range», never normal. */
export type HistoryFlag =
  'NORMAL' | 'LOW' | 'HIGH' | 'CRITICAL_LOW' | 'CRITICAL_HIGH';

/** AS-201. One result of a current report, with what the report froze. */
export interface HistoryResult {
  /** `observation_result.id`, a bigint, as text. */
  id: string;
  orderId: string;
  encounterId: string;
  analyteConceptId: string | null;
  analyteDisplay: string;
  valueNumeric: number | null;
  valueText: string | null;
  valueCode: string | null;
  unit: string | null;
  referenceLow: number | null;
  referenceHigh: number | null;
  referenceText: string | null;
  criticalLow: number | null;
  criticalHigh: number | null;
  abnormalFlag: HistoryFlag | null;
  observedAt: Date;
  /**
   * AS-201. Its report is a CORRECTION of an earlier one: the value replaced
   * another the physician may have read (ORD-151), so the screen says so.
   */
  corrected: boolean;
  /** EN-275. Recorded on a chart this one absorbed. */
  fromMergedChart: boolean;
}

/** AS-203. One line of an issued prescription. */
export interface PrescribedLine {
  prescriptionId: string;
  encounterId: string;
  issuedAt: Date;
  conceptId: string | null;
  genericName: string;
  concentration: string | null;
  presentation: string | null;
  /** The form and route as coded (`prescription-vocabulary`), when coded. */
  dosageFormCode: string | null;
  routeCode: string | null;
  doseText: string;
  frequencyText: string;
  durationDays: number | null;
  /** AS-506, PR-123. «Uso continuo»: running, with no end. Absent is days. */
  continuousUse?: boolean;
  fromMergedChart: boolean;
}

/** AS-205. One attention, as the timeline writes it. */
export interface HistoryVisit {
  encounterId: string;
  startedAt: Date;
  /** EN-163, taken in preparation; `null` is written «Consulta». */
  presentingComplaint: string | null;
  siteName: string;
  /** Its current diagnoses, by rank. */
  diagnoses: readonly { code: string; display: string }[];
  fromMergedChart: boolean;
}

/**
 * AS-204. Active, ended, or impossible to tell; AS-508, of continuous use and
 * not renewed in `CONTINUOUS_USE_ACTIVE_MONTHS`.
 */
export type MedicationStatus =
  'ACTIVE' | 'NOT_RENEWED' | 'ENDED' | 'NO_DURATION';

/** AS-203. A medicine, once, however many times it was prescribed. */
export interface Medication {
  key: string;
  genericName: string;
  concentration: string | null;
  presentation: string | null;
  /**
   * Every line of the LAST prescription with this presentation, in its order:
   * a tapering written as two lines is two doses, never the last one alone.
   */
  lastDoses: { doseText: string; frequencyText: string }[];
  timesPrescribed: number;
  firstPrescribedOn: ClinicalDate;
  lastPrescribedOn: ClinicalDate;
  /** The last day any of its courses reaches; `null` with `NO_DURATION`. */
  endsOn: ClinicalDate | null;
  status: MedicationStatus;
  /**
   * AS-506. The last receta says «Uso continuo»: no end, `ACTIVE` or, past
   * `CONTINUOUS_USE_ACTIVE_MONTHS`, `NOT_RENEWED` (AS-508).
   */
  continuousUse: boolean;
  /**
   * AS-535 (D-297 §1). It would be `NOT_RENEWED`, but another presentation of
   * its principle is active with a receta written after its last one: it is
   * `ENDED`, replaced by that one (`key`) on the day of that receta (`on`).
   */
  supersededBy: { key: string; on: ClinicalDate } | null;
  lastPrescriptionId: string;
  fromMergedChart: boolean;
}

export type TimelineItem =
  | {
      kind: 'visit';
      encounterId: string;
      complaint: string | null;
      diagnoses: readonly { code: string; display: string }[];
      siteName: string;
      fromMergedChart: boolean;
    }
  | {
      kind: 'medication-started' | 'medication-ended';
      medicationKey: string;
      name: string;
      /** EN-275. The prescription that started or ended it is of an absorbed chart. */
      fromMergedChart: boolean;
    }
  | { kind: 'result'; resultId: string; orderId: string };

export interface TimelineDay {
  date: ClinicalDate;
  items: TimelineItem[];
}

/** AS-205. Within a day: the visit, then what began, what ended, what came back. */
const ITEM_ORDER: Record<TimelineItem['kind'], number> = {
  visit: 0,
  'medication-started': 1,
  'medication-ended': 2,
  result: 3,
};

const OUT_OF_RANGE: ReadonlySet<HistoryFlag> = new Set([
  'LOW',
  'HIGH',
  'CRITICAL_LOW',
  'CRITICAL_HIGH',
]);

/**
 * AS-205, D-256 §2. A prescription issued up to a week after the last day of
 * the previous one is a RENEWAL of the same treatment, not a stop and a new
 * start: the monthly enalapril picked up a day late would otherwise write
 * «Termina» and «Empieza» every month and bury what did change.
 */
export const RENEWAL_GRACE_DAYS = 7;

/**
 * AS-508, D-296 §4. A medicine of continuous use counts as active for these
 * calendar months after its last receta; from the same day of the month on,
 * it is «not renewed» — never ended: nothing says it was stopped.
 */
export const CONTINUOUS_USE_ACTIVE_MONTHS = 6;

const STATUS_ORDER: Record<MedicationStatus, number> = {
  ACTIVE: 0,
  NOT_RENEWED: 1,
  NO_DURATION: 2,
  ENDED: 3,
};

const normalised = (text: string | null): string =>
  (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * AS-203. ONE PRESENTATION: the CNMB concept (or, without one, the generic
 * name) WITH the concentration, the form and the route. The CNMB has one
 * concept per ATC code, not per presentation: by the concept alone,
 * prednisone 20 mg and 5 mg, or oral and intravenous enalapril, would be one
 * line showing whichever dose came last (clinical review, grave).
 */
export function medicationKeyOf(line: PrescribedLine): string {
  const drug = line.conceptId
    ? `concept:${line.conceptId}`
    : `name:${normalised(line.genericName)}`;
  return [
    drug,
    normalised(line.concentration),
    normalised(line.dosageFormCode),
    normalised(line.routeCode),
  ].join('|');
}

/**
 * AS-206. The series a numeric result belongs to: its catalogue
 * determination (or its name) WITH its unit — glucose in mg/dL and in mmol/L
 * are two curves, never one. A result that is not a number draws nothing.
 */
export function seriesKeyOf(result: HistoryResult): string | null {
  if (result.valueNumeric === null) return null;
  const analyte = result.analyteConceptId
    ? `concept:${result.analyteConceptId}`
    : `name:${normalised(result.analyteDisplay)}`;
  return `${analyte}|${normalised(result.unit)}`;
}

/** The first day after which the course is over: issue day + days − 1. */
const lastDayOf = (line: PrescribedLine): ClinicalDate | null =>
  line.durationDays === null || line.durationDays < 1
    ? null
    : addDays(clinicalDateOf(line.issuedAt), line.durationDays - 1);

const byIssue = (a: PrescribedLine, b: PrescribedLine): number =>
  a.issuedAt.getTime() - b.issuedAt.getTime();

function groupLines(
  lines: readonly PrescribedLine[],
): Map<string, PrescribedLine[]> {
  const groups = new Map<string, PrescribedLine[]>();
  for (const line of [...lines].sort(byIssue)) {
    const key = medicationKeyOf(line);
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }
  return groups;
}

/**
 * AS-203, AS-204. Each medicine once, with whether it is still being taken.
 *
 * `endsOn` is the furthest day any course reaches, so a five-day course
 * written while a thirty-day one runs does not end it early. With no days on
 * the LAST prescription nothing can be said: neither active nor ended.
 */
export function medicationsOf(
  lines: readonly PrescribedLine[],
  today: ClinicalDate,
): Medication[] {
  const medicines: Medication[] = [];
  const groups = groupLines(lines);
  for (const [key, group] of groups) {
    const first = group[0]!;
    const last = group[group.length - 1]!;
    const ends = group
      .map(lastDayOf)
      .filter((end): end is ClinicalDate => end !== null);
    // AS-506. Of continuous use it goes on, with no end to show: active
    // until AS-508's months pass without a new receta.
    const continuousUse = last.continuousUse === true;
    const lastPrescribedOn = clinicalDateOf(last.issuedAt);
    const endsOn =
      continuousUse || lastDayOf(last) === null
        ? null
        : ends.reduce((a, b) => (a > b ? a : b));
    const status: MedicationStatus = continuousUse
      ? today < addMonths(lastPrescribedOn, CONTINUOUS_USE_ACTIVE_MONTHS)
        ? 'ACTIVE'
        : 'NOT_RENEWED'
      : endsOn === null
        ? 'NO_DURATION'
        : today <= endsOn
          ? 'ACTIVE'
          : 'ENDED';

    medicines.push({
      key,
      genericName: last.genericName.trim(),
      concentration: last.concentration,
      presentation: last.presentation,
      lastDoses: group
        .filter((line) => line.prescriptionId === last.prescriptionId)
        .map((line) => ({
          doseText: line.doseText,
          frequencyText: line.frequencyText,
        })),
      timesPrescribed: new Set(group.map((line) => line.prescriptionId)).size,
      firstPrescribedOn: clinicalDateOf(first.issuedAt),
      lastPrescribedOn,
      endsOn,
      status,
      continuousUse,
      supersededBy: null,
      lastPrescriptionId: last.prescriptionId,
      fromMergedChart: group.some((line) => line.fromMergedChart),
    });
  }

  for (const medicine of medicines) {
    const supersededBy = replacementOf(medicine, medicines, groups);
    if (supersededBy)
      Object.assign(medicine, { status: 'ENDED', supersededBy });
  }

  return medicines.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      b.lastPrescribedOn.localeCompare(a.lastPrescribedOn) ||
      a.genericName.localeCompare(b.genericName),
  );
}

/**
 * AS-535, D-297 §1, D-309 §4 and §6. Only what would be «not renewed», and only
 * by an ACTIVE presentation OF CONTINUOUS USE of the same CNMB concept, FORM AND
 * ROUTE, with a receta issued after its last one: a five-day course of 20 mg
 * does not end a chronic 5 mg; a sublingual rescue is not replaced by a patch
 * of the same ATC code, nor oral by intravenous (the CNMB has one concept per
 * ATC code, AS-203); two active at once may be a tapering; a name typed by
 * hand does not say it is the same principle; and another principle
 * (enalapril → losartán) is not a dose change (D-297 §2). Of several, the
 * earliest.
 */
function replacementOf(
  medicine: Medication,
  medicines: readonly Medication[],
  groups: ReadonlyMap<string, readonly PrescribedLine[]>,
): Medication['supersededBy'] {
  if (medicine.status !== 'NOT_RENEWED') return null;
  const own = groups.get(medicine.key)!;
  const { conceptId } = own[0]!;
  if (conceptId === null) return null;
  const lastIssuedAt = own.at(-1)!.issuedAt.getTime();
  const sameDrugOf = (line: PrescribedLine): string =>
    [line.conceptId, line.dosageFormCode, line.routeCode]
      .map(normalised)
      .join('|');
  const sameDrug = sameDrugOf(own[0]!);

  let found: { key: string; issuedAt: Date } | null = null;
  for (const other of medicines) {
    if (other.key === medicine.key) continue;
    if (other.status !== 'ACTIVE' || !other.continuousUse) continue;
    const later = groups
      .get(other.key)!
      .find(
        (line) =>
          sameDrugOf(line) === sameDrug &&
          line.issuedAt.getTime() > lastIssuedAt,
      );
    if (later && (!found || later.issuedAt < found.issuedAt)) {
      found = { key: other.key, issuedAt: later.issuedAt };
    }
  }
  return found && { key: found.key, on: clinicalDateOf(found.issuedAt) };
}

const nameOf = (line: PrescribedLine): string =>
  line.concentration
    ? `${line.genericName.trim()} ${line.concentration.trim()}`
    : line.genericName.trim();

/**
 * AS-205. The history as dated lines, built from the record and nothing else.
 *
 * A medicine is written the day it starts and the day it ends; renewed before
 * its end, or within `RENEWAL_GRACE_DAYS` of it, it simply goes on. A course with no days goes on until a later one
 * says otherwise — and writes no end. Only results out of range: the rest are
 * in «Laboratorio», and a timeline of normal glucoses hides the high one.
 */
export function timelineOf(input: {
  visits: readonly HistoryVisit[];
  lines: readonly PrescribedLine[];
  results: readonly HistoryResult[];
  today: ClinicalDate;
  /**
   * AS-207. The prescriptions read are the most recent ones, not all: the
   * oldest course read may have started before it, so it writes no «Empieza».
   */
  linesCut?: boolean;
}): TimelineDay[] {
  const days = new Map<ClinicalDate, TimelineItem[]>();
  const add = (date: ClinicalDate, item: TimelineItem): void => {
    const items = days.get(date) ?? [];
    items.push(item);
    days.set(date, items);
  };

  for (const visit of input.visits) {
    add(clinicalDateOf(visit.startedAt), {
      kind: 'visit',
      encounterId: visit.encounterId,
      complaint: visit.presentingComplaint?.trim() || null,
      diagnoses: visit.diagnoses,
      siteName: visit.siteName,
      fromMergedChart: visit.fromMergedChart,
    });
  }

  const medication = (
    kind: 'medication-started' | 'medication-ended',
    key: string,
    line: PrescribedLine,
  ): TimelineItem => ({
    kind,
    medicationKey: key,
    name: nameOf(line),
    fromMergedChart: line.fromMergedChart,
  });

  for (const [key, group] of groupLines(input.lines)) {
    // `undefined`: not started yet; `null`: running with no known end.
    let runningEnd: ClinicalDate | null | undefined;
    // The line whose course is running: what «Termina» names.
    let runningLine: PrescribedLine | undefined;
    for (const [index, line] of group.entries()) {
      const issued = clinicalDateOf(line.issuedAt);
      if (
        runningEnd !== undefined &&
        runningEnd !== null &&
        addDays(runningEnd, RENEWAL_GRACE_DAYS) < issued
      ) {
        add(runningEnd, medication('medication-ended', key, runningLine!));
        runningEnd = undefined;
      }
      if (runningEnd === undefined && !(input.linesCut && index === 0)) {
        add(issued, medication('medication-started', key, line));
      }
      const end = lastDayOf(line);
      runningEnd =
        end === null
          ? null
          : runningEnd === undefined || runningEnd === null || end > runningEnd
            ? end
            : runningEnd;
      runningLine = line;
    }
    if (
      runningEnd !== undefined &&
      runningEnd !== null &&
      runningEnd < input.today
    ) {
      add(runningEnd, medication('medication-ended', key, runningLine!));
    }
  }

  for (const result of input.results) {
    if (result.abnormalFlag !== null && OUT_OF_RANGE.has(result.abnormalFlag)) {
      add(clinicalDateOf(result.observedAt), {
        kind: 'result',
        resultId: result.id,
        orderId: result.orderId,
      });
    }
  }

  return [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, items]) => ({
      date,
      // Stable: within one kind, the order they were added in.
      items: items
        .map((item, index) => ({ item, index }))
        .sort(
          (a, b) =>
            ITEM_ORDER[a.item.kind] - ITEM_ORDER[b.item.kind] ||
            a.index - b.index,
        )
        .map(({ item }) => item),
    }));
}
