import {
  ClientFailure,
  createManagedServer,
  type ManagedServerReport,
} from "@todo/client-core";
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

export function mapManagedServerError(
  error: unknown,
): Extract<ManagedServerBridgeResult, { readonly ok: false }> {
  if (error instanceof ClientFailure) {
    return {
      ok: false,
      code: toBridgeCode(error.code),
      message: error.message,
    };
  }
  return {
    ok: false,
    code: "managed_server_failed",
    message:
      error instanceof Error && error.message.length > 0
        ? error.message
        : "Managed server operation failed.",
  };
}

/** Prefers an absolute `HOME` override over `app.getPath("home")` (which reads `NSHomeDirectory()` on macOS) for scratch packaged runs. */
export function resolveManagedServerHome(
  environment: NodeJS.ProcessEnv,
  fallbackHome: string,
): string {
  return environment.HOME?.startsWith("/") ? environment.HOME : fallbackHome;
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
