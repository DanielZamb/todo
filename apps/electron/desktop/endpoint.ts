import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { createLocalClient } from "@todo/client-core";
import type { DesktopEndpoint } from "./bridge.ts";
import { desktopHttpPipe } from "./http-pipe.ts";
import { unixExchange } from "./unix-exchange.ts";

export function desktopTransport(
  databasePath: string,
  scratchPorts?: readonly number[],
) {
  const client = createLocalClient({
    databasePath,
    platform: process.platform === "darwin" ? "macos" : "other",
    exchange: unixExchange,
  });
  let endpoint: DesktopEndpoint | undefined;
  let fileIdentity: string | undefined;
  let previous = Promise.resolve();
  const http = desktopHttpPipe(() => endpoint);
  async function databaseFileIdentity() {
    const metadata = await stat(databasePath, { bigint: true }).catch(
      () => undefined,
    );
    return metadata?.isFile()
      ? `${metadata.dev}:${metadata.ino}:${metadata.birthtimeNs}`
      : undefined;
  }
  return {
    current: () => endpoint,
    http,
    discover: (signal: AbortSignal) => {
      const discovery = previous.then(async () => {
        const before = await databaseFileIdentity();
        const { port } = await client.discover({ signal });
        const after = await databaseFileIdentity();
        signal.throwIfAborted();
        if (scratchPorts && !scratchPorts.includes(port))
          throw new Error("Todo did not discover the owned scratch port.");
        const origin = `http://127.0.0.1:${port}`;
        const verified = before === after ? before : undefined;
        if (
          endpoint?.origin === origin &&
          verified &&
          verified === fileIdentity
        )
          return endpoint;
        const databaseIdentity = verified
          ? ((verified === fileIdentity
              ? endpoint?.databaseIdentity
              : undefined) ?? randomUUID())
          : undefined;
        http.close();
        fileIdentity = verified;
        endpoint = {
          origin,
          pin: randomUUID(),
          ...(databaseIdentity && { databaseIdentity }),
        };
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
