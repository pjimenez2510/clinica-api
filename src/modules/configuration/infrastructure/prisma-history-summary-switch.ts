import { Injectable } from '@nestjs/common';

import type { HistorySummarySwitch } from '../../../shared/clinical/history-summary-switch.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';

/** AS-537. `site_parameter.assistant_history_summary_enabled`, as it stands now. */
@Injectable()
export class PrismaHistorySummarySwitch implements HistorySummarySwitch {
  constructor(private readonly prisma: PrismaService) {}

  async isOnAt(siteId: string): Promise<boolean> {
    const row = await this.prisma.siteParameter.findUnique({
      where: { siteId },
      select: { assistantHistorySummaryEnabled: true },
    });
    // A site without its row has every parameter at its default: off.
    return row?.assistantHistorySummaryEnabled ?? false;
  }
}
