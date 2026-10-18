import { describe, expect, it } from 'vitest';

import { ALL_SITES, Principal, type ResolvedGrant } from './principal';

const grant = (
  siteId: string | null,
  permissions: ResolvedGrant['permissions'],
): ResolvedGrant => ({ roleCode: 'RECEPCION', siteId, permissions });

describe('Principal.sitesHeld', () => {
  it('OR-044 the sites of any grant, once each', () => {
    const principal = new Principal('user-1', [
      grant('norte', ['agenda:read']),
      grant('norte', ['billing:read']),
      grant('sur', ['patient:read']),
    ]);
    expect(principal.sitesHeld()).toEqual(['norte', 'sur']);
  });

  it('OR-044 a clinic-wide grant holds every site', () => {
    const principal = new Principal('user-1', [
      grant('norte', ['agenda:read']),
      grant(null, ['billing:read']),
    ]);
    expect(principal.sitesHeld()).toBe(ALL_SITES);
  });

  it('OR-044 a role left without permissions is not a place to work', () => {
    const principal = new Principal('user-1', [
      grant('norte', ['agenda:read']),
      grant('sur', []),
      grant(null, []),
    ]);
    expect(principal.sitesHeld()).toEqual(['norte']);
  });

  it('OR-044 no grants, no sites: an empty list, never «all»', () => {
    expect(new Principal('user-1', []).sitesHeld()).toEqual([]);
  });
});
