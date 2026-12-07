import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../../../shared/config/env.schema';
import {
  newEnvelopeSalt,
  openEnvelopes,
  readMasterPassphrase,
  sealEnvelope,
} from '../../../shared/infrastructure/crypto/master-key-envelope';
import { PractitionerCertificateStoreNotConfiguredError } from '../domain/practitioner-signing.errors';
import type { CertificateVault } from '../domain/practitioner-signing';

/**
 * DOC-135, ADR-019. A practitioner's .p12 sealed with the master key of
 * ADR-004, the one that seals the establishment's certificate for the SRI:
 * one secret to keep and to rotate. Its password is NOT sealed: it is never
 * kept at all (DOC-136).
 */
@Injectable()
export class MasterKeyCertificateVault implements CertificateVault {
  constructor(private readonly config: ConfigService<Env, true>) {}

  async seal(plain: Buffer): Promise<{ sealed: Buffer; salt: Buffer }> {
    const salt = newEnvelopeSalt();
    const sealed = await sealEnvelope(plain, salt, await this.passphrase());
    return { sealed, salt };
  }

  async open(sealed: Buffer, salt: Buffer): Promise<Buffer> {
    const [plain] = await openEnvelopes(
      [sealed],
      salt,
      await this.passphrase(),
    );
    return plain!;
  }

  private async passphrase(): Promise<string> {
    const passphrase = await readMasterPassphrase(
      this.config.get('SRI_CERTIFICATE_MASTER_KEY_FILE', { infer: true }),
    );
    if (passphrase === null) {
      throw new PractitionerCertificateStoreNotConfiguredError();
    }
    return passphrase;
  }
}
