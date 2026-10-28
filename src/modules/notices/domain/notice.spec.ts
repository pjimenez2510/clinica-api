import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

import {
  NOTICE_CLASSES,
  NOTICE_KEY_PATTERN,
  isQueueKey,
  noticeKey,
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
