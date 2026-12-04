import { describe, expect, it, vi } from 'vitest';

import type { ChartProposalService } from './chart-proposal.service';
import type { FinalPassStore } from './final-pass.port';
import type { NoteDraftService } from './note-draft.service';
import type { PreparationReadingService } from './preparation-reading.service';
import { SettledProposals } from './settled-proposals';
import type { Permission } from '../../../shared/authorisation/permission.catalogue';
import { Principal } from '../../../shared/authorisation/principal';

const ENCOUNTER = 'e1';
const NURSE = 'u-nurse';

const ON = ['site-on'];
const PREPARES: Permission[] = ['vitals:write', 'assistant:dictate-vitals'];

/** AS-679. The starter as the base holds them now: everywhere, preparing. */
function principalOf(
  grants: { siteId: string | null; permissions: Permission[] }[] = [{ siteId: null, permissions: PREPARES }], // prettier-ignore
): Principal {
  return new Principal(NURSE, grants.map((g) => ({ roleCode: 'ENFERMERIA', ...g }))); // prettier-ignore
}

function setup(
  starter: string | null = NURSE,
  now: Principal | null = principalOf(),
) {
  const drafts = { transcriptSettled: vi.fn(() => Promise.resolve()) };
  const chart = { readPreparation: vi.fn(() => Promise.resolve(1)) };
  const vitals = { read: vi.fn(() => Promise.resolve({})) };
  const store = { starter: vi.fn(() => Promise.resolve(starter)) };
  const sites = { enabledSites: vi.fn(() => Promise.resolve(ON)) };
  const principals = { of: vi.fn(() => Promise.resolve(now)) };
  const proposals = new SettledProposals(
    drafts as unknown as NoteDraftService,
    chart as unknown as ChartProposalService,
    store as unknown as FinalPassStore,
    vitals as unknown as PreparationReadingService,
    sites,
    principals,
  );
  return { proposals, drafts, chart, vitals, store, principals };
}

describe('AS-647 what is proposed once a run settles', () => {
  it('AS-647 the consultation asks for its draft —and with it the allergies and history—, nothing of the preparation', async () => {
    const { proposals, drafts, chart } = setup();

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'CONSULTATION' });

    expect(drafts.transcriptSettled).toHaveBeenCalledWith(ENCOUNTER);
    expect(chart.readPreparation).not.toHaveBeenCalled();
  });

  it('AS-647 AS-654 the preparation reads its signs, allergies and history in the name of who opened its listening, only where the assistant is on, and asks for no draft', async () => {
    const { proposals, drafts, chart, vitals, store } = setup();

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'PREPARATION' });

    expect(store.starter).toHaveBeenCalledWith({ encounterId: ENCOUNTER, scope: 'PREPARATION' }); // prettier-ignore
    expect(vitals.read).toHaveBeenCalledWith(ENCOUNTER, { userId: NURSE, sites: ON }); // prettier-ignore
    expect(chart.readPreparation).toHaveBeenCalledWith(ENCOUNTER, { userId: NURSE, writeSites: ON }); // prettier-ignore
    expect(drafts.transcriptSettled).not.toHaveBeenCalled();
  });

  it('AS-654 the signs failing to read do not keep the allergies from being read', async () => {
    const { proposals, chart, vitals } = setup();
    vitals.read.mockRejectedValueOnce(new Error('down'));

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'PREPARATION' });

    expect(chart.readPreparation).toHaveBeenCalled();
  });

  it('AS-647 a preparation whose listening is gone reads nothing', async () => {
    const { proposals, chart, vitals } = setup(null);

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'PREPARATION' });

    expect(chart.readPreparation).not.toHaveBeenCalled();
    expect(vitals.read).not.toHaveBeenCalled();
  });

  it('AS-647 a reading that fails is said, never thrown to the final pass', async () => {
    const { proposals, chart } = setup();
    chart.readPreparation.mockRejectedValueOnce(new Error('down'));

    await expect(proposals.propose({ encounterId: ENCOUNTER, scope: 'PREPARATION' })).resolves.toBeUndefined(); // prettier-ignore
  });
});

describe('AS-679 in the name of who opened the listening, as they stand now', () => {
  const PREP = { encounterId: ENCOUNTER, scope: 'PREPARATION' as const };

  it("AS-679 the preparation is read with the starter's principal built now, only at the sites where they prepare and the assistant is on (control)", async () => {
    const { proposals, vitals, chart, principals } = setup(NURSE, principalOf([{ siteId: 'site-on', permissions: PREPARES }, { siteId: 'site-other', permissions: PREPARES }])); // prettier-ignore

    await proposals.propose(PREP);

    expect(principals.of).toHaveBeenCalledWith(NURSE);
    expect(vitals.read).toHaveBeenCalledWith(ENCOUNTER, { userId: NURSE, sites: ON }); // prettier-ignore
    expect(chart.readPreparation).toHaveBeenCalledWith(ENCOUNTER, { userId: NURSE, writeSites: ON }); // prettier-ignore
  });

  it("AS-679 an account no longer active proposes nothing in anybody's name", async () => {
    const { proposals, vitals, chart } = setup(NURSE, null);

    await proposals.propose(PREP);

    expect(vitals.read).not.toHaveBeenCalled();
    expect(chart.readPreparation).not.toHaveBeenCalled();
  });

  it('AS-679 a starter who lost the dictation, or holds it only at a site with the assistant off, proposes nothing', async () => {
    for (const grants of [
      [{ siteId: null, permissions: ['vitals:write'] as Permission[] }],
      [{ siteId: 'site-off', permissions: PREPARES }],
    ]) {
      const { proposals, vitals, chart } = setup(NURSE, principalOf(grants));

      await proposals.propose(PREP);

      expect(vitals.read).not.toHaveBeenCalled();
      expect(chart.readPreparation).not.toHaveBeenCalled();
    }
  });

  it('AS-678 the consultation is awaited until its draft is asked for', async () => {
    const { proposals, drafts } = setup();
    let asked = false;
    drafts.transcriptSettled.mockImplementationOnce(() => new Promise<void>((resolve) => setTimeout(() => { asked = true; resolve(); }, 5))); // prettier-ignore

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'CONSULTATION' });

    expect(asked).toBe(true);
  });
});
