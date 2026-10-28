/**
 * The bell's notices (REQ-195, D-311), in business terms.
 *
 * A notice is NOT stored: it is computed from the state each time, and goes
 * away when its cause is resolved (D-311 §1). Only «this person read it» is
 * kept, under the notice's KEY, so the key has to name the fact exactly: the
 * same fact keeps its key across readings, and a fact that happens again —
 * the patient ready a second time, raised to red a second time — gets a new
 * one, so it counts again (AV-003, AV-016).
 */

/** AV-001, AV-004. Every class of notice the bell knows. */
export const NOTICE_CLASSES = [
  'priority',
  'ready',
  'note',
  'prescription',
  'critical',
  'order',
] as const;
export type NoticeClass = (typeof NOTICE_CLASSES)[number];

/**
 * AV-004. The classes the bell takes, in the interface, from the queues of
 * `orders` (ORD-167, ORD-115): their deadlines and escalation live there, so
 * this module only remembers which of them a person read.
 */
export const QUEUE_CLASSES = ['critical', 'order'] as const satisfies readonly NoticeClass[]; // prettier-ignore
export type QueueClass = (typeof QUEUE_CLASSES)[number];

/**
 * AV-003. The shape of a key: `<class>:<uuid>` or `<class>:<uuid>:<number>`.
 * The number is the instant of the fact in milliseconds, except in
 * `critical:<report>:<result>`, where it is the result's id (AV-004). The
 * same pattern is the database's `notice_read_key_shape`, so nothing but the
 * vocabulary can be stored, whoever writes.
 */
export const NOTICE_KEY_PATTERN =
  /^(priority|ready|note|prescription|critical|order):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:[0-9]{1,15})?$/;

/** AV-003. At most this many keys in one «read». */
export const MAX_READ_KEYS = 100;

/**
 * AV-003, AV-006, AV-014. The key of a notice. `since` is the instant the
 * fact began when the fact can happen again; without it the key is the
 * subject's alone (a draft is one fact for as long as it lives).
 */
export function noticeKey(
  noticeClass: NoticeClass,
  subjectId: string,
  since?: Date,
): string {
  const base = `${noticeClass}:${subjectId.toLowerCase()}`;
  return since ? `${base}:${since.getTime()}` : base;
}

export function isQueueKey(key: string): boolean {
  return QUEUE_CLASSES.some((queueClass) => key.startsWith(`${queueClass}:`));
}

/** AG-193. The Manchester colours, most urgent first (the database's enum). */
export type TriageColour = 'RED' | 'ORANGE' | 'YELLOW' | 'GREEN' | 'BLUE';

/** AV-014. The colours the bell tells about. */
export const PRIORITY_COLOURS = ['RED', 'ORANGE'] as const satisfies readonly TriageColour[]; // prettier-ignore
export type PriorityColour = (typeof PRIORITY_COLOURS)[number];

export const isPriority = (
  level: TriageColour | null,
): level is PriorityColour =>
  level !== null && (PRIORITY_COLOURS as readonly string[]).includes(level);

/** One colour given, as `agenda_triage_assignment` keeps it. */
export interface TriageStep {
  level: TriageColour;
  /** Set by the database from the entry, locked: the colour it replaced. */
  previousLevel: TriageColour | null;
  assignedAt: Date;
}

/**
 * AV-014 to AV-016. The instant the patient entered red or orange from
 * another colour or from none, or `null` when the current colour is neither.
 *
 * Red ↔ orange is the same fact and keeps its instant (AV-015, like AG-199:
 * it does not warn again); lowered and raised again is a new fact with a new
 * instant, so its key is new and unread (AV-016).
 */
export function priorityRaisedAt(trail: readonly TriageStep[]): Date | null {
  let raisedAt: Date | null = null;
  const inOrder = [...trail].sort(
    (a, b) => a.assignedAt.getTime() - b.assignedAt.getTime(),
  );
  for (const step of inOrder) {
    if (!isPriority(step.level)) raisedAt = null;
    else if (!isPriority(step.previousLevel) || raisedAt === null)
      raisedAt = step.assignedAt;
  }
  return raisedAt;
}
