import { PendingOperations } from "./pending-operations.ts";
import {
  requireEmptyGroup,
  requireReleasedListener,
} from "./rewrite/process-evidence.ts";
import { isCleanupFailure } from "./scratch.ts";

type Endpoint = {
  readonly serverPid: number;
  readonly port: number;
  assertOwned(): void;
  closeStreams(): void;
};

export type ServerRestart = {
  restartServer(): Promise<{ previousPort: number; port: number }>;
};

/** Publish the replacement only after the old listener is gone and the new server passed its health check. */
export function restartableServer<T extends Endpoint>(
  initial: T,
  options: {
    signal: AbortSignal;
    pending: PendingOperations;
    streams: PendingOperations;
    stop(server: T): Promise<void>;
    start(): Promise<T>;
  },
) {
  let endpoint: T | undefined = initial;
  const restarts = new PendingOperations();
  function current() {
    options.signal.throwIfAborted();
    if (!endpoint)
      throw new Error("No active server during or after a failed restart");
    return endpoint;
  }
  async function replace() {
    const previous = current();
    previous.assertOwned();
    endpoint = undefined;
    previous.closeStreams();
    await options.streams.finish();
    await options.pending.finish();
    await options.stop(previous);
    requireEmptyGroup(previous.serverPid);
    requireReleasedListener(previous.port);
    options.signal.throwIfAborted();
    const next = await options.start();
    if (next.port === previous.port)
      throw new Error("Restart reused the previous port");
    endpoint = next;
    return { previousPort: previous.port, port: next.port };
  }
  return {
    current,
    restartServer: () => restarts.track(replace(), isCleanupFailure),
    finish: () => restarts.finish(),
  };
}
