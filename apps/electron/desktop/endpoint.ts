import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { ClientFailure, createLocalClient } from "@todo/client-core";
import type {
  DesktopEndpoint,
  ProvisioningInitInput,
  ProvisioningInitResult,
} from "./bridge.ts";
import { desktopHttpPipe } from "./http-pipe.ts";
import { unixExchange } from "./unix-exchange.ts";

export function mapProvisioningFailure(
  error: unknown,
  withPassphrase: boolean,
): Extract<ProvisioningInitResult, { readonly ok: false }> {
  if (error instanceof ClientFailure) {
    if (error.code === "server_required") {
      return {
        ok: false,
        code: "server_required",
        message: "Could not reach the local Todo server.",
      };
    }
    if (error.code === "invalid_args") {
      return {
        ok: false,
        code: "invalid_profile",
        message: error.message,
      };
    }
    if (error.code === "auth_required") {
      return {
        ok: false,
        code: "auth_rejected",
        message: withPassphrase
          ? "Owner setup was refused. An Owner passphrase may already be set, or the passphrase is invalid."
          : "Initialize an Owner passphrase before creating additional Profiles.",
      };
    }
  }
  return {
    ok: false,
    code: "failed",
    message: "Could not initialize Profile.",
  };
}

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
    async initialize(
      input: ProvisioningInitInput,
      signal: AbortSignal,
    ): Promise<ProvisioningInitResult> {
      const profile = input.profile.trim();
      if (profile.length === 0 || profile.length > 200) {
        return {
          ok: false,
          code: "invalid_profile",
          message:
            profile.length === 0
              ? "Enter a Profile name."
              : "Profile names must be at most 200 characters.",
        };
      }
      const passphrase = input.passphrase;
      if (
        passphrase !== undefined &&
        (passphrase.length < 12 || passphrase.length > 1024)
      ) {
        return {
          ok: false,
          code: "invalid_passphrase",
          message: "Owner passphrase must be between 12 and 1,024 characters.",
        };
      }
      try {
        await client.initialize(
          {
            profile,
            ...(passphrase === undefined ? {} : { passphrase }),
          },
          { signal },
        );
        return {
          ok: true,
          profileName: profile,
          ownerInitialized: passphrase !== undefined,
        };
      } catch (error) {
        return mapProvisioningFailure(error, passphrase !== undefined);
      }
    },
  };
}
