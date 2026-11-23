import { HttpStatus } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest';

import { seedBilling } from '../../prisma/seed-billing.mts';
import { seedSpecialties } from '../../prisma/seed-specialties.mts';
import type { BillingTrail } from '../../src/modules/billing/domain/billing-trail';
import { Quantity } from '../../src/modules/billing/domain/money';
import { PrismaBillingAccountRepository } from '../../src/modules/billing/infrastructure/prisma-billing-account.repository';
import { extractDatabaseProblem } from '../../src/shared/http/database-problem';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
import {
  createPgAdapter,
  DEFAULT_DATABASE_BUDGETS,
} from '../../src/shared/infrastructure/prisma/pg-adapter';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import { createPatient, createSite } from './setup/fixtures';

/**
 * AU-064 (ADR-016): issuing an invoice waits a bounded time for its emission
 * point, and when the wait or the transaction runs out, NOTHING of it stays —
 * no invoice, no charge moved — and the cashier is told to try again (503
 * DATABASE_BUSY), not that the system broke. Another cashier issuing on the
 * same point is the everyday case, played here by a bare connection holding
 * the point's row. Each refusal has its control: released, the same call
 * issues.
 */
const db = useDatabase();

const CONSULTATION = 'CONS-MG-PV';
const RECEIVER = {
  buyerIdentificationType: '05',
  buyerIdentification: '1710034065',
  buyerName: 'Guamán Andrade, María José',
  buyerEmail: null,
  isFinalConsumer: false,
} as const;

interface Scene {
  prisma: PrismaClient;
  accounts: PrismaBillingAccountRepository;
  siteId: string;
  patientId: string;
  payerId: string;
  priceListId: string;
  emissionPointId: string;
  serviceId: string;
  userId: string;
  trail: BillingTrail;
}

let scene: Scene;

beforeEach(async () => {
  const prisma = db();
  await seedSpecialties(prisma);
  await seedBilling(prisma);
  const site = await createSite(prisma);
  const patient = await createPatient(prisma);
  const user = await prisma.user.create({
    data: {
      email: `caja${Date.now()}@clinica.ec`,
      passwordHash: 'not-a-real-hash',
      firstName: 'Rosa',
      lastName: 'Cedeño',
    },
  });
  const payer = await prisma.payer.findUniqueOrThrow({
    where: { code: 'PARTICULAR' },
  });
  const asService = prisma as unknown as PrismaService;
  scene = {
    prisma,
    accounts: new PrismaBillingAccountRepository(asService),
    siteId: site.id,
    patientId: patient.id,
    payerId: payer.id,
    priceListId: (
      await prisma.priceList.findFirstOrThrow({ where: { payerId: payer.id } })
    ).id,
    emissionPointId: (
      await prisma.emissionPoint.create({
        data: { siteId: site.id, code: '001', description: 'Caja principal' },
      })
    ).id,
    serviceId: (
      await prisma.service.findUniqueOrThrow({
        where: { code: CONSULTATION },
      })
    ).id,
    userId: user.id,
    trail: { userId: user.id, ip: '10.0.0.7', userAgent: 'vitest' },
  };
});

async function anAccountWithACharge(): Promise<string> {
  const account = await scene.prisma.patientAccount.create({
    data: {
      patientId: scene.patientId,
      siteId: scene.siteId,
      payerId: scene.payerId,
      priceListId: scene.priceListId,
    },
  });
  await scene.accounts.addCharge({
    accountId: account.id,
    serviceId: scene.serviceId,
    encounterId: null,
    // The clinic's today, from the clock: no date is written by hand.
    serviceDate: clinicalDateOf(new Date()),
    quantity: Quantity.ONE,
    createdById: scene.userId,
    origin: 'MANUAL',
    encounterProcedureId: null,
    serviceOrderItemId: null,
    status: 'BILLABLE',
  });
  return account.id;
}

