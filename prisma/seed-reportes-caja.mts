import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { branchDatabaseRefusal } from '../scripts/dev-api-target.mts';

import { DEV_PASSWORD } from './seed.mts';

/**
 * DEVELOPMENT ONLY. A week of caja at Sede Norte to look at the two cash
 * reports of Reportes (B28, D-360 §5.4) by hand:
 *
 *   - six past days of payments in cash, card and transfer, each invoice
 *     issued through the API and its payment written with that day's instant
 *     (the database puts its day of caja, BI-250);
 *   - today: two payments, one reversed, and a close two dollars short; then
 *     one more payment, left in the open turn;
 *   - what is owed: an insurer's invoice of 40 days ago in a settled account,
 *     an agreement's account of 75 days ago with nothing invoiced, a patient's
 *     invoice of 10 days ago half paid, an open account of 100 days ago, and
 *     an open one at Sede Sur.
 *
 * Run with the branch API up, after `db:seed`, `db:seed:patients`,
 * `db:seed:specialties`, `db:seed:organization` and `db:seed:sri-demo`:
 *
 *   node --env-file=.env --experimental-strip-types prisma/seed-reportes-caja.mts
 *
 * Idempotent: if caja@ already has a close at Sede Norte, nothing is added.
 */

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});
const apiUrl = process.env.API_URL ?? `http://localhost:${process.env.PORT}`;
const databaseName = new URL(process.env.DATABASE_URL!).pathname.slice(1);
if (
  branchDatabaseRefusal(databaseName) !== null ||
  /:3(000|200)\b/.test(apiUrl) ||
  process.env.SRI_ALLOW_REMOTE !== 'false'
) {
  throw new Error(
    'seed-reportes-caja: only a branch database and API, with the local SRI double',
  );
}

const DAY_MS = 24 * 3_600_000;

