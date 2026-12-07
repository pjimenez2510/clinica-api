import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import { BYTES_PER_MS, type AudioFrame } from '../domain/listening';
import { type ListeningScope } from '../../../shared/listening/transcript';
import {
  trimToRange,
  type AudioChunk,
  type AudioErasureReason,
} from '../domain/listening-audio';

import {
  LISTENING_AUDIO_CLOCK,
  LISTENING_AUDIO_STORE,
  LISTENING_AUDIO_VAULT,
  audioChunkName,
  type ListeningAudio,
  type ListeningAudioClock,
  type ListeningAudioStore,
  type ListeningAudioVault,
} from './listening-audio.port';

/**
 * AS-578 (D-336 §7). Nothing is kept past 24 h: the sweep runs every hour,
 * so it takes what will be older than that before the next one.
 */
export const AUDIO_SWEPT_AFTER_MS = 23 * 60 * 60 * 1_000;
/** AS-579. Times the bucket is asked to remove before the chunks stay pending. */
const REMOVE_ATTEMPTS = 3;

interface Listening {
  encounterId: string;
  scope: ListeningScope;
}

/**
 * AS-575 to AS-580 (ADR-014 E1, D-336 §1). The temporary audio of the
 * listening: kept encrypted in its bucket until the definitive transcript,
 * and erased when the listening stops, the authorization is revoked, the
 * run is discarded, the site's transcripts are erased now, or a day passed.
 *
 * Every operation on one listening runs in its lane, in the order it came:
 * an erasure waits for the chunk being written, so nothing lands after it.
 * One process holds the listenings (D-247 §5), and so the lanes: with two
 * processes a chunk written while the other erases could outlive its row
 * until the bucket's one-day rule.
 */
@Injectable()
export class ListeningAudioService {
  private readonly logger = new Logger(ListeningAudioService.name);
  private readonly lanes = new Map<string, Promise<unknown>>();
  /** Work nobody awaits (the bucket's part of «borrar ahora»), for `drain`. */
  private readonly background = new Set<Promise<unknown>>();
  /**
   * AS-580. Nothing is written until the bucket was prepared with its
   * one-day rule and found without versions nor locks; the sweep retries.
   */
  private ready = false;
  private sweeping: Promise<void> | null = null;

  constructor(
    @Inject(LISTENING_AUDIO_VAULT) private readonly vault: ListeningAudioVault,
    @Inject(LISTENING_AUDIO_STORE) private readonly store: ListeningAudioStore,
    @Inject(LISTENING_AUDIO_CLOCK) private readonly now: ListeningAudioClock,
    @Inject(RECORDING_AUTHORIZATION)
    private readonly authorization: RecordingAuthorization,
  ) {}

  /** AS-575, AS-577. The audio as one listening sees it. */
  of(scope: ListeningScope): ListeningAudio {
    return {
      keep: (encounterId, chunk, actorId) => {
        void this.keep(encounterId, scope, chunk, actorId);
      },
      erase: (encounterId, reason, actorId) => {
        this.erase(encounterId, scope, reason, actorId).catch(() => {
          this.warn(
            encounterId,
            'listening-audio-erase',
            'audio could not be marked for erasure',
          );
        });
      },
      settled: () => this.drain(),
    };
  }

  /**
   * AS-580. The bucket and its one-day rule. Until it is ready nothing is
   * written: a chunk the bucket cannot keep, or could keep for ever, is
   * better not kept.
   */
  async prepare(): Promise<void> {
    await this.vault.prepare();
    this.ready = true;
  }

