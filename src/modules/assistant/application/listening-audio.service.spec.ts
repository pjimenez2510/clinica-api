import { describe, expect, it } from 'vitest';

import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import { BYTES_PER_MS, type ListeningScope } from '../domain/listening';
import type { AudioErasureReason } from '../domain/listening-audio';

import {
  audioChunkName,
  type AudioChunkRef,
  type ChunkSelection,
  type HeldAudio,
  type ListeningAudioStore,
  type ListeningAudioVault,
  type PendingChunk,
} from './listening-audio.port';
import { ListeningAudioService } from './listening-audio.service';

const HOUR = 60 * 60 * 1_000;

interface Row extends AudioChunkRef {
  storedAt: Date;
  reason: AudioErasureReason | null;
}

interface Trail {
  encounterId: string;
  scope: ListeningScope;
  action: 'STORED' | 'ERASED';
  reason: AudioErasureReason | null;
  audioMs: number;
  actorId: string | null;
}

/** The index in memory, with the semantics of `listening_audio_chunk`. */
class FakeStore implements ListeningAudioStore {
  rows: Row[] = [];
  trail: Trail[] = [];
  attentions = new Map<string, Omit<HeldAudio, 'encounterId'>>();
  private next = 0;

  record(
    chunk: Omit<AudioChunkRef, 'id'>,
    actorId: string | null,
    at: Date,
  ): Promise<AudioChunkRef> {
    const ref = { ...chunk, id: `chunk-${++this.next}` };
    this.rows.push({ ...ref, storedAt: at, reason: null });
    this.trail.push({ encounterId: chunk.encounterId, scope: chunk.scope, action: 'STORED', reason: null, audioMs: chunk.endMs - chunk.startMs, actorId }); // prettier-ignore
    return Promise.resolve(ref);
  }

  between(
    encounterId: string,
    scope: ListeningScope,
    fromMs: number,
    toMs: number,
  ): Promise<AudioChunkRef[]> {
    return Promise.resolve(
      this.rows
        .filter((r) => r.encounterId === encounterId && r.scope === scope)
        .filter((r) => r.reason === null)
        .filter((r) => r.startMs < toMs && r.endMs > fromMs)
        .sort((a, b) => a.startMs - b.startMs)
        .map(refOf),
    );
  }

  mark(selection: ChunkSelection, reason: AudioErasureReason): Promise<void> {
    for (const row of this.rows) {
      if (row.reason !== null) continue;
      if (matches(row, selection)) row.reason = reason;
    }
    return Promise.resolve();
  }

  pending(of?: { encounterId: string; scope: ListeningScope }) {
    return Promise.resolve(
      this.rows
        .filter((r) => r.reason !== null)
        .filter(
          (r) =>
            !of || (r.encounterId === of.encounterId && r.scope === of.scope),
        )
        .map((row) => ({ ...refOf(row), reason: row.reason! })),
    );
  }

  held(): Promise<HeldAudio[]> {
    const ids = [...new Set(this.rows.map((r) => r.encounterId))];
    return Promise.resolve(
      ids.map((encounterId) => ({
        encounterId,
        ...(this.attentions.get(encounterId) ?? {
          patientId: 'patient-1',
          siteId: 'site-1',
          admitsContent: true,
        }),
      })),
    );
  }

  erased(chunks: readonly PendingChunk[], actorId: string | null) {
    for (const chunk of chunks) {
      const at = this.rows.findIndex((r) => r.id === chunk.id);
      if (at < 0) continue;
      this.rows.splice(at, 1);
      this.trail.push({ encounterId: chunk.encounterId, scope: chunk.scope, action: 'ERASED', reason: chunk.reason, audioMs: chunk.endMs - chunk.startMs, actorId }); // prettier-ignore
    }
    return Promise.resolve();
  }
}

function refOf(row: Row): AudioChunkRef {
  const { id, encounterId, scope, startMs, endMs } = row;
  return { id, encounterId, scope, startMs, endMs };
}

