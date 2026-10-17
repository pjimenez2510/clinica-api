import { describe, expect, it } from 'vitest';

import {
  TYPING_TEST_TEXT,
  countWords,
  estimatedManualMs,
  medianWithInterval,
  rawTlx,
  scriptErrors,
  susScore,
  wordsOf,
  wordsPerMinute,
} from './evaluation-kit';

const first = (n: number) => wordsOf(TYPING_TEST_TEXT).slice(0, n).join(' ');

describe('TM-037 words per minute of the typing test', () => {
  it('counts the words copied in order, divided by two minutes', () => {
    expect(wordsPerMinute(first(80))).toBe(40);
  });

  it('a skipped word or an extra one costs only itself', () => {
    const words = wordsOf(TYPING_TEST_TEXT).slice(0, 60);
    const skipped = [...words.slice(0, 10), ...words.slice(11)].join(' ');
    const added = [...words.slice(0, 10), 'xx', ...words.slice(10)].join(' ');
    expect(wordsPerMinute(skipped)).toBe(29.5);
    expect(wordsPerMinute(added)).toBe(30);
  });

  it('a misspelt word does not count; case, commas and tildes do not matter', () => {
    const words = wordsOf(TYPING_TEST_TEXT).slice(0, 20);
    const typo = words.map((w, i) => (i === 3 ? `${w}x` : w)).join(' ');
    expect(wordsPerMinute(typo)).toBe(9.5);
    // Case, punctuation and accents do not count against the doctor.
    expect(wordsPerMinute('paciente de cuarenta y dos anos')).toBe(3);
  });

  it('nothing typed is zero, and the text is longer than 150 wpm can copy', () => {
    expect(wordsPerMinute('')).toBe(0);
    expect(countWords(TYPING_TEST_TEXT)).toBeGreaterThan(300);
  });
});

describe('TM-040 SUS and NASA-TLX', () => {
  it('SUS: all 3 is 50, best answers are 100, worst are 0', () => {
    expect(susScore([3, 3, 3, 3, 3, 3, 3, 3, 3, 3])).toBe(50);
    expect(susScore([5, 1, 5, 1, 5, 1, 5, 1, 5, 1])).toBe(100);
    expect(susScore([1, 5, 1, 5, 1, 5, 1, 5, 1, 5])).toBe(0);
  });

  it('SUS refuses a wrong count or an item out of range', () => {
    expect(() => susScore([3, 3, 3])).toThrow(RangeError);
    expect(() => susScore([6, 3, 3, 3, 3, 3, 3, 3, 3, 3])).toThrow(RangeError);
  });

  it('raw TLX is the mean of six scales in steps of 5', () => {
    expect(rawTlx([10, 20, 30, 40, 50, 60])).toBe(35);
    expect(() => rawTlx([12, 20, 30, 40, 50, 60])).toThrow(RangeError);
  });
});

describe('TM-045 estimated manual time', () => {
  it('is the words over the doctor’s words per minute', () => {
    expect(estimatedManualMs(200, 40)).toBe(300_000);
  });

  it('without a typing test there is no estimate', () => {
    expect(estimatedManualMs(200, null)).toBeNull();
    expect(estimatedManualMs(200, 0)).toBeNull();
  });

  it('counts words that hold a letter or a digit', () => {
    expect(countWords('PA 120/80 mmHg — control  en 1 mes.')).toBe(7);
  });
});

describe('TM-045 errors against the script', () => {
  const expected = {
    problems: [{ codes: ['I10.X'] }],
    prescription: ['C09CA01', 'C08CA01'],
    notPrescribed: ['M01AE01'],
    prescriptionOptional: ['N02BE01'],
    exams: ['LAB-CREAT', 'LAB-PERFIL-LIP'],
    certificate: null,
  };

  it('a record that matches has no errors, optional medicines included', () => {
    const errors = scriptErrors(expected, {
      diagnosisCodes: ['I10.X'],
      medicineCodes: ['C09CA01', 'C08CA01', 'N02BE01'],
      examCodes: ['LAB-CREAT', 'LAB-PERFIL-LIP'],
      certificateRestDays: null,
    });
    expect(errors.total).toBe(0);
  });

  it('counts what is missing, extra, forbidden and a certificate not asked for', () => {
    const errors = scriptErrors(expected, {
      diagnosisCodes: ['J20.9'],
      medicineCodes: ['C09CA01', 'M01AE01', 'J01CA04'],
      examCodes: ['LAB-CREAT', 'LAB-BH'],
      certificateRestDays: 2,
    });
    expect(errors).toEqual({
      missingProblems: 1,
      extraProblems: 1,
      missingMedicines: 1,
      extraMedicines: 1,
      forbiddenMedicines: 1,
      missingExams: 1,
      extraExams: 1,
      certificateMismatch: true,
      total: 8,
    });
  });
});

describe('TM-045 median with its 95 % interval', () => {
  it('no values, no median; under six, no interval', () => {
    expect(medianWithInterval([])).toEqual({ n: 0, median: null, low: null, high: null }); // prettier-ignore
    expect(medianWithInterval([3, 1, 2, 4])).toEqual({ n: 4, median: 2.5, low: null, high: null }); // prettier-ignore
  });

  it('with six values the interval is the extremes; with ten, the 2nd and 9th', () => {
    expect(medianWithInterval([6, 5, 4, 3, 2, 1])).toMatchObject({ median: 3.5, low: 1, high: 6 }); // prettier-ignore
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(medianWithInterval(ten)).toMatchObject({ median: 5.5, low: 2, high: 9 }); // prettier-ignore
  });
});