function issueWith(
  accounts: PrismaBillingAccountRepository,
  accountId: string,
) {
  return accounts.issueInvoice({
    accountId,
    siteId: scene.siteId,
    emissionPointId: scene.emissionPointId,
    paymentMethod: '01',
    receiver: RECEIVER,
    issuedById: scene.userId,
    trail: scene.trail,
    payment: undefined,
  });
}

const opened: {
  end?: () => Promise<void>;
  $disconnect?: () => Promise<void>;
}[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) {
    await (handle.end?.() ?? handle.$disconnect?.());
  }
});

/** Another cashier: a transaction holding the emission point's row. */
async function holdTheEmissionPoint(): Promise<Client> {
  const holder = new Client({ connectionString: inject('databaseUrl') });
  await holder.connect();
  opened.push(holder);
  await holder.query('BEGIN');
  await holder.query(
    'SELECT id FROM emission_point WHERE id = $1::uuid FOR UPDATE',
    [scene.emissionPointId],
  );
  return holder;
}

async function problemFrom(call: Promise<unknown>) {
  try {
    await call;
  } catch (error) {
    return extractDatabaseProblem(error);
  }
  throw new Error('the issuance should have failed');
}

async function nothingOfItStayed(accountId: string): Promise<void> {
  expect(await scene.prisma.invoice.count({ where: { accountId } })).toBe(0);
  expect(
    await scene.prisma.chargeItem.count({
      where: { accountId, status: 'BILLABLE' },
    }),
  ).toBe(1);
}

describe('issuing an invoice within its budget (AU-064)', () => {
  it('AU-064: an emission point held past the lock budget answers 503 DATABASE_BUSY and leaves no invoice', async () => {
    const accountId = await anAccountWithACharge();
    const holder = await holdTheEmissionPoint();

    const started = Date.now();
    const problem = await problemFrom(issueWith(scene.accounts, accountId));
    expect(problem).toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_BUSY',
    });
    // The lock budget (3 s), not the request's 15 s.
    expect(Date.now() - started).toBeLessThan(
      DEFAULT_DATABASE_BUDGETS.lockTimeoutMs + 2_000,
    );
    await holder.query('COMMIT');
    await nothingOfItStayed(accountId);

    // Control: the point free, the same issuance goes through.
    await expect(issueWith(scene.accounts, accountId)).resolves.toMatchObject({
      accountId,
    });
  });

  it('AU-064: with the lock budget raised, the statement budget still ends the wait well before the route does, and leaves no invoice', async () => {
    // Prisma's transaction deadline is checked BETWEEN statements: it does not
    // interrupt one that is waiting for a lock (measured: with every database
    // budget at 60 s the issuance waited the 60 s). What bounds the wait is the
    // database — here `statement_timeout`, with `lock_timeout` out of the way.
    const patient = new PrismaClient({
      adapter: createPgAdapter(inject('databaseUrl'), {
        ...DEFAULT_DATABASE_BUDGETS,
        lockTimeoutMs: 60_000,
      }),
    });
    opened.push(patient);
    const accounts = new PrismaBillingAccountRepository(
      patient as unknown as PrismaService,
    );
    const accountId = await anAccountWithACharge();
    const holder = await holdTheEmissionPoint();

    const started = Date.now();
    const problem = await problemFrom(issueWith(accounts, accountId));
    const elapsed = Date.now() - started;
    expect(problem).toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'DATABASE_BUSY',
    });
    // The statement budget (10 s), not the lock's 60 s nor the route's 37 s.
    expect(elapsed).toBeGreaterThanOrEqual(
      DEFAULT_DATABASE_BUDGETS.statementTimeoutMs - 1_000,
    );
    expect(elapsed).toBeLessThan(
      DEFAULT_DATABASE_BUDGETS.statementTimeoutMs + 3_000,
    );
    await holder.query('COMMIT');
    await nothingOfItStayed(accountId);

    await expect(issueWith(accounts, accountId)).resolves.toMatchObject({
      accountId,
    });
  }, 30_000);
});
