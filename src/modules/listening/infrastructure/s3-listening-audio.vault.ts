import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  GetObjectLockConfigurationCommand,
  HeadBucketCommand,
  PutBucketLifecycleConfigurationCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

import type { ListeningAudioVault } from '../application/listening-audio.port';

import { openAudio, sealAudio } from './listening-audio.sealer';

/** AS-580. Whatever the sweep missed is gone the next day. */
const LIFECYCLE_DAYS = 1;
/** S3 deletes at most this many objects per request. */
const DELETE_BATCH = 1_000;
/**
 * AS-579 (reviews: security M1, code 1, clinical I1). A bucket that accepts
 * the connection and never answers would hold the lane of its listening
 * —and the erasures behind it— for ever: the SDK waits without limit.
 */
const CONNECTION_TIMEOUT_MS = 2_000;
const REQUEST_TIMEOUT_MS = 15_000;

export interface S3ListeningAudioOptions {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** 32 bytes: AES-256-GCM. Never logged. */
  key: Buffer;
  /** How long to wait for the bucket; the defaults outside tests. */
  timeouts?: { connectionMs: number; requestMs: number };
}

/**
 * AS-575 to AS-580. The bucket of the temporary audio, in the self-hosted
 * MinIO (D-336 §1). Each object is sealed here (`listening-audio.sealer`):
 * the store only ever receives ciphertext.
 */
export class S3ListeningAudioVault implements ListeningAudioVault {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly key: Buffer;

  constructor(options: S3ListeningAudioOptions) {
    this.bucket = options.bucket;
    this.key = options.key;
    this.client = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
      // MinIO serves buckets by path, not by subdomain.
      forcePathStyle: true,
      // The retries are the service's (AS-579): one attempt here, or a
      // stop would wait for the SDK's backoff on a store that is down.
      maxAttempts: 1,
      requestHandler: {
        connectionTimeout: options.timeouts?.connectionMs ?? CONNECTION_TIMEOUT_MS, // prettier-ignore
        requestTimeout: options.timeouts?.requestMs ?? REQUEST_TIMEOUT_MS,
        // Without it the timeout only warns, and the request goes on.
        throwOnRequestTimeout: true,
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  /**
   * AS-580. Creates the bucket only when it does not exist —a refusal is not
   * an absence—, and refuses one with versions or locks: there a deletion
   * leaves the ciphertext behind (security review M2).
   */
  async prepare(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      if (!isNotFound(error)) throw error;
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
    const versioning = await this.client.send(
      new GetBucketVersioningCommand({ Bucket: this.bucket }),
    );
    if (versioning.Status !== undefined && versioning.Status !== 'Suspended') {
      throw new Error('listening audio: the bucket keeps versions');
    }
    if (await this.locked()) {
      throw new Error('listening audio: the bucket locks its objects');
    }
    await this.client.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: this.bucket,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: 'listening-audio-one-day',
              Status: 'Enabled',
              Filter: { Prefix: '' },
              Expiration: { Days: LIFECYCLE_DAYS },
            },
          ],
        },
      }),
    );
  }

  private async locked(): Promise<boolean> {
    try {
      const lock = await this.client.send(
        new GetObjectLockConfigurationCommand({ Bucket: this.bucket }),
      );
      return lock.ObjectLockConfiguration?.ObjectLockEnabled === 'Enabled';
    } catch (error) {
      if (errorName(error) === 'ObjectLockConfigurationNotFoundError') {
        return false;
      }
      throw error;
    }
  }

  async put(name: string, pcm: Buffer): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: name,
        Body: sealAudio(this.key, name, pcm),
        ContentType: 'application/octet-stream',
      }),
    );
  }

  async get(name: string): Promise<Buffer> {
    const object = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: name }),
    );
    if (!object.Body) throw new Error('listening audio: empty object');
    const sealed = Buffer.from(await object.Body.transformToByteArray());
    return openAudio(this.key, name, sealed);
  }

  async remove(names: readonly string[]): Promise<void> {
    for (let i = 0; i < names.length; i += DELETE_BATCH) {
      const batch = names.slice(i, i + DELETE_BATCH);
      const answer = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      // An absent object is not an error in S3: what comes back failed.
      if (answer.Errors && answer.Errors.length > 0) {
        throw new Error('listening audio: the bucket refused a deletion');
      }
    }
  }
}

function errorName(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined;
}

function isNotFound(error: unknown): boolean {
  const status = (error as { $metadata?: { httpStatusCode?: number } })
    ?.$metadata?.httpStatusCode;
  return (
    status === 404 ||
    errorName(error) === 'NotFound' ||
    errorName(error) === 'NoSuchBucket'
  );
}
