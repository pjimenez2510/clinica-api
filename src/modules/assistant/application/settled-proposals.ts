import { Inject, Injectable, Logger } from '@nestjs/common';

import { DomainError } from '../../../shared/domain/errors/domain-error';

import { ChartProposalService } from './chart-proposal.service';
import {
  LISTENING_STARTERS,
  type ListeningRef,
  type ListeningStarters,
} from '../../../shared/listening/listening.port';
import { NoteDraftService } from './note-draft.service';
import {
  PREPARATION_VITALS_READING,
  type PreparationVitalsReading,
} from '../../../shared/contracts/preparation-vitals-reading.port';
import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../../shared/clinical/assistant-site-switch.port';
import {
  BACKGROUND_PRINCIPAL,
  type BackgroundPrincipals,
} from '../../../shared/authorisation/background-principal.port';
import { withDictation } from '../../../shared/authorisation/assistant-sites';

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
    @Inject(LISTENING_STARTERS) private readonly store: ListeningStarters,
    // AS-654, AS-682. The preparation's vital signs are `vitals-capture`'s.
    @Inject(PREPARATION_VITALS_READING)
    private readonly vitals: PreparationVitalsReading,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly sites: AssistantSiteSwitch,
    // AS-679. Who opened the listening, as the base holds them now.
    @Inject(BACKGROUND_PRINCIPAL)
    private readonly principals: BackgroundPrincipals,
  ) {}

  /** Never throws: a reading that fails is said with its code. */
  async propose(listening: ListeningRef): Promise<void> {
    if (listening.scope === 'CONSULTATION') {
      // The same conditions as AS-087's: its professional, the note open, and
      // (AS-679) their permission now. Awaited: the run is marked once asked.
      await this.drafts.transcriptSettled(listening.encounterId);
      return;
    }
    const starter = await this.quietly(listening, () => this.store.starter(listening)); // prettier-ignore
    if (!starter) return;
    // In the name of who opened the listening (AS-651: also when the server
    // stopped it), with their account and grants as they stand NOW (AS-679,
    // clinical review I4): only at the sites where they prepare —as the
    // route asks (AS-623)— with the assistant on now; without any, nothing,
    // and it is left to the hand. Each reading asks again for the
    // authorization (AS-573). The signs are read here too, so a screen that
    // did not stop it still finds them read (AS-654, AS-682): its own reading
    // is then answered from memory (AS-649, AS-681).
    const principal = await this.quietly(listening, () => this.principals.of(starter)); // prettier-ignore
    if (!principal) return;
    const enabled = await this.quietly(listening, () => this.sites.enabledSites()); // prettier-ignore
    if (!enabled) return;
    const sites = withDictation(principal, enabled);
    if (sites !== 'all' && sites.length === 0) return;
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
