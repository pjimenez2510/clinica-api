import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  RECORDING_AUTHORIZATION,
  type RecordingAuthorization,
} from '../../../shared/clinical/recording-authorization.port';
import type { AudioFrame, ListeningScope } from '../domain/listening';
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

/** AS-578. Audio older than this goes, whatever else happened (D-336 §7). */
export const AUDIO_KEPT_MS = 24 * 60 * 60 * 1_000;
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
 * One process holds the listenings (D-247 §5), and so the lanes.
 */
@Injectable()
export class ListeningAudioService {
  private readonly logger = new Logger(ListeningAudioService.name);
  private readonly lanes = new Map<string, Promise<unknown>>();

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

  /** AS-580. The bucket and its one-day rule, at start. */
  prepare(): Promise<void> {
    return this.vault.prepare();
  }

  /**
   * AS-575, AS-579. The index first, then the object: never an object
   * without its row. A bucket that does not take it leaves the chunk to be
   * erased; the listening never hears about it.
   */
  keep(
    encounterId: string,
    scope: ListeningScope,
    chunk: AudioChunk,
    actorId: string | null,
  ): Promise<void> {
    return this.inLane({ encounterId, scope }, async () => {
      const { startMs, endMs } = chunk;
      try {
        const ref = await this.store.record(
          { encounterId, scope, startMs, endMs },
          actorId,
          this.now(),
        );
        try {
          await this.vault.put(audioChunkName(ref), chunk.pcm);
        } catch {
          this.warn(
            encounterId,
            'listening-audio-put',
            'a chunk of audio could not be written; it is erased',
          );
          await this.store.mark({ chunkId: ref.id }, 'store-failed', this.now()); // prettier-ignore
          await this.removePending({ encounterId, scope }, null);
        }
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

  /** AS-577. All the audio of one listening. */
  erase(
    encounterId: string,
    scope: ListeningScope,
    reason: AudioErasureReason,
    actorId: string | null,
  ): Promise<void> {
    return this.inLane({ encounterId, scope }, async () => {
      await this.store.mark({ encounterId, scope }, reason, this.now());
      await this.removePending({ encounterId, scope }, actorId);
    });
  }

  /** ADR-014 E2. The definitive transcript is kept: its audio goes. */
  eraseFinal(
    encounterId: string,
    scope: ListeningScope,
    actorId: string | null,
  ): Promise<void> {
    return this.erase(encounterId, scope, 'transcript-final', actorId);
  }

  /**
   * AS-577 with AS-520, AS-521 and AS-530. The audio of the attentions of a
   * site —or every site— that no longer admit content, as the erasure of
   * their transcripts reaches them.
   */
  async eraseSite(siteId: string | null, actorId: string): Promise<void> {
    const at = this.now();
    for (const held of await this.store.held()) {
      if (held.admitsContent) continue;
      if (siteId !== null && held.siteId !== siteId) continue;
      await this.store.mark({ encounterId: held.encounterId }, 'transcripts-erased', at); // prettier-ignore
    }
    await this.removeAllPending(actorId);
  }

  /**
   * AS-578. At start and every hour, by the application's clock: what is
   * older than a day, what belongs to an attention that no longer admits
   * content or to a patient without the authorization standing, and what
   * waited to be erased.
   */
  async sweep(): Promise<void> {
    const at = this.now();
    await this.store.mark(
      { storedBefore: new Date(at.getTime() - AUDIO_KEPT_MS) },
      'expired',
      at,
    );
    const authorized = new Map<string, boolean>();
    for (const held of await this.store.held()) {
      if (!held.admitsContent) {
        await this.store.mark({ encounterId: held.encounterId }, 'attention-closed', at); // prettier-ignore
        continue;
      }
      if (!authorized.has(held.patientId)) {
        authorized.set(held.patientId, await this.authorization.isAuthorized(held.patientId)); // prettier-ignore
      }
      if (!authorized.get(held.patientId)) {
        await this.store.mark({ encounterId: held.encounterId }, 'authorization-revoked', at); // prettier-ignore
      }
    }
    await this.removeAllPending(null);
  }

  /** Every lane settled: the process is going down, or a test looks. */
  async drain(): Promise<void> {
    while (this.lanes.size > 0) {
      await Promise.allSettled([...this.lanes.values()]);
    }
  }

  private async removeAllPending(actorId: string | null): Promise<void> {
    const listenings = new Map<string, Listening>();
    for (const chunk of await this.store.pending()) {
      listenings.set(laneOf(chunk), {
        encounterId: chunk.encounterId,
        scope: chunk.scope,
      });
    }
    for (const listening of listenings.values()) {
      await this.inLane(listening, () =>
        this.removePending(listening, actorId),
      );
    }
  }

  /**
   * AS-577, AS-579. What of this listening waits: from the bucket, asked
   * again when it fails; then the rows and the trail. A bucket that does not
   * answer leaves them pending for the sweep.
   */
  private async removePending(
    listening: Listening,
    actorId: string | null,
  ): Promise<void> {
    const pending = await this.store.pending(listening);
    if (pending.length === 0) return;
    const names = pending.map(audioChunkName);
    for (let attempt = 1; attempt <= REMOVE_ATTEMPTS; attempt++) {
      try {
        await this.vault.remove(names);
        await this.store.erased(pending, actorId, this.now());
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

  /** AS-058. A code and the attention, never audio nor the key. */
  private warn(encounterId: string, code: string, what: string): void {
    this.logger.warn({ encounter_id: encounterId, error_code: code }, what);
  }
}

function laneOf(listening: Listening): string {
  return `${listening.scope}/${listening.encounterId}`;
}
