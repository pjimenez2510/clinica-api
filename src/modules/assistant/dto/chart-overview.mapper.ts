import type { ChartOverview } from '../application/chart-proposal.types';

import type { ChartOverviewDto } from './chart-proposal.dto';

/** Every kind carries every field, null where it does not apply. */
export function toChartOverviewResponse(
  overview: ChartOverview,
): ChartOverviewDto {
  return {
    demo: overview.demo,
    // AS-665. Each listening's stretches not heard, as its reading kept them.
    unheard: overview.unheard,
    // AS-674. Each listening's run settled without voices.
    voiceless: overview.voiceless,
    proposals: overview.proposals.map((each) => ({
      id: each.id,
      kind: each.kind,
      text: each.text,
      quote: each.quote,
      fromMs: each.fromMs,
      toMs: each.toMs,
      substance: each.kind === 'chart-allergy' ? each.substance : null,
      substanceConceptId:
        each.kind === 'chart-allergy'
          ? (each.substanceConceptId ?? null)
          : null,
      reaction: each.kind === 'chart-allergy' ? each.reaction : null,
      history: each.kind === 'chart-history' ? each.history : null,
      description: each.kind === 'chart-history' ? each.description : null,
      relative: each.kind === 'chart-history' ? each.relative : null,
      conflict: each.conflict,
      alreadyAs: each.alreadyAs,
      doubt: each.doubt,
      withdrawn: each.withdrawn,
      registrable: each.registrable,
      demo: (each as { demo?: unknown }).demo === true,
      scope: each.scope,
      speaker: each.speaker,
    })),
  };
}
