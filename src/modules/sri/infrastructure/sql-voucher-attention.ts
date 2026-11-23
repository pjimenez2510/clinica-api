import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { ElectronicVoucherAttention } from '../../../shared/infrastructure/prisma/electronic-voucher-attention';
import {
  SRI_CLOCK,
  SRI_SETTINGS,
  type SriClock,
  type SriSettings,
} from '../domain/sri-web-service';
import {
  NEEDS_A_PERSON_STATUSES,
  UNANSWERED_AFTER_MS,
} from '../domain/voucher-lifecycle';

/**
 * SRI-116 (ADR-015). SRI-062 in SQL, for `billing`'s list of issued
 * documents, with the same pieces the monitor uses in memory
 * (`VoucherMonitorService.monitor`):
 *
 *   · only a document still in the SRI's hands — ISSUED or REJECTED — the
 *     monitor's own `where`;
 *   · with no voucher, or with one in `NEEDS_A_PERSON_STATUSES`;
 *   · RECEIVED and unanswered for more than `UNANSWERED_AFTER_MS`, counted
 *     from the LAST reception the SRI acknowledged (RECIBIDA or DEVUELTA), or
 *     from the issuance when there is none — the monitor's `receivedAt ??
 *     issuedAt`;
 *   · or not authorised and keyed for another environment than the configured
 *     one (the 24th digit, SRI-070).
 *
 * The clock is `sri`'s, read when the predicate is built: the e2e move the
 * application's clock, and `now()` in SQL would not follow (SRI-062).
 */
@Injectable()
export class SqlVoucherAttention implements ElectronicVoucherAttention {
  constructor(
    @Inject(SRI_CLOCK) private readonly clock: SriClock,
    @Inject(SRI_SETTINGS) private readonly settings: SriSettings,
  ) {}

  needsAPerson(document: {
    kind: 'INVOICE' | 'CREDIT_NOTE';
    id: Prisma.Sql;
    status: Prisma.Sql;
    issuedAt: Prisma.Sql;
  }): Prisma.Sql {
    const ownColumn =
      document.kind === 'INVOICE'
        ? Prisma.sql`v.invoice_id`
        : Prisma.sql`v.credit_note_id`;
    const unansweredBefore = new Date(
      this.clock().getTime() - UNANSWERED_AFTER_MS,
    );
    return Prisma.sql`(
      ${document.status} IN ('ISSUED', 'REJECTED')
      AND (
        NOT EXISTS (SELECT 1 FROM electronic_voucher v WHERE ${ownColumn} = ${document.id})
        OR EXISTS (
          SELECT 1 FROM electronic_voucher v
           WHERE ${ownColumn} = ${document.id}
             AND v.status <> 'AUTHORISED'
             AND (
               v.status IN (${Prisma.join([...NEEDS_A_PERSON_STATUSES])})
               OR substr(v.access_key, 24, 1) <> ${this.settings.environment}
               OR (v.status = 'RECEIVED'
                   AND COALESCE(
                         (SELECT max(t.started_at) FROM electronic_voucher_attempt t
                           WHERE t.voucher_id = v.id
                             AND t.operation = 'RECEPTION'
                             AND t.outcome IN ('RECIBIDA', 'DEVUELTA')),
                         ${document.issuedAt}
                       ) < ${unansweredBefore})
             )
        )
      )
    )`;
  }
}
