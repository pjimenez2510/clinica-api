import type { Env } from '../../shared/config/env.schema';

type Switches = Pick<
  Env,
  | 'ASSISTANT_CONSULTATION_VITALS'
  | 'ASSISTANT_CONSULTATION_VITALS_REMOTE'
  | 'ASSISTANT_ALLOW_REMOTE'
  | 'ASSISTANT_FAKE_PROVIDER'
>;

/**
 * AS-428, AS-432, AS-439 (D-286 §7). Whether the consultation is read for
 * Signos, and whether by the assistant: the demonstration, or the remote
 * switch AND this reading's own. It is on only where the assistant reads, so
 * the rules alone never do, even if the start-up guard were bypassed.
 */
export function consultationVitalsSwitches(env: Switches): {
  on: boolean;
  byAssistant: boolean;
} {
  const byAssistant =
    env.ASSISTANT_FAKE_PROVIDER ||
    (env.ASSISTANT_ALLOW_REMOTE && env.ASSISTANT_CONSULTATION_VITALS_REMOTE);
  return { on: env.ASSISTANT_CONSULTATION_VITALS && byAssistant, byAssistant };
}
