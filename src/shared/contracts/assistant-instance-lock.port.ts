/**
 * AS-619 (D-361 §6, D-247 §5, D-249 §6). The assistant keeps state in this
 * process — listening tickets, live listenings, the «one reading at a time»
 * latch, the spending reservation — and at boot fails every draft in flight.
 * Two processes doing that over one database break each other, so only the
 * one holding this lock runs the assistant.
 */
export const ASSISTANT_INSTANCE_LOCK = Symbol('ASSISTANT_INSTANCE_LOCK');

export interface AssistantInstanceLock {
  /**
   * The first attempt, memoised: resolves `true` when this process holds the
   * lock. Never rejects — a database that does not answer is «not held», and
   * the lock keeps asking.
   */
  acquire(): Promise<boolean>;
  /** Whether this process holds it right now. Synchronous: read per request. */
  isHeld(): boolean;
  /**
   * Runs `work` now if the lock is held, or the first time it is taken —
   * which is when a process that started second takes over from one that
   * stopped. Once per registration.
   */
  onceHeld(work: () => void | Promise<void>): void;
}
