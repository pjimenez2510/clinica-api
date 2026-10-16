import { describe, expect, it } from 'vitest';

import { randomUUID } from 'node:crypto';

import {
  ARMS,
  type Arm,
  nextArm,
  parseTaskTiming,
  purposesOf,
} from './task-timing';

const ENCOUNTER = randomUUID();
const timed = (body: string) => `${body};encounter=${ENCOUNTER}`;

describe('parseTaskTiming', () => {
  it('TM-012 reads the active and the elapsed milliseconds the screen sends', () => {
    expect(parseTaskTiming(timed('active=61500;elapsed=90000'))).toEqual({
      activeMs: 61_500,
      elapsedMs: 90_000,
      encounterId: ENCOUNTER,
    });
    expect(parseTaskTiming(timed('active=0;elapsed=0'))).toEqual({
      activeMs: 0,
      elapsedMs: 0,
      encounterId: ENCOUNTER,
    });
    expect(parseTaskTiming(timed('active=86400000;elapsed=86400000'))).toEqual({
      activeMs: 86_400_000,
      elapsedMs: 86_400_000,
      encounterId: ENCOUNTER,
    });
  });

  it('TM-012 TM-015 refuses a timing that does not say its encounter, or says it as anything but an id', () => {
    expect(parseTaskTiming('active=1;elapsed=2')).toBeNull();
    expect(
      parseTaskTiming('active=1;elapsed=2;encounter=Juan Pérez'),
    ).toBeNull();
    expect(
      parseTaskTiming(`active=1;elapsed=2;encounter=${ENCOUNTER};x=1`),
    ).toBeNull();
  });

  it('TM-012 ignores a missing header', () => {
    expect(parseTaskTiming(undefined)).toBeNull();
    expect(parseTaskTiming('')).toBeNull();
  });

  it('TM-012 refuses anything but the two integers, so no phrase or name gets through', () => {
    expect(
      parseTaskTiming(`${timed('active=1;elapsed=2')};patient=Juan`),
    ).toBeNull();
    expect(parseTaskTiming('Paciente refiere dolor torácico')).toBeNull();
    expect(parseTaskTiming(timed('active=1.5;elapsed=2'))).toBeNull();
    expect(parseTaskTiming(timed('active=-1;elapsed=2'))).toBeNull();
    expect(parseTaskTiming(` ${timed('active=1;elapsed=2')}`)).toBeNull();
    expect(parseTaskTiming(timed('elapsed=2;active=1'))).toBeNull();
    expect(
      parseTaskTiming([
        timed('active=1;elapsed=2'),
        timed('active=1;elapsed=2'),
      ]),
    ).toBeNull();
  });

  it('TM-012 refuses active time beyond the elapsed time, and more than a day', () => {
    expect(parseTaskTiming(timed('active=3;elapsed=2'))).toBeNull();
    expect(parseTaskTiming(timed('active=1;elapsed=86400001'))).toBeNull();
    expect(
      parseTaskTiming(timed(`active=1;elapsed=${'9'.repeat(400)}`)),
    ).toBeNull();
  });
});

describe('nextArm', () => {
  const always = (value: number) => () => value;

  it('TM-007 draws the first of each pair at random', () => {
    expect(nextArm([], always(0.1))).toBe('ASSISTED');
    expect(nextArm([], always(0.9))).toBe('UNASSISTED');
    expect(nextArm(['ASSISTED', 'UNASSISTED'], always(0.9))).toBe('UNASSISTED');
  });

  it('TM-007 gives the second of each pair the other arm, whatever chance says', () => {
    expect(nextArm(['ASSISTED'], always(0.1))).toBe('UNASSISTED');
    expect(nextArm(['UNASSISTED'], always(0.9))).toBe('ASSISTED');
    expect(nextArm(['ASSISTED', 'UNASSISTED', 'UNASSISTED'], always(0.9))).toBe(
      'ASSISTED',
    );
  });

  it('TM-007 leaves every practitioner with half the encounters in each arm', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
    const drawn: Arm[] = [];
    for (let i = 0; i < 40; i += 1) drawn.push(nextArm(drawn, random));

    for (const arm of ARMS) {
      expect(drawn.filter((a) => a === arm)).toHaveLength(20);
    }
    for (let i = 0; i < drawn.length; i += 2) {
      expect(drawn[i]).not.toBe(drawn[i + 1]);
    }
  });
});

describe('purposesOf', () => {
  it('TM-017 maps each task to the assistant attempts that belong to it', () => {
    expect(purposesOf('preparation')).toEqual(['preparation-reading']);
    expect(purposesOf('note')).toEqual(['note-draft', 'note-questions']);
    expect(purposesOf('diagnosis')).toEqual(['cie10-problems', 'cie10-codes']);
    expect(purposesOf('prescription')).toEqual([
      'prescription-lines',
      'prescription-mapping',
    ]);
    expect(purposesOf('order')).toEqual(['order-exams']);
  });

  it('TM-017 has no attempts for the certificate, so its use is unknown', () => {
    expect(purposesOf('certificate')).toBeNull();
  });
});