/** `days` ago, at `hour` in Guayaquil (UTC−5, no DST on the mainland). */
function daysAgoAt(days: number, hour: number): Date {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
  }).format(new Date());
  const midnight = new Date(`${today}T00:00:00-05:00`).getTime();
  return new Date(midnight - days * DAY_MS + hour * 3_600_000);
}
const clinicalDay = (instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(
    instant,
  );

async function main(): Promise<void> {
  const caja = await prisma.user.findUniqueOrThrow({
    where: { email: 'caja@clinica.ec' },
  });
  const norte = await prisma.site.findFirstOrThrow({
    where: { mspUnicode: 'DEV-NORTE' },
  });
  if (
    await prisma.cashSession.findFirst({
      where: { siteId: norte.id, userId: caja.id },
    })
  ) {
    // prettier-ignore
    console.log('Reportes de caja: ya hay cierres de caja@ en Sede Norte; no se añade nada.'); // prettier-ignore
    return;
  }
  const sur = await prisma.site.findFirstOrThrow({
    where: { NOT: { id: norte.id } },
  });
  const emissionPoint = await prisma.emissionPoint.findFirstOrThrow({
    where: { siteId: norte.id },
  });
  const methods = await prisma.paymentMethod.findMany({
    where: { sriCode: { in: ['01', '19', '20'] } },
  });
  const method = (code: string) => methods.find((m) => m.sriCode === code)!.id;
  const payer = (code: string) =>
    prisma.payer.findUniqueOrThrow({ where: { code } });
  const [particular, insurer, agreement] = await Promise.all([
    payer('PARTICULAR'),
    payer('SEGURO-PRIVADO-EJEMPLO'),
    payer('CONVENIO-EMPRESA-EJEMPLO'),
  ]);
  const priceList = await prisma.priceList.findFirstOrThrow({
    where: { payerId: particular.id },
  });
  const service = await prisma.service.findUniqueOrThrow({
    where: { code: 'CONS-MG-PV' },
  });
  const patients = await prisma.patient.findMany({
    where: { mergedIntoId: null },
    orderBy: { mrn: 'asc' },
    take: 24,
    select: { id: true },
  });
  let nextPatient = 0;
  const patient = () => patients[nextPatient++ % patients.length]!.id;

  const login = await fetch(`${apiUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'caja@clinica.ec', password: DEV_PASSWORD }),
  });
  if (!login.ok) throw new Error(`login failed: ${login.status}`);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const call = async <T,>(path: string, body: object): Promise<T> => {
    const response = await fetch(`${apiUrl}/api/v1${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`${path}: ${response.status} ${await response.text()}`);
    }
    return (await response.json()) as T;
  };
  const get = async <T,>(path: string): Promise<T> => {
    const response = await fetch(`${apiUrl}/api/v1${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return (await response.json()) as T;
  };

  /** An account opened `days` ago with one consultation charged. */
  async function account(options: {
    days: number;
    payerId?: string;
    site?: string;
  }): Promise<string> {
    const site = options.site ?? norte.id;
    const openedAt = daysAgoAt(options.days, 9);
    const created = await prisma.patientAccount.create({
      data: {
        patientId: patient(),
        siteId: site,
        payerId: options.payerId ?? particular.id,
        priceListId: priceList.id,
        openedAt,
      },
    });
    await call(`/billing/sites/${site}/accounts/${created.id}/charges`, {
      serviceId: service.id,
      serviceDate: clinicalDay(openedAt),
    });
    return created.id;
  }

  /** Issues the account's invoice at Sede Norte; paid now in `paidWith`, or owed. */
  async function invoice(
    accountId: string,
    paidWith?: string,
  ): Promise<{ id: string; totals: { total: string } }> {
    // The invoice declares the SRI payment form of the payment it is born with.
    const form = methods.find((m) => m.id === paidWith)?.sriCode ?? '01';
    return call(`/billing/sites/${norte.id}/invoices`, {
      accountId,
      emissionPointId: emissionPoint.id,
      paymentMethod: form,
      receiver: {
        identificationType: '05',
        identification: '1710034065',
        name: 'Guamán Andrade, María José',
      },
      ...(paidWith ? { payment: { paymentMethodId: paidWith } } : {}),
    });
  }

  // Six past days: each invoice issued now, its payment on its day. Skipped
  // when a run that failed later already wrote them.
  const cycle = ['01', '19', '20', '01'];
  const pastDone = await prisma.payment.count({
    where: { siteId: norte.id, receivedById: caja.id, receivedAt: { lt: daysAgoAt(0, 0) } }, // prettier-ignore
  });
  for (let days = 6; days >= 1 && pastDone === 0; days -= 1) {
    for (let i = 0; i < 1 + (days % 3); i += 1) {
      const issued = await invoice(await account({ days }));
      await prisma.payment.create({
        data: {
          invoiceId: issued.id,
          siteId: norte.id,
          paymentMethodId: method(cycle[(days + i) % cycle.length]!),
          amount: issued.totals.total,
          receivedAt: daysAgoAt(days, 10 + i),
          receivedById: caja.id,
          cashDate: daysAgoAt(days, 10 + i),
        },
      });
    }
  }

  // Today: two payments, one reversed, the close two dollars short.
  await invoice(await account({ days: 0 }), method('01'));
  const undone = await invoice(await account({ days: 0 }), method('19'));
  const turn = await get<{ payments: { id: string; invoiceId: string }[] }>(
    `/billing/sites/${norte.id}/cash-sessions/open`,
  );
  const undonePayment = turn.payments.find((p) => p.invoiceId === undone.id)!;
  await call(
    `/billing/sites/${norte.id}/payments/${undonePayment.id}/reversal`,
    {
      // prettier-ignore
      reason: 'Se cobró dos veces',
    },
  );
  const open = await get<{ expectedCash: string }>(
    `/billing/sites/${norte.id}/cash-sessions/open`,
  );
  await call(`/billing/sites/${norte.id}/cash-sessions/close`, {
    declaredCash: (Number(open.expectedCash) - 2).toFixed(2),
    previousSessionId: null,
    note: 'Faltaron dos dólares de vuelto',
  });
  // And one more, in the turn left open.
  await invoice(await account({ days: 0 }), method('20'));

  // What is owed.
  const insured = await account({ days: 40, payerId: insurer.id });
  await invoice(insured);
  await call(`/billing/sites/${norte.id}/accounts/${insured}/close`, {});
  await account({ days: 75, payerId: agreement.id });
  const halfPaid = await invoice(await account({ days: 10 }));
  await call(`/billing/sites/${norte.id}/invoices/${halfPaid.id}/payments`, {
    paymentMethodId: method('01'),
    amount: (Number(halfPaid.totals.total) / 2).toFixed(2),
  });
  await account({ days: 100 });
  await account({ days: 3, site: sur.id });

  console.log(
    'Reportes de caja: una semana de cobros en Sede Norte (un revertido, un cierre con −2,00 y un turno abierto) y saldos de 0 a más de 90 días.', // prettier-ignore
  );
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
