/**
 * AG-193 to AG-196 (D-306 §1, D-307). The Manchester triage of the waiting
 * room, PURE: the instant of "now" enters as a parameter.
 *
 * Five colours, most urgent first. The order of this list IS the priority,
 * and it is the order of the `triage_level` enum in the database too, which
 * is what lets the base compare two levels with `>` (AG-194's `CHECK`).
 */
export const TRIAGE_LEVELS = [
  'RED',
  'ORANGE',
  'YELLOW',
  'GREEN',
  'BLUE',
] as const;

export type TriageLevel = (typeof TRIAGE_LEVELS)[number];

export function isTriageLevel(value: unknown): value is TriageLevel {
  return (TRIAGE_LEVELS as readonly unknown[]).includes(value);
}

/** Lower is more urgent. */
const rankOf = (level: TriageLevel): number => TRIAGE_LEVELS.indexOf(level);

/**
 * AG-194. Whether going from `current` to `next` LOWERS the priority — the
 * one move that has to say why. The first assignment lowers nothing: there
 * was no call to contradict.
 */
export function isLowering(
  current: TriageLevel | null,
  next: TriageLevel,
): boolean {
  return current !== null && rankOf(next) > rankOf(current);
}

/**
 * AG-196. Minutes within which a patient of each colour should be seen.
 *
 * IESS (06-05-2025): red 0, orange 10–15, yellow 60, green 120, blue 240. The
 * orange takes the stricter 10 of the original Manchester and of the ISSFA
 * list (D-307 §5). Fixed, not a site parameter: nobody has asked for one.
 */
const TARGET_MINUTES: Record<TriageLevel, number> = {
  RED: 0,
  ORANGE: 10,
  YELLOW: 60,
  GREEN: 120,
  BLUE: 240,
};

/**
 * AG-205 (D-312 §4). Who waits without a colour has 5 minutes to be
 * classified: assigning the priority «no debe llevar más de 5 minutos»
 * (Chone's manual, on A.M. 5169) — but only who came without an appointment
 * or as an emergency (D-314 §2): a booked patient who arrives on time and is
 * not classified has no target, or the whole room turns amber at minute 5
 * and an overdue orange stops standing out.
 */
export const UNCLASSIFIED_TARGET_MINUTES = 5;

/** AG-205. A walk-in (`walkInAt`) or a flagged emergency (art. 10). */
export function urgentArrival(entry: {
  walkInAt: Date | null;
  emergencyFlaggedAt: Date | null;
}): boolean {
  return entry.walkInAt !== null || entry.emergencyFlaggedAt !== null;
}

/**
 * AG-196, AG-205. The target of a colour, or of waiting to be given one;
 * `null` for the booked patient without a colour (D-314 §2).
 */
export function triageTargetMinutes(
  level: TriageLevel | null,
  urgent: boolean,
): number | null {
  if (level !== null) return TARGET_MINUTES[level];
  return urgent ? UNCLASSIFIED_TARGET_MINUTES : null;
}

const MINUTE = 60_000;

/**
 * AG-196. Whether the wait already passed the colour's target. Counted from
 * the arrival, which is when the clock of a triage starts. A red is overdue
 * from its first minute: its target is «now», and the board should say so.
 */
export function triageOverdue(
  level: TriageLevel | null,
  checkedInAt: Date | null,
  now: Date,
  urgent: boolean,
): boolean {
  const target = triageTargetMinutes(level, urgent);
  if (checkedInAt === null || target === null) return false;
  const waited = (now.getTime() - checkedInAt.getTime()) / MINUTE;
  return level === 'RED' ? waited >= 0 : waited > target;
}

/** What the waiting room's order reads of a row. */
export interface WaitingSubject {
  id: string;
  /** Arrived, in preparation or ready: still waiting for the doctor. */
  waiting: boolean;
  triageLevel: TriageLevel | null;
  checkedInAt: Date | null;
  startsAt: Date;
}

/**
 * AG-195. Where a row without a colour sits: between orange and yellow, below
 * what is known to be serious and above what is known to be able to wait, so
 * that the room pushes somebody to classify it (D-307 §2).
 */
const UNCLASSIFIED_RANK = rankOf('ORANGE') + 0.5;

const waitingRank = (row: WaitingSubject): number =>
  row.triageLevel === null ? UNCLASSIFIED_RANK : rankOf(row.triageLevel);

/**
 * AG-195. The order of the day board: who waits first, by colour and then by
 * arrival, with and without appointment alike (D-306 §1); everybody else as
 * AG-133 always had it, by the hour of the appointment. The id last, so two
 * reads of the same board never swap two rows.
 */
export function compareWaiting(a: WaitingSubject, b: WaitingSubject): number {
  if (a.waiting !== b.waiting) return a.waiting ? -1 : 1;
  if (a.waiting) {
    const byColour = waitingRank(a) - waitingRank(b);
    if (byColour !== 0) return byColour;
    const byArrival =
      (a.checkedInAt?.getTime() ?? Number.POSITIVE_INFINITY) -
      (b.checkedInAt?.getTime() ?? Number.POSITIVE_INFINITY);
    if (byArrival !== 0 && !Number.isNaN(byArrival)) return byArrival;
  } else {
    const byHour = a.startsAt.getTime() - b.startsAt.getTime();
    if (byHour !== 0) return byHour;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * AG-195. Who still waits for the doctor: arrived and not yet in care — in
 * the room or being prepared (and ready, which is still a wait). The
 * appointment's axis says the arrival; the patient's says the rest.
 */
export function isWaitingForDoctor(row: {
  status: string;
  subjectStatus: string | null;
}): boolean {
  return (
    row.status === 'CHECKED_IN' &&
    (row.subjectStatus === 'ARRIVED' ||
      row.subjectStatus === 'IN_PREPARATION' ||
      row.subjectStatus === 'READY')
  );
}
