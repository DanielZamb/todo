import { throwFailures } from "./cleanup-error.mjs";

export class PendingOperations {
  readonly #pending = new Set<Promise<unknown>>();
  readonly #failures = new Set<unknown>();

  track<A>(operation: Promise<A>, keepFailure: (error: unknown) => boolean) {
    this.#pending.add(operation);
    void operation.then(
      () => this.#pending.delete(operation),
      (error: unknown) => {
        if (keepFailure(error)) this.#failures.add(error);
        this.#pending.delete(operation);
      },
    );
    return operation;
  }

  async finish() {
    await Promise.allSettled(this.#pending);
    const failures = [...this.#failures];
    this.#failures.clear();
    throwFailures(failures);
  }
}
