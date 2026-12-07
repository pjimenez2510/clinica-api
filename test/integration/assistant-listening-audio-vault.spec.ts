import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:net';

import {
  GetBucketLifecycleConfigurationCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import { S3ListeningAudioVault } from '../../src/modules/listening/infrastructure/s3-listening-audio.vault';

import { useMinio } from './setup/minio';

/**
 * ADR-014 E1. The bucket of the temporary audio, against a real MinIO: what
 * it holds is not the audio (AS-575), a changed or renamed object is not read
 * (AS-576), deleting removes it and only it (AS-577), and the bucket forgets
 * everything after a day (AS-580).
 */
const minio = useMinio();

function vaultOf(bucket: string, key = randomBytes(32)) {
  const { endpoint, accessKeyId, secretAccessKey } = minio();
  return new S3ListeningAudioVault({
    endpoint,
    region: 'us-east-1',
    accessKeyId,
    secretAccessKey,
    bucket,
    key,
  });
}

function audio(ms: number): Buffer {
  const pcm = Buffer.alloc(ms * 32);
  for (let i = 0; i < pcm.length; i++) pcm[i] = i % 251;
  return pcm;
}

async function rawObject(bucket: string, name: string): Promise<Buffer> {
  const object = await minio().raw.send(
    new GetObjectCommand({ Bucket: bucket, Key: name }),
  );
  return Buffer.from(await object.Body!.transformToByteArray());
}

async function exists(bucket: string, name: string): Promise<boolean> {
  try {
    await minio().raw.send(
      new HeadObjectCommand({ Bucket: bucket, Key: name }),
    );
    return true;
  } catch {
    return false;
  }
}

function aName(scope = 'CONSULTATION', startMs = 0) {
  return `${scope}/${randomUUID()}/${startMs}`;
}

describe('the bucket of the temporary audio (AS-575 to AS-580)', () => {
  it('AS-580: creates its bucket with a rule that forgets every object after a day', async () => {
    const bucket = `audio-${randomUUID()}`;
    const vault = vaultOf(bucket);

    await vault.prepare();
    // Twice is the same: the API starts many times over one bucket.
    await vault.prepare();

    const rule = await minio().raw.send(
      new GetBucketLifecycleConfigurationCommand({ Bucket: bucket }),
    );
    expect(rule.Rules).toHaveLength(1);
    expect(rule.Rules?.[0]).toMatchObject({
      Status: 'Enabled',
      Expiration: { Days: 1 },
    });
  });

  it('AS-575 AS-576: reads back what it wrote, and the bucket holds no audio in the clear', async () => {
    const bucket = `audio-${randomUUID()}`;
    const vault = vaultOf(bucket);
    await vault.prepare();
    const pcm = audio(30_000);
    const name = aName();

    await vault.put(name, pcm);

    expect((await vault.get(name)).equals(pcm)).toBe(true);
    const held = await rawObject(bucket, name);
    const stretch = pcm.subarray(4_096, 4_160);
    // Positive control: the stretch is in the audio.
    expect(pcm.includes(stretch)).toBe(true);
    expect(held.includes(stretch)).toBe(false);
  });

  it('AS-576: an object changed in the bucket is not read', async () => {
    const bucket = `audio-${randomUUID()}`;
    const vault = vaultOf(bucket);
    await vault.prepare();
    const name = aName();
    await vault.put(name, audio(1_000));
    const held = await rawObject(bucket, name);
    held.writeUInt8(held.readUInt8(100) ^ 0x01, 100);

    await minio().raw.send(
      new PutObjectCommand({ Bucket: bucket, Key: name, Body: held }),
    );

    await expect(vault.get(name)).rejects.toThrow();
  });

  it('AS-576: an object copied under another name is not read as that one', async () => {
    const bucket = `audio-${randomUUID()}`;
    const vault = vaultOf(bucket);
    await vault.prepare();
    const name = aName();
    const other = aName();
    await vault.put(name, audio(1_000));

    await minio().raw.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: other,
        Body: await rawObject(bucket, name),
      }),
    );

    await expect(vault.get(other)).rejects.toThrow();
    // Control: under its own name it still reads.
    await expect(vault.get(name)).resolves.toBeInstanceOf(Buffer);
  });

  it('AS-576: another key does not read it', async () => {
    const bucket = `audio-${randomUUID()}`;
    const vault = vaultOf(bucket);
    await vault.prepare();
    const name = aName();
    await vault.put(name, audio(1_000));

    await expect(vaultOf(bucket).get(name)).rejects.toThrow();
  });

  it('AS-577: removes what it is told, and only that', async () => {
    const bucket = `audio-${randomUUID()}`;
    const vault = vaultOf(bucket);
    await vault.prepare();
    const gone = aName();
    const kept = aName('PREPARATION');
    await vault.put(gone, audio(500));
    await vault.put(kept, audio(500));
    // Positive control: both were there.
    expect(await exists(bucket, gone)).toBe(true);
    expect(await exists(bucket, kept)).toBe(true);

    await vault.remove([gone]);

    expect(await exists(bucket, gone)).toBe(false);
    expect(await exists(bucket, kept)).toBe(true);
  });

  it('AS-577: removing what is not there is not an error', async () => {
    const bucket = `audio-${randomUUID()}`;
    const vault = vaultOf(bucket);
    await vault.prepare();

    await expect(vault.remove([aName()])).resolves.toBeUndefined();
  });

  it('AS-579: a bucket that does not answer makes the removal fail', async () => {
    const vault = new S3ListeningAudioVault({
      // Nothing listens on port 9 (discard) in the container network.
      endpoint: 'http://127.0.0.1:9',
      region: 'us-east-1',
      accessKeyId: 'x',
      secretAccessKey: 'y',
      bucket: 'audio',
      key: randomBytes(32),
    });

    await expect(vault.remove([aName()])).rejects.toThrow();
  });

  it('AS-579: a bucket that accepts the connection and never answers fails within its timeout', async () => {
    // Accepts and stays silent, as a MinIO stuck on a full disk.
    const silent: Server = createServer(() => undefined);
    await new Promise<void>((resolve) =>
      silent.listen(0, '127.0.0.1', resolve),
    );
    const { port } = silent.address() as { port: number };
    const vault = new S3ListeningAudioVault({
      endpoint: `http://127.0.0.1:${port}`,
      region: 'us-east-1',
      accessKeyId: 'x',
      secretAccessKey: 'y',
      bucket: 'audio',
      key: randomBytes(32),
      timeouts: { connectionMs: 500, requestMs: 500 },
    });
    try {
      const started = performance.now();
      await expect(vault.put(aName(), audio(100))).rejects.toThrow();
      await expect(vault.remove([aName()])).rejects.toThrow();
      expect(performance.now() - started).toBeLessThan(10_000);
    } finally {
      silent.close();
    }
  });

  it('AS-580: refuses a bucket that keeps versions, where a deletion would leave the audio', async () => {
    const bucket = `audio-${randomUUID()}`;
    // Positive control: a plain bucket is prepared.
    await vaultOf(bucket).prepare();

    await minio().raw.send(
      new PutBucketVersioningCommand({
        Bucket: bucket,
        VersioningConfiguration: { Status: 'Enabled' },
      }),
    );

    await expect(vaultOf(bucket).prepare()).rejects.toThrow(/versions/);
  });
});