function matches(row: Row, selection: ChunkSelection): boolean {
  if ('chunkId' in selection) return row.id === selection.chunkId;
  if ('storedBefore' in selection) return row.storedAt < selection.storedBefore;
  if ('scope' in selection) {
    return (
      row.encounterId === selection.encounterId && row.scope === selection.scope
    );
  }
  return row.encounterId === selection.encounterId;
}

/** The bucket in memory; each call may be told to fail. */
class FakeVault implements ListeningAudioVault {
  objects = new Map<string, Buffer>();
  failPuts = 0;
  failRemoves = 0;
  removeCalls = 0;
  /** A put that waits for the test to let it land. */
  hold: Promise<void> | null = null;

  prepare(): Promise<void> {
    return Promise.resolve();
  }

  async put(name: string, pcm: Buffer): Promise<void> {
    if (this.hold) await this.hold;
    if (this.failPuts > 0) {
      this.failPuts--;
      throw new Error('down');
    }
    this.objects.set(name, pcm);
  }

  get(name: string): Promise<Buffer> {
    const pcm = this.objects.get(name);
    return pcm ? Promise.resolve(pcm) : Promise.reject(new Error('missing'));
  }

  remove(names: readonly string[]): Promise<void> {
    this.removeCalls++;
    if (this.failRemoves > 0) {
      this.failRemoves--;
      return Promise.reject(new Error('down'));
    }
    for (const name of names) this.objects.delete(name);
    return Promise.resolve();
  }
}

function harness(
  options: { authorized?: (patientId: string) => boolean } = {},
) {
  const store = new FakeStore();
  const vault = new FakeVault();
  const clock = { at: 1_000 * HOUR };
  const authorization: RecordingAuthorization = {
    isAuthorized: (patientId) =>
      Promise.resolve(options.authorized?.(patientId) ?? true),
    grant: () => Promise.reject(new Error('not here')),
  };
  const service = new ListeningAudioService(
    vault,
    store,
    () => new Date(clock.at),
    authorization,
  );
  return { service, store, vault, clock };
}

function pcm(ms: number, from = 0): Buffer {
  const out = Buffer.alloc(ms * BYTES_PER_MS);
  for (let i = 0; i < out.length; i++) out[i] = (from * BYTES_PER_MS + i) % 251;
  return out;
}

function chunk(startMs: number, ms = 30_000) {
  return { startMs, endMs: startMs + ms, pcm: pcm(ms, startMs) };
}

const name = (encounterId: string, scope: ListeningScope, startMs: number) =>
  audioChunkName({ encounterId, scope, startMs });

