import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { TransactionScope } from '../../../shared/contracts/transaction-scope';
import {
  inProgress,
  onSite,
} from '../../../shared/infrastructure/transcripts/transcript-erasure.sql';
import type { TranscriptExchangeErasure } from '../../../shared/language-model/exchange-erasure.port';

/**
 * AS-520, AS-521 (audit A11, third cut). `ai-gateway`'s side of the erasure
 * of the transcripts: the exchanges of the site's attentions no longer in
 * progress, in the erasure's own transaction. `ai_run` stays: the exchange
 * is its child, not the other way round.
 */
@Injectable()
export class PrismaTranscriptExchangeErasure implements TranscriptExchangeErasure {
  eraseExchanges(
    scope: TransactionScope,
    siteId: string | null,
  ): Promise<{ encounterId: string | null }[]> {
    const tx = scope as unknown as Prisma.TransactionClient;
    return tx.$queryRaw<{ encounterId: string | null }[]>`
      DELETE FROM "ai_exchange" AS x
      USING "ai_run" AS r
      LEFT JOIN "encounter" AS e ON e."id" = r."encounter_id"
      WHERE r."id" = x."ai_run_id" AND ${onSite(siteId)}
        AND NOT ${inProgress()}
      RETURNING r."encounter_id" AS "encounterId"`;
  }
}
