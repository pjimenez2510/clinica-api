import { describe, expect, it, vi } from 'vitest';

import type { ChartProposalService } from './chart-proposal.service';
import type { FinalPassStore } from './final-pass.port';
import type { NoteDraftService } from './note-draft.service';
import { SettledProposals } from './settled-proposals';

const ENCOUNTER = 'e1';
const NURSE = 'u-nurse';

function setup(starter: string | null = NURSE) {
  const drafts = { transcriptSettled: vi.fn() };
  const chart = { readPreparation: vi.fn(() => Promise.resolve(1)) };
  const store = { starter: vi.fn(() => Promise.resolve(starter)) };
  const proposals = new SettledProposals(
    drafts as unknown as NoteDraftService,
    chart as unknown as ChartProposalService,
    store as unknown as FinalPassStore,
  );
  return { proposals, drafts, chart, store };
}

describe('AS-647 what is proposed once a run settles', () => {
  it('AS-647 the consultation asks for its draft —and with it the allergies and history—, nothing of the preparation', async () => {
    const { proposals, drafts, chart } = setup();

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'CONSULTATION' });

    expect(drafts.transcriptSettled).toHaveBeenCalledWith(ENCOUNTER);
    expect(chart.readPreparation).not.toHaveBeenCalled();
  });

  it('AS-647 the preparation reads its allergies and history in the name of who opened its listening, and asks for no draft', async () => {
    const { proposals, drafts, chart, store } = setup();

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'PREPARATION' });

    expect(store.starter).toHaveBeenCalledWith({ encounterId: ENCOUNTER, scope: 'PREPARATION' }); // prettier-ignore
    expect(chart.readPreparation).toHaveBeenCalledWith(ENCOUNTER, { userId: NURSE, writeSites: 'all' }); // prettier-ignore
    expect(drafts.transcriptSettled).not.toHaveBeenCalled();
  });

  it('AS-647 a preparation whose listening is gone reads nothing', async () => {
    const { proposals, chart } = setup(null);

    await proposals.propose({ encounterId: ENCOUNTER, scope: 'PREPARATION' });

    expect(chart.readPreparation).not.toHaveBeenCalled();
  });

  it('AS-647 a reading that fails is said, never thrown to the final pass', async () => {
    const { proposals, chart } = setup();
    chart.readPreparation.mockRejectedValueOnce(new Error('down'));

    await expect(proposals.propose({ encounterId: ENCOUNTER, scope: 'PREPARATION' })).resolves.toBeUndefined(); // prettier-ignore
  });
});
