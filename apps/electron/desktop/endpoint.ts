import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import {
  answeredInTime,
  ClientFailure,
  createLocalClient,
  type SocketExchange,
} from "@todo/client-core";
import type {
  DesktopEndpoint,
  ProvisioningInitInput,
  ProvisioningInitResult,
  ProvisioningResetInput,
  ProvisioningResetResult,
} from "./bridge.ts";
import { desktopHttpPipe } from "./http-pipe.ts";
import { sendDesktopHttp } from "./http-send.ts";
import {
  MAX_ACCOUNT_PASSWORD_BYTES,
  type MacPasswordVerifier,
  verifyMacPassword,
} from "./macos-password.ts";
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

export function mapResetPassphraseFailure(
  error: unknown,
): Extract<ProvisioningResetResult, { readonly ok: false }> {
  if (error instanceof ClientFailure) {
    if (error.code === "server_required") {
      return {
        ok: false,
        code: "server_required",
        message: "Could not reach the local Todo server.",
      };
    }
    if (error.code === "write_outcome_unknown") {
      return {
        ok: false,
        code: "write_outcome_unknown",
        message:
          "The server may have reset the passphrase. Try signing in with the new passphrase before retrying.",
      };
    }
    if (error.code === "auth_required") {
      return {
        ok: false,
        code: "owner_missing",
        message:
          "No Owner passphrase is set for this database yet. Use First run setup to create one.",
      };
    }
    if (
      error.code === "runtime" &&
      /another todo provisioning request|in progress|busy/iu.test(error.message)
    ) {
      return {
        ok: false,
        code: "busy",
        message:
          "Another provisioning request is in progress. Try again in a moment.",
      };
    }
    if (error.code === "invalid_args") {
      return {
        ok: false,
        code: "invalid_passphrase",
        message: "Owner passphrase must be between 12 and 1,024 characters.",
      };
    }
  }
  return {
    ok: false,
    code: "failed",
    message: "Could not reset Owner passphrase.",
  };
}

export interface DesktopTransportOptions {
  readonly exchange?: SocketExchange;
  readonly verifyMacPassword?: MacPasswordVerifier;
}

export function desktopTransport(
  databasePath: string,
  scratchPorts?: readonly number[],
  options?: DesktopTransportOptions,
) {
  const client = createLocalClient({
    databasePath,
    platform: process.platform === "darwin" ? "macos" : "other",
    exchange: options?.exchange ?? unixExchange,
  });
  const verifyPassword = options?.verifyMacPassword ?? verifyMacPassword;
  const canVerify =
    options?.verifyMacPassword !== undefined || process.platform === "darwin";
  let endpoint: DesktopEndpoint | undefined;
  let fileIdentity: string | undefined;
  let previous = Promise.resolve();
  // A server that accepts a request and never answers would keep one of the few places for requests.
  const http = desktopHttpPipe(
    () => endpoint,
    (url, options) =>
      answeredInTime(
        { method: options.method, url: url.href, signal: options.signal },
        options.body?.byteLength ?? 0,
        (signal) => sendDesktopHttp(url, { ...options, signal }),
      ),
  );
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
    async resetPassphrase(
      input: ProvisioningResetInput,
      signal: AbortSignal,
    ): Promise<ProvisioningResetResult> {
      if (!canVerify)
        return {
          ok: false,
          code: "failed",
          message:
            "Todo checks the macOS login password for this, so it works only on macOS.",
        };
      const { accountPassword, newPassphrase } = input;
      if (
        accountPassword.length === 0 ||
        accountPassword.includes("\n") ||
        accountPassword.includes("\0") ||
        Buffer.byteLength(accountPassword, "utf8") > MAX_ACCOUNT_PASSWORD_BYTES
      ) {
        return {
          ok: false,
          code: "invalid_request",
          message: "Enter a valid macOS login password.",
        };
      }
      if (
        newPassphrase.includes("\0") ||
        newPassphrase.length < 12 ||
        newPassphrase.length > 1024
      ) {
        return {
          ok: false,
          code: "invalid_passphrase",
          message: "Owner passphrase must be between 12 and 1,024 characters.",
        };
      }
      if (signal.aborted) {
        return {
          ok: false,
          code: "failed",
          message: "Passphrase reset was cancelled.",
        };
      }
      let verified = false;
      try {
        verified = await verifyPassword(accountPassword, signal);
      } catch {
        return {
          ok: false,
          code: "failed",
          message: "Could not verify macOS login password.",
        };
      }
      if (signal.aborted) {
        return {
          ok: false,
          code: "failed",
          message: "Passphrase reset was cancelled.",
        };
      }
      if (!verified) {
        return {
          ok: false,
          code: "auth_failed",
          message: "macOS did not accept that login password for this account.",
        };
      }
      try {
        const reply = await client.resetPassphrase(
          { passphrase: newPassphrase },
          { signal },
        );
        return {
          ok: true,
          sessionsRevoked: reply.sessions_revoked,
        };
      } catch (error) {
        return mapResetPassphraseFailure(error);
      }
    },
  };
}

export type DesktopTransport = ReturnType<typeof desktopTransport>;
