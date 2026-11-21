import { runtimeFailure } from "./failures.ts";

export function operationLifetime(
  epoch: AbortSignal | undefined,
  caller: AbortSignal | undefined,
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (epoch?.aborted || caller?.aborted) abort();
  else {
    epoch?.addEventListener("abort", abort, { once: true });
    caller?.addEventListener("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    assertCurrent() {
      if (epoch?.aborted)
        throw runtimeFailure(
          "stale_scope",
          "The Todo credential or Profile has changed.",
        );
      if (caller?.aborted)
        throw runtimeFailure("cancelled", "The Todo request was cancelled.");
    },
    close() {
      epoch?.removeEventListener("abort", abort);
      caller?.removeEventListener("abort", abort);
      abort();
    },
  };
}

/** Stop waiting even when a host ignores AbortSignal. */
export function untilAbort<A>(
  result: Promise<A>,
  signal: AbortSignal,
): Promise<A> {
  return new Promise((resolve, reject) => {
    const aborted = () =>
      reject(runtimeFailure("cancelled", "The Todo request was cancelled."));
    const cleanup = () => signal.removeEventListener("abort", aborted);
    if (signal.aborted) aborted();
    else signal.addEventListener("abort", aborted, { once: true });
    void result.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      },
    );
  });
}
