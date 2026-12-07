import type { ChartProposalView, ChartScope } from '../domain/chart-background';
import type { Speaker } from '../../../shared/listening/transcript';
import type { UnheardStretch } from '../../../shared/listening/transcript';

/** AS-624, AS-626. A proposal on screen: which listening heard it, and who said its line. */
export type ChartProposalOnScreen = ChartProposalView & {
  scope: ChartScope;
  speaker: Speaker | null;
};

/** AS-260 to AS-265. The chart proposals on screen. */
export interface ChartOverview {
  proposals: ChartProposalOnScreen[];
  /** AS-029. The demonstration mode is on: nothing here came from a model. */
  demo: boolean;
  /**
   * AS-665. What the current reading of each listening did not hear, as it
   * was kept with its proposals; empty without a reading or a stretch.
   */
  unheard: Record<'consultation' | 'preparation', UnheardStretch[]>;
  /**
   * AS-674. Each listening's last run settled on the transcript without
   * voices: who said what it proposes is not known.
   */
  voiceless: Record<'consultation' | 'preparation', boolean>;
}
