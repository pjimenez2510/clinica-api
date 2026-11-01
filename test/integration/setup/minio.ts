import { S3Client } from '@aws-sdk/client-s3';
import {
  MinioContainer,
  type StartedMinioContainer,
} from '@testcontainers/minio';
import { afterAll, beforeAll } from 'vitest';

/**
 * ADR-014 E1. A real MinIO for the tests of the temporary audio: the same
 * binary docker-compose runs (RELEASE.2025-09-07T16-13-09Z), by digest, so
 * the deletion and the lifecycle rule are MinIO's and not a double's.
 * Started by the files that need it, not by the global setup: the rest of
 * the suite does not pay for it.
 */
const MINIO_IMAGE =
  'minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e';

export interface Minio {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** A raw client, to look at the bucket as the store sees it. */
  raw: S3Client;
}

export function useMinio(): () => Minio {
  let container: StartedMinioContainer | undefined;
  let minio: Minio | undefined;

  beforeAll(async () => {
    container = await new MinioContainer(MINIO_IMAGE).start();
    const endpoint = container.getConnectionUrl();
    minio = {
      endpoint,
      accessKeyId: container.getUsername(),
      secretAccessKey: container.getPassword(),
      raw: new S3Client({
        endpoint,
        region: 'us-east-1',
        forcePathStyle: true,
        credentials: {
          accessKeyId: container.getUsername(),
          secretAccessKey: container.getPassword(),
        },
      }),
    };
  });

  afterAll(async () => {
    minio?.raw.destroy();
    await container?.stop();
  });

  return () => {
    if (!minio) throw new Error('MinIO is not started');
    return minio;
  };
}
