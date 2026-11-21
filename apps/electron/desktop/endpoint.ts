import { randomUUID } from "node:crypto";
import { createLocalClient } from "@todo/client-core";
import type { DesktopEndpoint } from "./bridge.ts";
import { desktopHttpPipe } from "./http-pipe.ts";
import { unixExchange } from "./unix-exchange.ts";

export function desktopTransport(databasePath: string, scratchPort?: number) {
  const client = createLocalClient({
    databasePath,
    platform: process.platform === "darwin" ? "macos" : "other",
    exchange: unixExchange,
  });
  let endpoint: DesktopEndpoint | undefined;
  let previous = Promise.resolve();
  const http = desktopHttpPipe(() => endpoint);
  return {
    current: () => endpoint,
    http,
    discover: (signal: AbortSignal) => {
      const discovery = previous.then(async () => {
        const { port } = await client.discover({ signal });
        signal.throwIfAborted();
        if (scratchPort !== undefined && port !== scratchPort)
          throw new Error("Todo did not discover the owned scratch port.");
        const origin = `http://127.0.0.1:${port}`;
        if (endpoint?.origin === origin) return endpoint;
        http.close();
        endpoint = { origin, pin: randomUUID() };
        return endpoint;
      });
      previous = discovery.then(
        () => {},
        () => {},
      );
      return discovery;
    },
  };
}