  /**
   * AS-575, AS-579, AS-580. The index first, then the object, then the
   * trail: never an object without its row, and `STORED` only for what the
   * bucket took. What a restart resends over audio already kept is trimmed
   * off. A bucket that does not take it leaves the chunk to be erased; the
   * listening never hears about it.
   */
  keep(
    encounterId: string,
    scope: ListeningScope,
    chunk: AudioChunk,
    actorId: string | null,
  ): Promise<void> {
    return this.inLane({ encounterId, scope }, async () => {
      if (!this.ready) {
        this.warn(
          encounterId,
          'listening-audio-not-ready',
          'the bucket is not ready; a chunk of audio was not kept',
        );
        return;
      }
      try {
        const fresh = await this.unkept(encounterId, scope, chunk);
        if (!fresh) return;
        const ref = await this.store.record(
          { encounterId, scope, startMs: fresh.startMs, endMs: fresh.endMs },
          this.now(),
        );
        try {
          await this.vault.put(audioChunkName(ref), fresh.pcm);
        } catch {
          this.warn(
            encounterId,
            'listening-audio-put',
            'a chunk of audio could not be written; it is erased',
          );
          await this.store.mark({ chunkId: ref.id }, 'store-failed', this.now(), null); // prettier-ignore
          await this.removePending({ encounterId, scope });
          return;
        }
        await this.store.stored(ref, actorId, this.now());
      } catch {
        this.warn(
          encounterId,
          'listening-audio-keep',
          'a chunk of audio could not be kept',
        );
      }
    });
  }

  /** AS-576. The audio of `[fromMs, toMs)`, for the definitive pass. */
  read(
    encounterId: string,
    scope: ListeningScope,
    fromMs: number,
    toMs: number,
  ): Promise<AudioFrame[]> {
    return this.inLane({ encounterId, scope }, async () => {
      const refs = await this.store.between(encounterId, scope, fromMs, toMs);
      const frames: AudioFrame[] = [];
      for (const ref of refs) {
        const pcm = await this.vault.get(audioChunkName(ref));
        const frame = trimToRange({ ...ref, pcm }, fromMs, toMs);
        if (frame) frames.push(frame);
      }
      return frames;
    });
  }

  /** AS-577. All the audio of one listening, as `actorId` asked. */
  erase(
    encounterId: string,
    scope: ListeningScope,
    reason: AudioErasureReason,
    actorId: string | null,
  ): Promise<void> {
    return this.inLane({ encounterId, scope }, async () => {
      await this.store.mark({ encounterId, scope }, reason, this.now(), actorId); // prettier-ignore
      await this.removePending({ encounterId, scope });
    });
  }

  /**
   * AS-583. The words of the definitive transcript are kept up to `upToMs`:
   * the audio they came from goes, and what was heard after it —a run begun
   * meanwhile— stays for its own pass.
   */
  eraseFinal(
    encounterId: string,
    scope: ListeningScope,
    upToMs: number,
    actorId: string | null,
  ): Promise<void> {
    return this.inLane({ encounterId, scope }, async () => {
      await this.store.mark({ encounterId, scope, upToMs }, 'transcript-final', this.now(), actorId); // prettier-ignore
      await this.removePending({ encounterId, scope });
    });
  }

  /**
   * AS-577 with AS-520, AS-521 and AS-530. Marks the audio of the
   * attentions of a site —or every site— that no longer admit content, as
   * the erasure of their transcripts reaches them, and answers: the bucket
   * is asked afterwards, and what it does not take the sweep finishes.
   */
  async eraseSite(siteId: string | null, actorId: string): Promise<void> {
    const reached = (await this.store.held())
      .filter((held) => !held.admitsContent)
      .filter((held) => siteId === null || held.siteId === siteId)
      .map((held) => held.encounterId);
    if (reached.length === 0) return;
    await this.store.mark({ encounterIds: reached }, 'transcripts-erased', this.now(), actorId); // prettier-ignore
    this.inBackground(this.removeAllPending());
  }

  /**
   * AS-578. At start and every hour, by the application's clock: what would
   * pass 24 h before the next sweep, what belongs to an attention that no
   * longer admits content or to a patient without the authorization
   * standing, and what waited to be erased. One at a time; an attention
   * that cannot be judged does not keep the others from being erased.
   */
  sweep(): Promise<void> {
    this.sweeping ??= this.sweepOnce().finally(() => {
      this.sweeping = null;
    });
    return this.sweeping;
  }

  /** Every lane and background work settled: going down, or a test looks. */
  async drain(): Promise<void> {
    while (this.lanes.size > 0 || this.background.size > 0) {
      await Promise.allSettled([...this.lanes.values(), ...this.background]);
    }
  }

