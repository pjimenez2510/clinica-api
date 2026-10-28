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
 * AV-003. The shape of a key, per class. The classes whose fact can happen
 * again carry a number, always: `priority:<entry>:<ms>` and
 * `ready:<attention>:<ms>` the instant of the fact, `critical:<report>:<result>`
 * the result's id (AV-004). The others are one fact for as long as their
 * subject lives, and carry none: `note:<note>`, `prescription:<receta>`,
 * `order:<order>`. The same pattern is the database's `notice_read_key_shape`,
 * so nothing but the vocabulary can be stored, whoever writes.
 */
export const NOTICE_KEY_PATTERN =
  /^(?:(?:priority|ready|critical):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,15}|(?:note|prescription|order):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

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
  /** The account that gave it. */
  assignedById: string;
}

/**
 * AV-014, AV-018, AV-019. The instant the priority notice is dated from, and
 * who is spared for having caused it: the raiser of a raise, nobody for a
 * return to the room (`null`).
 */
export interface PriorityRaise {
  at: Date;
  byId: string | null;
}

/**
 * AV-014. The trail in the order it was written.
 *
 * By instant first. Two colours CAN share an instant — the trigger refuses
 * only an earlier one —, and then the instant says nothing about which came
 * first; what does is the link the database wrote under the entry's lock:
 * each step's `previousLevel` is the colour in force when it was inserted.
 * So the steps of a tie are chained from the colour in force before them,
 * and only a tie the links cannot resolve keeps the order it arrived in.
 */
export function inWrittenOrder(trail: readonly TriageStep[]): TriageStep[] {
  const byInstant = new Map<number, TriageStep[]>();
  for (const step of trail) {
    const instant = step.assignedAt.getTime();
    byInstant.set(instant, [...(byInstant.get(instant) ?? []), step]);
  }
  const ordered: TriageStep[] = [];
  let inForce: TriageColour | null = null;
  for (const instant of [...byInstant.keys()].sort((a, b) => a - b)) {
    const pending = [...(byInstant.get(instant) ?? [])];
    while (pending.length > 0) {
      const linked = pending.findIndex(
        (step) => step.previousLevel === inForce,
      );
      const [next] = pending.splice(linked === -1 ? 0 : linked, 1);
      if (!next) break;
      ordered.push(next);
      inForce = next.level;
    }
  }
  return ordered;
}

/**
 * AV-014 to AV-016, AV-018. The raise into red or orange — from another
 * colour or from none — that the current priority comes from, with whoever
 * made it; `null` when the current colour is neither.
 *
 * Red ↔ orange is the same fact and keeps its raise (AV-015, like AG-199: it
 * does not warn again), and with it the raiser: who moved it between the two
 * did not raise it (AV-018, D-315 §3). Lowered and raised again is a new fact
 * with a new instant and raiser, so its key is new and unread (AV-016).
 */
export function priorityRaise(
  trail: readonly TriageStep[],
): PriorityRaise | null {
  let raise: PriorityRaise | null = null;
  for (const step of inWrittenOrder(trail)) {
    if (!isPriority(step.level)) raise = null;
    else if (!isPriority(step.previousLevel) || raise === null)
      raise = { at: step.assignedAt, byId: step.assignedById };
  }
  return raise;
}

/**
 * AV-019, D-315 §2. The instant the priority notice is dated from: the raise,
 * or — when the patient went back to waiting after it, as when their
 * attention is annulled (EN-166, AG-147) — that new waiting, which is a new
 * fact with a new key. Nobody made that fact by giving a colour, so nobody is
 * spared: whoever raised it is told too.
 */
export function prioritySince(
  raise: PriorityRaise | null,
  waitingAgainAt: Date | null,
): PriorityRaise | null {
  if (!raise) return null;
  if (!waitingAgainAt || waitingAgainAt <= raise.at) return raise;
  return { at: waitingAgainAt, byId: null };
}

/** The states of an attention, as the database's `encounter_status`. */
export const ENCOUNTER_STATUSES = [
  'OPEN',
  'ON_HOLD',
  'DISCONTINUED',
  'DISCHARGED',
  'COMPLETED',
  'ENTERED_IN_ERROR',
] as const;
export type EncounterStatus = (typeof ENCOUNTER_STATUSES)[number];

/**
 * AV-008. The attentions in which a draft can still be acted on, which is
 * the only time its notice asks something of anybody.
 *
 * A NOTE is signed only while the attention takes new clinical content, open
 * or on hold (EN-130, `acceptsNewClinicalContent` in `encounter`); after the
 * discharge, the interruption or the close it can be neither signed nor
 * rewritten (EN-169, `trg_clinical_note_frozen_in_terminal_encounter`), and
 * a notice about it would never go out.
 *
 * A PRESCRIPTION draft can be discarded in any state (PR-011 asks nothing of
 * the attention), so it is told until it is, except in an annulled attention,
 * where it never happened (EN-166).
 */
export const DRAFT_ACTIONABLE_IN = {
  note: ['OPEN', 'ON_HOLD'],
  prescription: ENCOUNTER_STATUSES.filter(
    (status) => status !== 'ENTERED_IN_ERROR',
  ),
} as const satisfies Record<
  'note' | 'prescription',
  readonly EncounterStatus[]
>;
