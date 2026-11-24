import { runtimeFailure } from "../failures.ts";

const cancelled = () =>
  runtimeFailure("cancelled", "The Todo Task query was cancelled.");

export function nextQueryTurn(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(cancelled());
      return;
    }
    let settled = false;
    function abort() {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      reject(cancelled());
    }
    signal.addEventListener("abort", abort, { once: true });
    queueMicrotask(() => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (signal.aborted) reject(cancelled());
      else resolve();
    });
  });
}

function nextMacrotask(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, 0);
    function abort() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(cancelled());
    }
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

export function queryCheckpoint(signal: AbortSignal) {
  let deadline = performance.now() + 5;
  return () => {
    if (signal.aborted) throw cancelled();
    if (performance.now() < deadline) return;
    return nextMacrotask(signal).then(() => {
      deadline = performance.now() + 5;
    });
  };
}
