import { isAbsolute } from "node:path";
import {
  ClientFailure,
  createManagedServer,
  type ManagedServerReport,
} from "@todo/client-core";
import { sanitizeManagedServerDisplayError } from "../src/settings/server-settings-state.ts";
import type {
  ManagedServerBridge,
  ManagedServerBridgeErrorCode,
  ManagedServerBridgeResult,
} from "./bridge.ts";
import { nodeManagedServerPorts } from "./managed-server-ports.ts";

function toBridgeCode(code: string): ManagedServerBridgeErrorCode {
  switch (code) {
    case "real_home_refused":
    case "managed_server_refused":
    case "managed_server_failed":
    case "invalid_args":
      return code;
    default:
      return "managed_server_failed";
  }
}

/** Maps a thrown server-control error to a typed IPC failure with path-free, POSIX-free product copy. */
export function sanitizeManagedServerMessage(error: unknown): string {
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : undefined;
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return sanitizeManagedServerDisplayError(rawMessage, code);
}

export function mapManagedServerError(
  error: unknown,
): Extract<ManagedServerBridgeResult, { readonly ok: false }> {
  if (error instanceof ClientFailure) {
    if (error.code === "real_home_refused") {
      return {
        ok: false,
        code: "real_home_refused",
        message: error.message,
      };
    }
    return {
      ok: false,
      code: toBridgeCode(error.code),
      message: sanitizeManagedServerMessage(error),
    };
  }
  return {
    ok: false,
    code: "managed_server_failed",
    message: sanitizeManagedServerMessage(error),
  };
}

/** Prefers an absolute `HOME` override over `app.getPath("home")` (which reads `NSHomeDirectory()` on macOS) for scratch packaged runs. */
export function resolveManagedServerHome(
  environment: NodeJS.ProcessEnv,
  fallbackHome: string,
): string {
  return environment.HOME && isAbsolute(environment.HOME)
    ? environment.HOME
    : fallbackHome;
}

/** Electron main-process adapter backing the IPC `managedServer` bridge without ever running `launchctl` itself. */
export function createDesktopManagedServer({
  home,
  bundled,
  environment = process.env,
  servicePath,
  label,
}: {
  readonly home: string;
  readonly bundled: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly servicePath?: string;
  readonly label?: string;
}): ManagedServerBridge {
  const server = createManagedServer(
    nodeManagedServerPorts({
      home,
      bundled,
      environment,
      ...(servicePath === undefined ? {} : { servicePath }),
    }),
    label === undefined ? {} : { label },
  );

  async function run(
    action: () => Promise<ManagedServerReport>,
  ): Promise<ManagedServerBridgeResult> {
    try {
      return { ok: true, report: await action() };
    } catch (error) {
      return mapManagedServerError(error);
    }
  }

  return {
    status: () => run(() => server.status()),
    install: (input) => run(() => server.install(input)),
    update: () => run(() => server.update()),
    repair: () => run(() => server.repair()),
    restart: () => run(() => server.restart()),
    uninstall: () => run(() => server.uninstall()),
  };
}
