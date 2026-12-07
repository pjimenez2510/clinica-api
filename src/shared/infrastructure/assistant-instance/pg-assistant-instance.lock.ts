import {
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { Client } from 'pg';

import type { AssistantInstanceLock } from '../../contracts/assistant-instance-lock.port';

/** One name for every installation: the lock lives in ITS database. */
export const ASSISTANT_LOCK_NAME = 'clinica:assistant:singleton';

/** How often a process without the lock asks again. */
export const ASSISTANT_LOCK_RETRY_MS = 10_000;

/**
 * How often the holder asks its own connection whether the lock is still
 * granted. A connection cut silently (a network drop the client never heard
 * of) would otherwise leave this process believing it holds a lock the
 * server already released — and a second instance would take it and fail the
 * drafts this one is writing.
 */
export const ASSISTANT_LOCK_CHECK_MS = 15_000;

type State = 'unknown' | 'held' | 'elsewhere' | 'unavailable';

/**
 * AS-619. A session-level advisory lock on a connection of its OWN, kept open
 * while the process lives: a lock taken through the pool would sit on
 * whichever connection ran it, and the pool closes idle connections — the
 * lock would go with it, silently.
 *
 * The process without the lock still starts: agenda, cash and the chart do
 * not depend on the assistant, and a script that boots the application
 * against the same database must not collide with the running API. It asks
 * again every ten seconds, so the one started second takes over when the
 * first one stops. A holder whose connection drops stops serving the
 * assistant until it has the lock again.
 */
export class PgAssistantInstanceLock
  implements AssistantInstanceLock, OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(PgAssistantInstanceLock.name);
  private state: State = 'unknown';
  private client: Client | null = null;
  private first: Promise<boolean> | null = null;
  private retry: NodeJS.Timeout | undefined;
  private check: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly waiting: (() => void | Promise<void>)[] = [];

  constructor(
    private readonly databaseUrl: string,
    private readonly retryMs: number = ASSISTANT_LOCK_RETRY_MS,
    private readonly checkMs: number = ASSISTANT_LOCK_CHECK_MS,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.acquire();
  }

  acquire(): Promise<boolean> {
    this.first ??= this.attempt();
    return this.first;
  }

  isHeld(): boolean {
    return this.state === 'held';
  }

  onceHeld(work: () => void | Promise<void>): void {
    if (this.isHeld()) void this.run(work);
    else this.waiting.push(work);
  }

  /**
   * At APPLICATION shutdown, after Nest closed the HTTP server — not at module
   * destroy, which comes first: released then, a replacement started alongside
   * would take the lock and fail the drafts this one is still finishing, and
   * the requests still in flight here would get a 503.
   */
  async onApplicationShutdown(): Promise<void> {
    this.closed = true;
    clearTimeout(this.retry);
    clearInterval(this.check);
    const client = this.client;
    this.client = null;
    this.state = 'unknown';
    // Closing the session releases the lock: no unlock round trip needed.
    await client?.end().catch(() => undefined);
  }

  private async attempt(): Promise<boolean> {
    const client = new Client({
      connectionString: this.databaseUrl,
      connectionTimeoutMillis: 5_000,
      // The kernel notices a dead peer in seconds rather than hours.
      keepAlive: true,
      // The lock call never waits — `pg_try_` — but the connection carries
      // the same statement budget as every other one (AU-062).
      options: '-c statement_timeout=5000',
    });
    // An unheard `error` on a pg client crashes the process.
    client.on('error', () => this.lost(client));
    try {
      await client.connect();
      const { rows } = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
        [ASSISTANT_LOCK_NAME],
      );
      if (this.closed) {
        await client.end().catch(() => undefined);
        return false;
      }
      if (rows[0]?.locked === true) {
        this.client = client;
        client.on('end', () => this.lost(client));
        this.change('held');
        this.check = setInterval(
          () => void this.stillHeld(client),
          this.checkMs,
        );
        this.check.unref();
        for (const work of this.waiting.splice(0)) void this.run(work);
        return true;
      }
      await client.end().catch(() => undefined);
      this.change('elsewhere');
    } catch {
      await client.end().catch(() => undefined);
      this.change('unavailable');
    }
    this.scheduleRetry();
    return false;
  }

  /** The server still lists this session as holding the lock, or it is lost. */
  private async stillHeld(client: Client): Promise<void> {
    try {
      const { rows } = await client.query(
        `SELECT 1 FROM pg_locks
          WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted`,
      );
      if (rows.length === 0) this.lost(client);
    } catch {
      this.lost(client);
    }
  }

  private lost(client: Client): void {
    if (this.client !== client || this.closed) return;
    this.client = null;
    clearInterval(this.check);
    this.change('unavailable');
    void client.end().catch(() => undefined);
    // At once the first time: a database that restarted is usually back, and
    // every second without the lock is a second of 503 on the assistant.
    this.scheduleRetry(0);
  }

  private scheduleRetry(delayMs: number = this.retryMs): void {
    if (this.closed) return;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.attempt(), delayMs);
    this.retry.unref();
  }

  /** Said once per change, not once per retry. */
  private change(next: State): void {
    if (this.state === next) return;
    const previous = this.state;
    this.state = next;
    if (next === 'held') {
      if (previous !== 'unknown') {
        this.logger.warn(
          { error_code: 'ASSISTANT_SINGLETON_TAKEN' },
          'this instance now holds the assistant lock and runs the assistant',
        );
      }
      return;
    }
    if (next === 'elsewhere') {
      this.logger.warn(
        { error_code: 'ASSISTANT_SINGLETON_HELD_ELSEWHERE' },
        'another API instance runs the assistant on this database: this one starts without it',
      );
      return;
    }
    this.logger.error(
      { error_code: 'ASSISTANT_SINGLETON_UNAVAILABLE' },
      'the assistant lock could not be held: the assistant is off in this instance until it is',
    );
  }

  private async run(work: () => void | Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.warn(
        { error_code: error instanceof Error ? error.name : 'unknown' },
        'work started with the assistant lock failed',
      );
    }
  }
}
