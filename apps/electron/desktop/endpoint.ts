import { createLocalClient } from "@todo/client-core";
import { unixExchange } from "./unix-exchange.ts";

export function desktopEndpoint(databasePath: string, scratchPort?: number) {
  const client = createLocalClient({
    databasePath,
    platform: process.platform === "darwin" ? "macos" : "other",
    exchange: unixExchange,
  });
  let origin: string | undefined;
  let discovering: Promise<string> | undefined;
  return {
    current: () => origin,
    discover: (signal: AbortSignal) => {
      if (origin) return Promise.resolve(origin);
      discovering ??= client
        .discover({ signal })
        .then(({ port }) => {
          if (scratchPort !== undefined && port !== scratchPort)
            throw new Error("Todo did not discover the owned scratch port.");
          origin = `http://127.0.0.1:${port}`;
          return origin;
        })
        .finally(() => {
          discovering = undefined;
        });
      return discovering;
    },
  };
}
