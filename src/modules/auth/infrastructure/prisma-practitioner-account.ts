import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type {
  PractitionerAccount,
  PractitionerIdentityPatch,
} from '../../../shared/contracts/practitioner-account.port';
import type { TransactionScope } from '../../../shared/contracts/transaction-scope';

/**
 * Audit A1 (ADR-011). `auth`'s side of `PractitionerAccount`: the account
 * row is written here, in the transaction `staff` hands in.
 */
@Injectable()
export class PrismaPractitionerAccount implements PractitionerAccount {
  async updateIdentity(
    scope: TransactionScope,
    userId: string,
    patch: PractitionerIdentityPatch,
  ): Promise<void> {
    const tx = scope as unknown as Prisma.TransactionClient;
    await tx.user.update({
      where: { id: userId },
      data: {
        ...(patch.cedula !== undefined ? { cedula: patch.cedula } : {}),
        ...(patch.acessRegistration !== undefined
          ? { acessRegistration: patch.acessRegistration }
          : {}),
        ...(patch.acessExpiresOn !== undefined
          ? { acessExpiresOn: patch.acessExpiresOn }
          : {}),
      },
    });
  }
}
