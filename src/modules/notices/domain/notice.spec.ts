import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DRAFT_ACTIONABLE_IN,
  ENCOUNTER_STATUSES,
  NOTICE_CLASSES,
  NOTICE_KEY_PATTERN,
  inWrittenOrder,
  isQueueKey,
  noticeKey,
  priorityRaise,
  prioritySince,
  type TriageColour,
  type TriageStep,
} from './notice';

describe('notice keys', () => {
  const id = randomUUID();

  it('AV-003 every key the module builds has the shape the database admits', () => {
    const at = new Date();
    expect(noticeKey('priority', id, at)).toMatch(NOTICE_KEY_PATTERN);
    expect(noticeKey('ready', id, at)).toMatch(NOTICE_KEY_PATTERN);
    expect(noticeKey('note', id)).toMatch(NOTICE_KEY_PATTERN);
    expect(noticeKey('prescription', id)).toMatch(NOTICE_KEY_PATTERN);
    // AV-004. The two the interface builds.
    expect(`critical:${id}:42`).toMatch(NOTICE_KEY_PATTERN);
    expect(`order:${id}`).toMatch(NOTICE_KEY_PATTERN);
    expect(NOTICE_CLASSES).toHaveLength(6);
  });

  it('AV-003 the pattern is the very one of the CHECK notice_read_key_shape', () => {
    // From the project root, as `spec-traceability.spec.ts` does.
    const sql = readFileSync(
      join(process.cwd(), 'prisma/migrations/20261028150114_notice_read/migration.sql'), // prettier-ignore
      'utf8',
    );
    const check = /"notice_key" ~ '([^']+)'/.exec(sql)?.[1];
    expect(check).toBe(NOTICE_KEY_PATTERN.source);
  });

  it('AV-003 the classes whose fact recurs carry their number always, and the others never', () => {
    for (const recurring of ['priority', 'ready', 'critical']) {
      expect(`${recurring}:${id}:1`).toMatch(NOTICE_KEY_PATTERN);
      expect(`${recurring}:${id}`).not.toMatch(NOTICE_KEY_PATTERN);
    }
    for (const lasting of ['note', 'prescription', 'order']) {
      expect(`${lasting}:${id}`).toMatch(NOTICE_KEY_PATTERN);
      expect(`${lasting}:${id}:1`).not.toMatch(NOTICE_KEY_PATTERN);
    }
  });

  it('AV-003 refuses what is not the vocabulary: another class, free text, a second suffix', () => {
    expect(`alert:${id}`).not.toMatch(NOTICE_KEY_PATTERN);
    expect(`note:${id} Juan Pérez`).not.toMatch(NOTICE_KEY_PATTERN);
    expect(`ready:${id}:1:2`).not.toMatch(NOTICE_KEY_PATTERN);
    expect('note:not-a-uuid').not.toMatch(NOTICE_KEY_PATTERN);
  });

  it('AV-006 the same fact keeps its key; the fact happening again gets a new one', () => {
    const readyAt = new Date();
    const again = new Date(readyAt.getTime() + 60_000);
    expect(noticeKey('ready', id, readyAt)).toBe(
      noticeKey('ready', id, new Date(readyAt)),
    );
    expect(noticeKey('ready', id, again)).not.toBe(
      noticeKey('ready', id, readyAt),
    );
  });

  it('AV-003 an upper-case identifier yields the same key as its lower-case form', () => {
    expect(noticeKey('note', id.toUpperCase())).toBe(noticeKey('note', id));
  });

  it('AV-004 tells the classes of the orders queues from the module’s own', () => {
    expect(isQueueKey(`${noticeKey('critical', id)}:42`)).toBe(true);
    expect(isQueueKey(noticeKey('order', id))).toBe(true);
    expect(isQueueKey(noticeKey('note', id))).toBe(false);
    expect(isQueueKey(noticeKey('ready', id, new Date()))).toBe(false);
  });
});

