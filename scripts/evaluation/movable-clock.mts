/**
 * movable-clock — SEED TOOLING ONLY (`pnpm db:evaluacion`).
 *
 * The application services stamp their own instants with `new Date()` (a
 * signature's `signed_at`, a payment's `received_at`…) and cannot be handed a
 * past one. To seed months of history THROUGH those services, the seed moves
 * the process clock to the hour of each past visit, runs the visit, and moves
 * on. Twin of `clinica-web/e2e/support/clock-offset.mjs`, with an offset that
 * changes during the run instead of one fixed at start-up.
 *
 * Replaces the global `Date`: `new Date()` and `Date.now()` read real time plus
 * the offset (time still flows); explicit instants, the static methods,
 * `instanceof` and `Date()` without `new` behave as usual.
 */
export interface MovableClock {
  /** From now on, «now» is `instant` and flows from there. */
  moveTo(instant: Date): void;
  /** Back to real time, still installed. */
  reset(): void;
  /** Puts the real `Date` back. */
  uninstall(): void;
}

export function installMovableClock(): MovableClock {
  const RealDate = globalThis.Date;
  let offset = 0;

  class MovedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      // @ts-expect-error -- forwards whatever the real constructor accepts
      else super(...args);
    }

    static override now(): number {
      return RealDate.now() + offset;
    }

    static override [Symbol.hasInstance](value: unknown): boolean {
      return value instanceof RealDate;
    }
  }
  // Called without `new`, Date returns the current time as a string.
  const MovedConstructor = new Proxy(MovedDate, {
    apply: () => new MovedDate().toString(),
  });
  Object.defineProperty(MovedDate.prototype, 'constructor', {
    value: MovedConstructor,
  });
  globalThis.Date = MovedConstructor as DateConstructor;

  return {
    moveTo(instant) {
      offset = instant.getTime() - RealDate.now();
    },
    reset() {
      offset = 0;
    },
    uninstall() {
      offset = 0;
      globalThis.Date = RealDate;
    },
  };
}
