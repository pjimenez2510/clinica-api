import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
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

export interface S3ListeningAudioOptions {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** 32 bytes: AES-256-GCM. Never logged. */
  key: Buffer;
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
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async prepare(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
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
