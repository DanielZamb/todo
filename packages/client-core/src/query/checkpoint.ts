import { runtimeFailure } from "../failures.ts";

export function nextQueryTurn(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, 0);
    function abort() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(runtimeFailure("cancelled", "The Todo Task query was cancelled."));
    }
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

export function queryCheckpoint(signal: AbortSignal) {
  let deadline = performance.now() + 5;
  return () => {
    if (signal.aborted)
      throw runtimeFailure("cancelled", "The Todo Task query was cancelled.");
    if (performance.now() < deadline) return;
    return nextQueryTurn(signal).then(() => {
      deadline = performance.now() + 5;
    });
  };
}
