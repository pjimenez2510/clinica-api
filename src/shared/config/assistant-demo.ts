import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from './env.schema';

/**
 * AS-029. Whether the chain is the fake of the demonstration mode, read once
 * at boot.
 *
 * In `shared/` because two modules ask it (audit A11, fourth cut): the
 * readings of `assistant` and of `vitals-capture` say whether they read by
 * the demonstration. Integrations replace it by this `Symbol`.
 */
export const ASSISTANT_DEMO = Symbol('ASSISTANT_DEMO');

export const assistantDemoProvider: Provider = {
  provide: ASSISTANT_DEMO,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): boolean =>
    config.get('ASSISTANT_FAKE_PROVIDER', { infer: true }) === true,
};
