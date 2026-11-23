import type { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { ChargeLine } from '../domain/charge';
import { Money, Percentage, Quantity } from '../domain/money';

/**
 * BI-315 (BI-184). The BILLABLE lines not invoiced yet, per account: what an
 * open account would invoice now. Cuentas shows it per row and the balances
 * report adds it to what the account's invoices owe (BI-345).
 */
export async function invoiceableLinesOf(
  prisma: Pick<PrismaService, 'chargeItem'>,
  accountIds: readonly string[],
): Promise<Map<string, ChargeLine[]>> {
  if (accountIds.length === 0) return new Map();
  const rows = await prisma.chargeItem.findMany({
    where: {
      accountId: { in: [...accountIds] },
      status: 'BILLABLE',
      invoiceId: null,
    },
    select: {
      accountId: true,
      quantity: true,
      unitAmount: true,
      discountAmount: true,
      taxPercentage: true,
    },
  });
  const lines = new Map<string, ChargeLine[]>();
  for (const row of rows) {
    const list = lines.get(row.accountId) ?? [];
    list.push({
      quantity: Quantity.parse(row.quantity.toFixed(3)),
      unitAmount: Money.parse(row.unitAmount),
      discountAmount: Money.parse(row.discountAmount),
      taxPercentage:
        row.taxPercentage === null ? null : Percentage.parse(row.taxPercentage),
    });
    lines.set(row.accountId, list);
  }
  return lines;
}
