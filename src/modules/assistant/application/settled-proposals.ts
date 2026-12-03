import { Inject, Injectable, Logger } from '@nestjs/common';

import { DomainError } from '../../../shared/domain/errors/domain-error';

import { ChartProposalService } from './chart-proposal.service';
import {
  FINAL_PASS_STORE,
  type FinalPassStore,
  type ListeningRef,
} from './final-pass.port';
import { NoteDraftService } from './note-draft.service';

/**
 * AS-647 (retires AS-087). What is proposed from a conversation, once its
 * run's transcript is settled (AS-646) and never while it is heard: the
 * consultation's draft —and with it its allergies and history (AS-260)—,
 * or the preparation's allergies and history (§96). The final pass tells
 * it and does not wait for it.
 */
@Injectable()
export class SettledProposals {
  private readonly logger = new Logger(SettledProposals.name);

  constructor(
    private readonly drafts: NoteDraftService,
    private readonly chart: ChartProposalService,
    @Inject(FINAL_PASS_STORE) private readonly store: FinalPassStore,
  ) {}

  /** Never throws: a reading that fails is said with its code. */
  async propose(listening: ListeningRef): Promise<void> {
    if (listening.scope === 'CONSULTATION') {
      // The same conditions as AS-087's: its professional, the note open.
      this.drafts.transcriptSettled(listening.encounterId);
      return;
    }
    try {
      const starter = await this.store.starter(listening);
      if (starter === null) return;
      // In the name of who opened the listening, checked at its site when it
      // did; the reading itself asks again for the authorization (AS-573).
      await this.chart.readPreparation(listening.encounterId, {
        userId: starter,
        writeSites: 'all',
      });
    } catch (error) {
      this.logger.warn(
        {
          encounter_id: listening.encounterId,
          scope: listening.scope,
          error_code: error instanceof DomainError ? error.code : 'settled-reading', // prettier-ignore
        },
        'the preparation could not be read once its transcript settled',
      );
    }
  }
}