describe('ListeningAudioService', () => {
  describe('keeping (AS-575, AS-580)', () => {
    it('AS-575 AS-580: indexes the chunk, writes it to the bucket and leaves who and how much', async () => {
      const { service, store, vault } = harness();

      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'user-1');

      expect(vault.objects.has(name('enc-1', 'CONSULTATION', 0))).toBe(true);
      expect(store.rows).toHaveLength(1);
      expect(store.trail).toEqual([
        { encounterId: 'enc-1', scope: 'CONSULTATION', action: 'STORED', reason: null, audioMs: 30_000, actorId: 'user-1' }, // prettier-ignore
      ]);
    });

    it('AS-579: a bucket that does not take it leaves no chunk behind, and keeping does not throw', async () => {
      const { service, store, vault } = harness();
      vault.failPuts = 1;

      await expect(
        service.keep('enc-1', 'CONSULTATION', chunk(0), 'user-1'),
      ).resolves.toBeUndefined();

      expect(store.rows).toEqual([]);
      expect(store.trail.map((t) => [t.action, t.reason])).toEqual([
        ['STORED', null],
        ['ERASED', 'store-failed'],
      ]);
    });
  });

  describe('reading [t0, t1) (AS-576)', () => {
    it('AS-576: gives the chunks that overlap, in order, trimmed to the range', async () => {
      const { service } = harness();
      await service.keep('enc-1', 'CONSULTATION', chunk(30_000), 'u');
      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      await service.keep('enc-1', 'PREPARATION', chunk(0), 'u');

      const frames = await service.read(
        'enc-1',
        'CONSULTATION',
        20_000,
        40_000,
      );

      expect(frames.map((f) => f.offsetMs)).toEqual([20_000, 30_000]);
      expect(Buffer.concat(frames.map((f) => f.pcm)).equals(pcm(20_000, 20_000))).toBe(true); // prettier-ignore
    });

    it('AS-576: what waits to be erased is not given', async () => {
      const { service, vault } = harness();
      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      vault.failRemoves = 3;
      await service.erase('enc-1', 'CONSULTATION', 'listening-stopped', 'u');

      expect(await service.read('enc-1', 'CONSULTATION', 0, 30_000)).toEqual(
        [],
      );
    });

    it('AS-576: an object that is not in the bucket fails the reading', async () => {
      const { service, vault } = harness();
      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      vault.objects.clear();

      await expect(
        service.read('enc-1', 'CONSULTATION', 0, 30_000),
      ).rejects.toThrow();
    });
  });

  describe('erasing one listening (AS-577)', () => {
    it('AS-577: removes its objects and rows, and leaves who and why', async () => {
      const { service, store, vault } = harness();
      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      await service.keep('enc-1', 'CONSULTATION', chunk(30_000, 5_000), 'u');

      await service.erase(
        'enc-1',
        'CONSULTATION',
        'listening-stopped',
        'user-2',
      );

      expect(vault.objects.size).toBe(0);
      expect(store.rows).toEqual([]);
      expect(store.trail.filter((t) => t.action === 'ERASED')).toEqual([
        { encounterId: 'enc-1', scope: 'CONSULTATION', action: 'ERASED', reason: 'listening-stopped', audioMs: 30_000, actorId: 'user-2' }, // prettier-ignore
        { encounterId: 'enc-1', scope: 'CONSULTATION', action: 'ERASED', reason: 'listening-stopped', audioMs: 5_000, actorId: 'user-2' }, // prettier-ignore
      ]);
    });

    it('AS-577: the other scope and another attention are not touched', async () => {
      const { service, vault } = harness();
      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      await service.keep('enc-1', 'PREPARATION', chunk(0), 'u');
      await service.keep('enc-2', 'CONSULTATION', chunk(0), 'u');

      await service.erase('enc-1', 'CONSULTATION', 'listening-stopped', 'u');

      expect([...vault.objects.keys()].sort()).toEqual(
        [
          name('enc-1', 'PREPARATION', 0),
          name('enc-2', 'CONSULTATION', 0),
        ].sort(),
      );
    });

    it('AS-577: an erasure waits for the chunk being written, so nothing lands after it', async () => {
      const { service, vault } = harness();
      let land!: () => void;
      vault.hold = new Promise((resolve) => (land = resolve));

      const keeping = service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      const erasing = service.erase('enc-1', 'CONSULTATION', 'authorization-revoked', null); // prettier-ignore
      land();
      await Promise.all([keeping, erasing]);

      expect(vault.objects.size).toBe(0);
    });

    it('AS-579: retries a bucket that fails, and erases when it answers', async () => {
      const { service, store, vault } = harness();
      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      vault.failRemoves = 2;

      await service.erase('enc-1', 'CONSULTATION', 'listening-stopped', 'u');

      expect(vault.removeCalls).toBe(3);
      expect(store.rows).toEqual([]);
    });

    it('AS-579: a bucket that does not answer leaves the chunks pending, and the sweep erases them', async () => {
      const { service, store, vault } = harness();
      await service.keep('enc-1', 'CONSULTATION', chunk(0), 'u');
      vault.failRemoves = 3;

      await service.erase('enc-1', 'CONSULTATION', 'listening-stopped', 'u');

      expect(store.rows.map((r) => r.reason)).toEqual(['listening-stopped']);
      expect(store.trail.some((t) => t.action === 'ERASED')).toBe(false);

      await service.sweep();

      expect(store.rows).toEqual([]);
      expect(vault.objects.size).toBe(0);
      expect(store.trail.at(-1)).toMatchObject({ action: 'ERASED', reason: 'listening-stopped', actorId: null }); // prettier-ignore
    });
  });

  describe('the sweep (AS-578)', () => {
    it('AS-578: erases what was stored more than 24 h ago by the application clock, and not what is younger', async () => {
      const { service, store, clock } = harness();
      await service.keep('enc-old', 'CONSULTATION', chunk(0), 'u');
      clock.at += 23 * HOUR;
      await service.keep('enc-new', 'CONSULTATION', chunk(0), 'u');
      clock.at += 1 * HOUR + 1;

      await service.sweep();

      expect(store.rows.map((r) => r.encounterId)).toEqual(['enc-new']);
      expect(store.trail.at(-1)).toMatchObject({ encounterId: 'enc-old', reason: 'expired' }); // prettier-ignore
    });

    it('AS-578: erases the audio of an attention that no longer admits content', async () => {
      const { service, store } = harness();
      await service.keep('enc-closed', 'CONSULTATION', chunk(0), 'u');
      await service.keep('enc-open', 'CONSULTATION', chunk(0), 'u');
      store.attentions.set('enc-closed', { patientId: 'p', siteId: 's', admitsContent: false }); // prettier-ignore

      await service.sweep();

      expect(store.rows.map((r) => r.encounterId)).toEqual(['enc-open']);
      expect(store.trail.at(-1)).toMatchObject({ reason: 'attention-closed' });
    });

    it('AS-578: erases the audio of a patient without the authorization standing', async () => {
      const { service, store } = harness({
        authorized: (patientId) => patientId !== 'p-revoked',
      });
      await service.keep('enc-revoked', 'PREPARATION', chunk(0), 'u');
      await service.keep('enc-ok', 'PREPARATION', chunk(0), 'u');
      store.attentions.set('enc-revoked', { patientId: 'p-revoked', siteId: 's', admitsContent: true }); // prettier-ignore
      store.attentions.set('enc-ok', { patientId: 'p-ok', siteId: 's', admitsContent: true }); // prettier-ignore

      await service.sweep();

      expect(store.rows.map((r) => r.encounterId)).toEqual(['enc-ok']);
      expect(store.trail.at(-1)).toMatchObject({ reason: 'authorization-revoked' }); // prettier-ignore
    });
  });

  describe('erasing a site now (AS-577 with AS-520, AS-530)', () => {
    it('AS-577: erases the audio of the attentions of the site that no longer admit content, and only those', async () => {
      const { service, store } = harness();
      for (const id of ['closed-here', 'open-here', 'closed-there']) {
        await service.keep(id, 'CONSULTATION', chunk(0), 'u');
      }
      store.attentions.set('closed-here', { patientId: 'p', siteId: 'site-a', admitsContent: false }); // prettier-ignore
      store.attentions.set('open-here', { patientId: 'p', siteId: 'site-a', admitsContent: true }); // prettier-ignore
      store.attentions.set('closed-there', { patientId: 'p', siteId: 'site-b', admitsContent: false }); // prettier-ignore

      await service.eraseSite('site-a', 'admin-1');

      expect(store.rows.map((r) => r.encounterId).sort()).toEqual(['closed-there', 'open-here']); // prettier-ignore
      expect(store.trail.at(-1)).toMatchObject({ encounterId: 'closed-here', reason: 'transcripts-erased', actorId: 'admin-1' }); // prettier-ignore
    });

    it('AS-577: every site, with no site named', async () => {
      const { service, store } = harness();
      for (const id of ['closed-a', 'closed-b']) {
        await service.keep(id, 'CONSULTATION', chunk(0), 'u');
        store.attentions.set(id, { patientId: 'p', siteId: id, admitsContent: false }); // prettier-ignore
      }

      await service.eraseSite(null, 'admin-1');

      expect(store.rows).toEqual([]);
    });
  });
});
