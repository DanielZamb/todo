import { useEffect, useRef, useState } from "react";
import type {
  DesktopBridge,
  ManagedServerBridge,
  ManagedServerBridgeResult,
} from "../../desktop/bridge.ts";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import { ServerSettings } from "./server-settings.tsx";
import {
  defaultServerPort,
  type ServerAction,
  type ServerSettingsState,
  serverInteractions,
  serverSettingsView,
} from "./server-settings-state.ts";

const unavailableResult: ManagedServerBridgeResult = {
  ok: false,
  code: "managed_server_failed",
  message: "Managed server controls are unavailable.",
};

/** Validates loopback port text matching the managed server's port rule before IPC dispatch. */
export function parseServerPortInput(
  value: string,
):
  | { readonly ok: true; readonly port: number }
  | { readonly ok: false; readonly message: string } {
  const trimmed = value.trim();
  if (!/^\d{1,5}$/u.test(trimmed)) {
    return {
      ok: false,
      message: "Choose a port from 0 to 65535, other than 4310 and 14310.",
    };
  }
  const port = Number(trimmed);
  if (
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65535 ||
    port === 4310 ||
    port === 14310
  ) {
    return {
      ok: false,
      message: "Choose a port from 0 to 65535, other than 4310 and 14310.",
    };
  }
  return { ok: true, port };
}

/** Transitions UI state from a typed bridge response without discarding a prior report on transient failure. */
export function applyManagedServerResult(
  previous: ServerSettingsState,
  result: ManagedServerBridgeResult,
): ServerSettingsState {
  if (result.ok) {
    return {
      kind: "report",
      report: result.report,
      busy: null,
      error: null,
      confirmUninstall: false,
    };
  }
  if (result.code === "real_home_refused") {
    return { kind: "real_home" };
  }
  if (previous.kind === "report") {
    return {
      ...previous,
      busy: null,
      error: result.message,
      confirmUninstall: false,
    };
  }
  return { kind: "unavailable", message: result.message };
}

export function createManagedServerController({
  managedServer,
  profiler,
  initialState = { kind: "reading" },
  onChange,
}: {
  readonly managedServer: ManagedServerBridge | undefined;
  readonly profiler?: Pick<ShellProfiler, "startInteraction"> | undefined;
  readonly initialState?: ServerSettingsState;
  readonly onChange: (next: ServerSettingsState) => void;
}) {
  let state: ServerSettingsState = initialState;
  const setState = (next: ServerSettingsState) => {
    state = next;
    onChange(next);
  };

  async function runBridgeAction(
    action: ServerAction,
    call: (bridge: ManagedServerBridge) => Promise<ManagedServerBridgeResult>,
    options: { readonly recordInteraction?: boolean } = {},
  ) {
    const interaction = options.recordInteraction
      ? profiler?.startInteraction(serverInteractions[action])
      : undefined;
    if (state.kind === "report") {
      setState({
        ...state,
        busy: action,
        error: null,
        confirmUninstall: false,
      });
    } else if (state.kind === "unavailable" || state.kind === "reading") {
      setState({ kind: "reading" });
    }
    const result = managedServer
      ? await call(managedServer)
      : unavailableResult;
    setState(applyManagedServerResult(state, result));
    commitLayout(interaction, result.ok ? "completed" : "failed");
    return result;
  }

  return {
    current: () => state,
    refreshInitial: () => runBridgeAction("refresh", (b) => b.status()),
    async act(action: ServerAction, database: string, portText: string) {
      if (action === "uninstall") {
        const interaction = profiler?.startInteraction(
          serverInteractions.uninstall,
        );
        if (state.kind === "report") {
          setState({ ...state, error: null, confirmUninstall: true });
        }
        commitLayout(interaction, "completed");
        return;
      }
      if (action === "install") {
        const parsedPort = parseServerPortInput(portText);
        if (!parsedPort.ok) {
          const interaction = profiler?.startInteraction(
            serverInteractions.install,
          );
          if (state.kind === "report") {
            setState({
              ...state,
              error: parsedPort.message,
              confirmUninstall: false,
            });
          } else {
            setState({ kind: "unavailable", message: parsedPort.message });
          }
          commitLayout(interaction, "failed");
          return;
        }
        await runBridgeAction(
          "install",
          (b) =>
            b.install({ database: database.trim(), port: parsedPort.port }),
          { recordInteraction: true },
        );
        return;
      }
      await runBridgeAction(
        action,
        (b) => {
          switch (action) {
            case "refresh":
              return b.status();
            case "update":
              return b.update();
            case "repair":
              return b.repair();
            case "restart":
              return b.restart();
          }
        },
        { recordInteraction: true },
      );
    },
    confirmUninstall: () =>
      runBridgeAction("uninstall", (b) => b.uninstall(), {
        recordInteraction: true,
      }),
    cancelUninstall() {
      if (state.kind === "report" && state.confirmUninstall) {
        setState({ ...state, confirmUninstall: false });
      }
    },
  };
}

/** Connected "Managed local server" Settings section backed by Electron IPC and I29 profiler instrumentation. */
export function ManagedServerSection({
  bridge,
  profiler,
  connectedOrigin,
}: {
  readonly bridge: Pick<DesktopBridge, "managedServer"> &
    Partial<Pick<DesktopBridge, "endpoint">>;
  readonly profiler?: ShellProfiler | undefined;
  readonly connectedOrigin?: string | undefined;
}) {
  const [state, setState] = useState<ServerSettingsState>({ kind: "reading" });
  const [database, setDatabase] = useState("");
  const [port, setPort] = useState(defaultServerPort);
  const [origin, setOrigin] = useState<string | undefined>(connectedOrigin);
  const controllerRef = useRef<ReturnType<
    typeof createManagedServerController
  > | null>(null);

  if (controllerRef.current === null) {
    controllerRef.current = createManagedServerController({
      managedServer: bridge.managedServer,
      profiler,
      onChange: setState,
    });
  }

  useEffect(() => {
    void controllerRef.current?.refreshInitial();
    if (connectedOrigin !== undefined || !bridge.endpoint) return;
    void Promise.resolve(bridge.endpoint())
      .then((ep) => setOrigin(ep.origin))
      .catch(() => undefined);
  }, [bridge, connectedOrigin]);

  const effectiveOrigin = connectedOrigin ?? origin;
  return (
    <ServerSettings
      view={serverSettingsView(state, { database }, effectiveOrigin)}
      database={database}
      port={port}
      onDatabase={setDatabase}
      onPort={setPort}
      onAction={(action) => {
        void controllerRef.current?.act(action, database, port);
      }}
      onConfirm={() => {
        void controllerRef.current?.confirmUninstall();
      }}
      onCancel={() => controllerRef.current?.cancelUninstall()}
    />
  );
}
