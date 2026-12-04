import { describe, expect, it, vi } from 'vitest';

import type { ChartProposalService } from './chart-proposal.service';
import type { FinalPassStore } from './final-pass.port';
import type { NoteDraftService } from './note-draft.service';
import type { PreparationReadingService } from './preparation-reading.service';
import { SettledProposals } from './settled-proposals';

const ENCOUNTER = 'e1';
const NURSE = 'u-nurse';

const ON = ['site-on'];

function setup(starter: string | null = NURSE) {
  const drafts = { transcriptSettled: vi.fn() };
  const chart = { readPreparation: vi.fn(() => Promise.resolve(1)) };
  const vitals = { read: vi.fn(() => Promise.resolve({})) };
  const store = { starter: vi.fn(() => Promise.resolve(starter)) };
  const sites = { enabledSites: vi.fn(() => Promise.resolve(ON)) };
  const proposals = new SettledProposals(
    drafts as unknown as NoteDraftService,
    chart as unknown as ChartProposalService,
    store as unknown as FinalPassStore,
    vitals as unknown as PreparationReadingService,
    sites,
  );
  return { proposals, drafts, chart, vitals, store };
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
