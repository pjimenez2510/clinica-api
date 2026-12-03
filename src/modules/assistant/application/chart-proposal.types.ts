import type { ChartProposalView, ChartScope } from '../domain/chart-background';
import type { Speaker } from '../domain/listening';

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
}