  private async sweepOnce(): Promise<void> {
    try {
      if (!this.ready) await this.prepare();
    } catch {
      this.warn(
        null,
        'listening-audio-bucket',
        'the bucket of the temporary audio is not ready',
      );
    }
    try {
      const at = this.now();
      await this.store.mark(
        { storedBefore: new Date(at.getTime() - AUDIO_SWEPT_AFTER_MS) },
        'expired',
        at,
        null,
      );
      const closed: string[] = [];
      const revoked: string[] = [];
      const authorized = new Map<string, boolean>();
      for (const held of await this.store.held()) {
        if (!held.admitsContent) {
          closed.push(held.encounterId);
          continue;
        }
        try {
          if (!authorized.has(held.patientId)) {
            authorized.set(held.patientId, await this.authorization.isAuthorized(held.patientId)); // prettier-ignore
          }
          if (!authorized.get(held.patientId)) revoked.push(held.encounterId);
        } catch {
          this.warn(
            held.encounterId,
            'listening-audio-authorization',
            'the authorization could not be read; the next sweep asks again',
          );
        }
      }
      if (closed.length > 0) await this.store.mark({ encounterIds: closed }, 'attention-closed', at, null); // prettier-ignore
      if (revoked.length > 0) await this.store.mark({ encounterIds: revoked }, 'authorization-revoked', at, null); // prettier-ignore
    } finally {
      await this.removeAllPending();
    }
  }

  /**
   * AS-575 (clinical review M5). The part of a chunk not kept yet: after a
   * restart the screen resends from the clock written down, which may be
   * before the end of the last chunk kept.
   */
  private async unkept(
    encounterId: string,
    scope: ListeningScope,
    chunk: AudioChunk,
  ): Promise<AudioChunk | null> {
    const upTo = await this.store.keptUpTo(encounterId, scope, chunk.startMs, chunk.endMs); // prettier-ignore
    if (upTo === null || upTo <= chunk.startMs) return chunk;
    if (upTo >= chunk.endMs) return null;
    return {
      startMs: upTo,
      endMs: chunk.endMs,
      pcm: chunk.pcm.subarray((upTo - chunk.startMs) * BYTES_PER_MS),
    };
  }

  private async removeAllPending(): Promise<void> {
    const listenings = new Map<string, Listening>();
    for (const chunk of await this.store.pending()) {
      listenings.set(laneOf(chunk), {
        encounterId: chunk.encounterId,
        scope: chunk.scope,
      });
    }
    for (const listening of listenings.values()) {
      await this.inLane(listening, () => this.removePending(listening));
    }
  }

  /**
   * AS-577, AS-579, AS-580. What of this listening waits: from the bucket,
   * asked again when it fails; then the rows and the trail, each by whoever
   * asked for it. A bucket that does not answer leaves them pending for the
   * sweep.
   */
  private async removePending(listening: Listening): Promise<void> {
    const pending = await this.store.pending(listening);
    if (pending.length === 0) return;
    const names = pending.map(audioChunkName);
    for (let attempt = 1; attempt <= REMOVE_ATTEMPTS; attempt++) {
      try {
        await this.vault.remove(names);
        await this.store.erased(pending, this.now());
        return;
      } catch {
        // Asked again: the bucket may be restarting.
      }
    }
    this.warn(
      listening.encounterId,
      'listening-audio-erase',
      'audio could not be erased; it stays pending for the sweep',
    );
  }

  private inLane<T>(listening: Listening, work: () => Promise<T>): Promise<T> {
    const lane = laneOf(listening);
    const previous = this.lanes.get(lane) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.lanes.set(lane, next);
    void next
      .catch(() => undefined)
      .finally(() => {
        if (this.lanes.get(lane) === next) this.lanes.delete(lane);
      });
    return next;
  }

  private inBackground(work: Promise<unknown>): void {
    const tracked = work
      .catch(() => {
        this.warn(
          null,
          'listening-audio-erase',
          'audio could not be erased now; the sweep finishes it',
        );
      })
      .finally(() => this.background.delete(tracked));
    this.background.add(tracked);
  }

  /** AS-058. A code and the attention, never audio nor the key. */
  private warn(encounterId: string | null, code: string, what: string): void {
    this.logger.warn({ encounter_id: encounterId, error_code: code }, what);
  }
}

function laneOf(listening: Listening): string {
  return `${listening.scope}/${listening.encounterId}`;
}
