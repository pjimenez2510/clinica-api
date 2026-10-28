import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

import {
  NOTICE_CLASSES,
  NOTICE_KEY_PATTERN,
  isQueueKey,
  noticeKey,
  priorityRaisedAt,
  type TriageColour,
  type TriageStep,
} from './notice';

describe('notice keys', () => {
  const id = randomUUID();

  it('AV-003 every key the module builds has the shape the database admits', () => {
    for (const noticeClass of NOTICE_CLASSES) {
      expect(noticeKey(noticeClass, id)).toMatch(NOTICE_KEY_PATTERN);
      expect(noticeKey(noticeClass, id, new Date())).toMatch(
        NOTICE_KEY_PATTERN,
      );
    }
  });

  it('AV-003 refuses what is not the vocabulary: another class, free text, a second suffix', () => {
    expect(`alert:${id}`).not.toMatch(NOTICE_KEY_PATTERN);
    expect(`note:${id} Juan Pérez`).not.toMatch(NOTICE_KEY_PATTERN);
    expect(`note:${id}:1:2`).not.toMatch(NOTICE_KEY_PATTERN);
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
    expect(isQueueKey(noticeKey('critical', id))).toBe(true);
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
  ): TriageStep => ({ level, previousLevel, assignedAt: at(minutes) });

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
});
