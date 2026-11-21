import { Effect } from "effect";

export class FeedWake {
  #revision = 0;
  readonly #waiters = new Set<() => void>();

  constructor(
    private readonly fallback: Effect.Effect<void> = Effect.sleep("250 millis"),
  ) {}

  get version() {
    return this.#revision;
  }

  get waiting() {
    return this.#waiters.size;
  }

  readonly signal = () => {
    this.#revision++;
    const waiters = [...this.#waiters];
    this.#waiters.clear();
    for (const wake of waiters) wake();
  };

  wait(seen: number) {
    return Effect.raceFirst(
      Effect.callback<void>((resume) => {
        if (seen !== this.#revision) {
          resume(Effect.void);
          return;
        }
        const wake = () => resume(Effect.void);
        this.#waiters.add(wake);
        return Effect.sync(() => {
          this.#waiters.delete(wake);
        });
      }),
      this.fallback,
    );
  }
}
