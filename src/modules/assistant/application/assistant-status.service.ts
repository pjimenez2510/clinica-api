import { Inject, Injectable } from '@nestjs/common';

import {
  ASSISTANT_SITE_SWITCH,
  type AssistantSiteSwitch,
} from '../../../shared/clinical/assistant-site-switch.port';
import {
  CODING_CONTEXT_READER,
  type CodingContextReader,
} from '../../../shared/clinical/coding-context.port';
import { AssistantEncounterNotFoundError } from '../../../shared/domain/errors/encounter-access.errors';

import {
  LLM_HEADROOM,
  type LlmHeadroom,
} from '../../../shared/language-model/llm-client.port';
import {
  ASSISTANT_SERVICE_PROBE,
  type ServiceProbe,
  type SpeechState,
} from '../../../shared/language-model/service-probe.port';
import { ASSISTANT_DEMO } from '../../../shared/config/assistant-demo';

/** AS-548. Whether the text proposals can be asked for now. */
export type ServiceState = 'ok' | 'unreachable' | 'ceiling' | 'not-configured';

export interface AssistantStatus {
  active: boolean;
  service: ServiceState;
  speech: SpeechState;
  demo: boolean;
}

export const ASSISTANT_STATUS_CLOCK = Symbol('ASSISTANT_STATUS_CLOCK');

/** AS-548. How long one probe of `clinica-ai` answers for every attention. */
export const STATUS_PROBE_TTL_MS = 15_000;

type Probed = Awaited<ReturnType<ServiceProbe['probe']>>;

const UNREACHABLE: Probed = { reachable: false, speech: 'unreachable' };

/**
 * AS-548 (D-320 §1). What the attention's band says before anything is
 * pressed: whether the site has the assistant, whether `clinica-ai` answers,
 * whether the month still has room. No model is called: knowing costs nothing.
 *
 * The probe is kept per process for 15 s, and readings at once share the one
 * in flight, so a clinic opening ten attentions asks `clinica-ai` once.
 */
@Injectable()
export class AssistantStatusService {
  private kept: { at: number; value: Promise<Probed> } | null = null;

  constructor(
    @Inject(CODING_CONTEXT_READER)
    private readonly context: Pick<CodingContextReader, 'encounter'>,
    @Inject(ASSISTANT_SERVICE_PROBE) private readonly probe: ServiceProbe,
    @Inject(LLM_HEADROOM) private readonly llm: LlmHeadroom,
    @Inject(ASSISTANT_SITE_SWITCH)
    private readonly siteSwitch: AssistantSiteSwitch,
    @Inject(ASSISTANT_DEMO) private readonly demo: boolean,
    @Inject(ASSISTANT_STATUS_CLOCK) private readonly clock: () => Date,
  ) {}

  async status(
    encounterId: string,
    sites: 'all' | readonly string[],
  ): Promise<AssistantStatus> {
    // EN-121. Out of reach and absent are one answer, before anything is probed.
    const encounter = await this.context.encounter(encounterId, sites);
    if (!encounter) throw new AssistantEncounterNotFoundError();

    const [enabled, probed, headroom] = await Promise.all([
      this.siteSwitch.enabledSites(),
      this.probed(),
      this.llm.headroom(),
    ]);
    return {
      active: enabled.includes(encounter.siteId),
      // AS-029. The demonstration's pseudonymiser is the fake: clinica-ai is
      // only its voice.
      service: !this.demo && !probed.reachable ? 'unreachable' : headroom,
      speech: probed.speech,
      demo: this.demo,
    };
  }

  private probed(): Promise<Probed> {
    const now = this.clock().getTime();
    if (this.kept && now - this.kept.at < STATUS_PROBE_TTL_MS) {
      return this.kept.value;
    }
    const value = this.probe.probe().catch(() => {
      // A probe that broke is not an answer to keep.
      this.kept = null;
      return UNREACHABLE;
    });
    this.kept = { at: now, value };
    return value;
  }
}
