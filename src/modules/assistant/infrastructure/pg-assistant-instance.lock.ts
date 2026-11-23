import {
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { Client } from 'pg';

import type { AssistantInstanceLock } from '../application/assistant-instance-lock.port';

/** One name for every installation: the lock lives in ITS database. */
export const ASSISTANT_LOCK_NAME = 'clinica:assistant:singleton';

/** How often a process without the lock asks again. */
export const ASSISTANT_LOCK_RETRY_MS = 10_000;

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
  implements AssistantInstanceLock, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PgAssistantInstanceLock.name);
  private state: State = 'unknown';
  private client: Client | null = null;
  private first: Promise<boolean> | null = null;
  private retry: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly waiting: (() => void | Promise<void>)[] = [];

  constructor(
    private readonly databaseUrl: string,
    private readonly retryMs: number = ASSISTANT_LOCK_RETRY_MS,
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

  async onModuleDestroy(): Promise<void> {
    this.closed = true;
    clearTimeout(this.retry);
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

  private lost(client: Client): void {
    if (this.client !== client || this.closed) return;
    this.client = null;
    this.change('unavailable');
    void client.end().catch(() => undefined);
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.closed) return;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.attempt(), this.retryMs);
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