describe('priority raised at', () => {
  const start = Date.now();
  const at = (minutes: number): Date => new Date(start + minutes * 60_000);
  const step = (
    level: TriageColour,
    previousLevel: TriageColour | null,
    minutes: number,
    assignedById = 'nurse',
  ): TriageStep => ({
    level,
    previousLevel,
    assignedAt: at(minutes),
    assignedById,
  });
  const priorityRaisedAt = (trail: TriageStep[]): Date | null =>
    priorityRaise(trail)?.at ?? null;

  it('AV-014 dates the notice from the raise into red or orange from no colour', () => {
    expect(priorityRaisedAt([step('ORANGE', null, 0)])).toEqual(at(0));
  });

  it('AV-014 dates it from the raise out of a lower colour', () => {
    const trail = [step('YELLOW', null, 0), step('RED', 'YELLOW', 5)];
    expect(priorityRaisedAt(trail)).toEqual(at(5));
  });

  it('AV-015 red to orange and back keeps the instant of the first raise', () => {
    const trail = [
      step('ORANGE', null, 0),
      step('RED', 'ORANGE', 3),
      step('ORANGE', 'RED', 8),
    ];
    expect(priorityRaisedAt(trail)).toEqual(at(0));
  });

  it('AV-015 lowered to yellow or below there is no notice', () => {
    expect(
      priorityRaisedAt([step('RED', null, 0), step('YELLOW', 'RED', 4)]),
    ).toBeNull();
    expect(priorityRaisedAt([step('GREEN', null, 0)])).toBeNull();
    expect(priorityRaisedAt([])).toBeNull();
  });

  it('AV-016 raised again after lowering, it takes the new instant', () => {
    const trail = [
      step('RED', null, 0),
      step('YELLOW', 'RED', 4),
      step('ORANGE', 'YELLOW', 9),
    ];
    expect(priorityRaisedAt(trail)).toEqual(at(9));
  });

  it('AV-015 reads the trail in order, whatever order it arrives in', () => {
    const trail = [step('RED', 'ORANGE', 3), step('ORANGE', null, 0)];
    expect(priorityRaisedAt(trail)).toEqual(at(0));
  });

  it('AV-014 two colours at the same instant are read in the order the database chained them, whichever order they arrive in', () => {
    // Red, lowered to yellow and raised to orange, the last two at one
    // instant: orange is in force, raised at that instant.
    const red = step('RED', null, 0);
    const yellow = step('YELLOW', 'RED', 5);
    const orange = step('ORANGE', 'YELLOW', 5);
    expect(priorityRaisedAt([red, yellow, orange])).toEqual(at(5));
    expect(priorityRaisedAt([red, orange, yellow])).toEqual(at(5));
    expect(priorityRaisedAt([orange, yellow, red])).toEqual(at(5));
  });

  it('AV-015 lowered at the same instant it was raised, there is no notice, whichever order the two arrive in', () => {
    const orange = step('ORANGE', null, 0);
    const yellow = step('YELLOW', 'ORANGE', 0);
    expect(priorityRaisedAt([orange, yellow])).toBeNull();
    expect(priorityRaisedAt([yellow, orange])).toBeNull();
  });

  it('AV-015 orange then red at one instant keeps the instant of the raise, in either order', () => {
    const yellow = step('YELLOW', null, 0);
    const orange = step('ORANGE', 'YELLOW', 3);
    const red = step('RED', 'ORANGE', 3);
    expect(priorityRaisedAt([yellow, orange, red])).toEqual(at(3));
    expect(priorityRaisedAt([red, orange, yellow])).toEqual(at(3));
  });

  it('AV-014 inWrittenOrder chains a tie by its links', () => {
    const orange = step('ORANGE', null, 0);
    const red = step('RED', 'ORANGE', 0);
    expect(inWrittenOrder([red, orange])).toEqual([orange, red]);
    expect(inWrittenOrder([orange, red])).toEqual([orange, red]);
  });
});

describe('drafts still asking for something', () => {
  it('AV-008 a draft note is told only while its attention can still sign it: open or on hold', () => {
    expect([...DRAFT_ACTIONABLE_IN.note].sort()).toEqual(['ON_HOLD', 'OPEN']);
    for (const over of [
      'DISCHARGED',
      'DISCONTINUED',
      'COMPLETED',
      'ENTERED_IN_ERROR',
    ] as const) {
      // prettier-ignore
      expect(DRAFT_ACTIONABLE_IN.note).not.toContain(over);
    }
  });

  it('AV-008 a draft prescription is told in every attention but an annulled one, since it can always be discarded', () => {
    expect([...DRAFT_ACTIONABLE_IN.prescription].sort()).toEqual(
      ENCOUNTER_STATUSES.filter(
        (status) => status !== 'ENTERED_IN_ERROR',
      ).sort(),
    );
    expect(DRAFT_ACTIONABLE_IN.prescription).not.toContain('ENTERED_IN_ERROR');
  });
});

describe('who raised it, and since when it is told', () => {
  const start = Date.now();
  const at = (minutes: number): Date => new Date(start + minutes * 60_000);

  it('AV-018 the raise is credited to whoever raised it into red or orange, not to whoever moved it between the two', () => {
    const trail: TriageStep[] = [
      { level: 'ORANGE', previousLevel: null, assignedAt: at(0), assignedById: 'a' },
      { level: 'RED', previousLevel: 'ORANGE', assignedAt: at(5), assignedById: 'b' },
    ]; // prettier-ignore
    expect(priorityRaise(trail)).toEqual({ at: at(0), byId: 'a' });
  });

  it('AV-018 raised again after lowering, the new raiser is credited', () => {
    const trail: TriageStep[] = [
      { level: 'RED', previousLevel: null, assignedAt: at(0), assignedById: 'a' },
      { level: 'YELLOW', previousLevel: 'RED', assignedAt: at(3), assignedById: 'a' },
      { level: 'ORANGE', previousLevel: 'YELLOW', assignedAt: at(6), assignedById: 'b' },
    ]; // prettier-ignore
    expect(priorityRaise(trail)).toEqual({ at: at(6), byId: 'b' });
  });

  it('AV-019 waiting again after the raise dates the notice from the new waiting, and spares nobody', () => {
    const raise = { at: at(0), byId: 'a' };
    // A new fact nobody raised: whoever raised it is told too.
    expect(prioritySince(raise, at(10))).toEqual({ at: at(10), byId: null });
  });

  it('AV-019 a return to the room before the raise changes nothing, and none at all keeps the raise', () => {
    const raise = { at: at(10), byId: 'a' };
    expect(prioritySince(raise, at(0))).toEqual(raise);
    expect(prioritySince(raise, null)).toEqual(raise);
    expect(prioritySince(null, at(20))).toBeNull();
  });
});
