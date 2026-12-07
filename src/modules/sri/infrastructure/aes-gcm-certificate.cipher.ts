import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../../../shared/config/env.schema';
import {
  newEnvelopeSalt,
  openEnvelopes,
  readMasterPassphrase,
  sealEnvelope,
} from '../../../shared/infrastructure/crypto/master-key-envelope';
import { SigningCertificateStoreNotConfiguredError } from '../domain/sri.errors';
import type { CertificateCipher } from '../domain/signing';

/**
 * SRI-023 to SRI-025, ADR-004 «Custodia». The envelope itself lives in
 * `shared/infrastructure/crypto` (ADR-019: a practitioner's .p12 is sealed
 * with the same master key); this says where the key is for the SRI and what
 * its absence is called here.
 */
@Injectable()
export class AesGcmCertificateCipher implements CertificateCipher {
  constructor(private readonly config: ConfigService<Env, true>) {}

  /** SRI-024. Whether the passphrase file is there and long enough. */
  async ready(): Promise<boolean> {
    return (await this.passphrase().catch(() => null)) !== null;
  }

  newSalt(): Buffer {
    return newEnvelopeSalt();
  }

  async seal(plain: Buffer, salt: Buffer): Promise<Buffer> {
    return sealEnvelope(plain, salt, await this.passphrase());
  }

  /** The .p12 and its password share the salt: ONE derivation opens both. */
  async open(sealed: readonly Buffer[], salt: Buffer): Promise<Buffer[]> {
    return openEnvelopes(sealed, salt, await this.passphrase());
  }

  private async passphrase(): Promise<string> {
    const passphrase = await readMasterPassphrase(
      this.config.get('SRI_CERTIFICATE_MASTER_KEY_FILE', { infer: true }),
    );
    if (passphrase === null)
      throw new SigningCertificateStoreNotConfiguredError();
    return passphrase;
  }
}
