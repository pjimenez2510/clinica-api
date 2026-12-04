import { Inject, Injectable, Logger } from '@nestjs/common';

import { DomainError } from '../../../shared/domain/errors/domain-error';

import { ChartProposalService } from './chart-proposal.service';
import {
  FINAL_PASS_STORE,
  type FinalPassStore,
  type ListeningRef,
} from './final-pass.port';
import { NoteDraftService } from './note-draft.service';
import { PreparationReadingService } from './preparation-reading.service';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../../shared/clinical/assistant-site-switch.port';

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
    private readonly vitals: PreparationReadingService,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly sites: AssistantSiteSwitch,
  ) {}

  /** Never throws: a reading that fails is said with its code. */
  async propose(listening: ListeningRef): Promise<void> {
    if (listening.scope === 'CONSULTATION') {
      // The same conditions as AS-087's: its professional, the note open.
      this.drafts.transcriptSettled(listening.encounterId);
      return;
    }
    const starter = await this.quietly(listening, () => this.store.starter(listening)); // prettier-ignore
    if (!starter) return;
    // In the name of who opened the listening (AS-651: also when the server
    // stopped it), only at a site with the assistant on now (clinical review
    // I4); each reading asks again for the authorization (AS-573). The signs
    // are read here too, so a screen that did not stop it still finds them
    // read (AS-654): its own reading is then answered from memory (AS-649).
    const sites = await this.quietly(listening, () => this.sites.enabledSites()); // prettier-ignore
    if (!sites) return;
    await this.quietly(listening, () => this.vitals.read(listening.encounterId, { userId: starter, sites })); // prettier-ignore
    await this.quietly(listening, () => this.chart.readPreparation(listening.encounterId, { userId: starter, writeSites: sites })); // prettier-ignore
  }

  /** Never throws: a reading that fails is said with its code. */
  private async quietly<T>(
    listening: ListeningRef,
    work: () => Promise<T>,
  ): Promise<T | null> {
    try {
      return await work();
    } catch (error) {
      this.logger.warn(
        {
          encounter_id: listening.encounterId,
          scope: listening.scope,
          error_code: error instanceof DomainError ? error.code : 'settled-reading', // prettier-ignore
        },
        'the preparation could not be read once its transcript settled',
      );
      return null;
    }
  }
}
