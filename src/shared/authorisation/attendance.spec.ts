import { describe, expect, it } from 'vitest';

import {
  ATTEND_PERMISSION,
  canAttendAt,
  sitesLostToAttend,
} from './attendance';

const NORTE = 'site-norte';
const SUR = 'site-sur';

describe('D-367 — can a practitioner account attend at a site', () => {
  it('counts recording the consultation, not opening the chart', () => {
    expect(ATTEND_PERMISSION).toBe('record:write');
  });

  it('AG-218: a grant at that site is enough', () => {
    expect(canAttendAt([NORTE], NORTE)).toBe(true);
  });

  it('AG-218: a grant at another site is not', () => {
    expect(canAttendAt([NORTE], SUR)).toBe(false);
  });

  it('AG-218: a grant for the whole clinic covers every site', () => {
    expect(canAttendAt([null], SUR)).toBe(true);
  });

  it('AG-218: no grant at all attends nowhere', () => {
    expect(canAttendAt([], NORTE)).toBe(false);
  });
});

describe('AU-068 — sites a change of grants takes away', () => {
  it('names the site whose only grant goes', () => {
    expect(sitesLostToAttend([NORTE, SUR], [NORTE, SUR], [NORTE])).toEqual([
      SUR,
    ]);
  });

  it('a whole-clinic grant replaced by one site loses the others', () => {
    expect(sitesLostToAttend([NORTE, SUR], [null], [NORTE])).toEqual([SUR]);
  });

  it('loses nothing when another grant still covers the site', () => {
    expect(sitesLostToAttend([NORTE, SUR], [SUR, null], [null])).toEqual([]);
  });

  it('a site the account could not attend at before is not «lost»', () => {
    expect(sitesLostToAttend([NORTE, SUR], [NORTE], [])).toEqual([NORTE]);
    expect(sitesLostToAttend([SUR], [NORTE], [])).toEqual([]);
  });
});
