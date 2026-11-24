import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  DesktopBridge,
  ManagedServerBridge,
  ManagedServerBridgeResult,
} from "../../desktop/bridge.ts";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { ServerSettings } from "./server-settings.tsx";
import {
  defaultServerPort,
  type ServerAction,
  type ServerSettingsState,
  sanitizeManagedServerDisplayError,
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
  const safeMessage = sanitizeManagedServerDisplayError(
    result.message,
    result.code,
  );
  if (previous.kind === "report") {
    return {
      ...previous,
      busy: null,
      error: safeMessage,
      confirmUninstall: false,
    };
  }
  return { kind: "unavailable", message: safeMessage };
}

type PendingReceipt = {
  readonly interaction: ShellInteraction;
  readonly outcome: "completed" | "failed";
};

export function createManagedServerController({
  managedServer,
  profiler,
  initialState = { kind: "reading" },
  onChange,
  onReceipt,
}: {
  readonly managedServer: ManagedServerBridge | undefined;
  readonly profiler?: Pick<ShellProfiler, "startInteraction"> | undefined;
  readonly initialState?: ServerSettingsState;
  readonly onChange: (next: ServerSettingsState) => void;
  readonly onReceipt?: () => void;
}) {
  let state: ServerSettingsState = initialState;
  let generation = 0;
  let disposed = false;
  let inFlight:
    | { readonly generation: number; readonly interaction?: ShellInteraction }
    | undefined;
  const receipts: PendingReceipt[] = [];

  const setState = (next: ServerSettingsState) => {
    state = next;
    onChange(next);
  };

  function supersedeInFlight() {
    inFlight?.interaction?.end("superseded");
    inFlight = undefined;
  }

  function queueReceipt(
    interaction: ShellInteraction | undefined,
    outcome: "completed" | "failed",
  ) {
    if (interaction === undefined) return;
    receipts.push({ interaction, outcome });
    onReceipt?.();
  }

  async function runBridgeAction(
    action: ServerAction,
    call: (bridge: ManagedServerBridge) => Promise<ManagedServerBridgeResult>,
    options: { readonly recordInteraction?: boolean } = {},
  ) {
    if (disposed) return unavailableResult;
    const requestGeneration = ++generation;
    supersedeInFlight();
    const interaction = options.recordInteraction
      ? profiler?.startInteraction(serverInteractions[action])
      : undefined;
    inFlight = {
      generation: requestGeneration,
      ...(interaction ? { interaction } : {}),
    };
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
    let result: ManagedServerBridgeResult;
    try {
      result = managedServer ? await call(managedServer) : unavailableResult;
    } catch (error) {
      const errorCode =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof error.code === "string"
          ? error.code
          : undefined;
      result = {
        ok: false,
        code: "managed_server_failed",
        message: sanitizeManagedServerDisplayError(
          error instanceof Error ? error.message : "",
          errorCode,
        ),
      };
    }
    if (disposed || requestGeneration !== generation) return result;
    inFlight = undefined;
    const next = applyManagedServerResult(state, result);
    queueReceipt(interaction, result.ok ? "completed" : "failed");
    setState(next);
    return result;
  }

  return {
    current: () => state,
    pendingReceiptCount: () => receipts.length,
    flushLayoutReceipts(measure?: () => void) {
      const ready = receipts.splice(0);
      if (ready.length === 0) return 0;
      measure?.();
      for (const item of ready) {
        commitLayout(item.interaction, item.outcome);
      }
      return ready.length;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      supersedeInFlight();
      for (const item of receipts.splice(0)) {
        item.interaction.end("superseded");
      }
    },
    refreshInitial: () => runBridgeAction("refresh", (b) => b.status()),
    async act(action: ServerAction, database: string, portText: string) {
      if (disposed) return;
      if (action === "uninstall") {
        generation += 1;
        supersedeInFlight();
        const interaction = profiler?.startInteraction(
          serverInteractions.uninstall,
        );
        queueReceipt(interaction, "completed");
        if (state.kind === "report") {
          setState({ ...state, error: null, confirmUninstall: true });
        }
        return;
      }
      if (action === "install") {
        const parsedPort = parseServerPortInput(portText);
        if (!parsedPort.ok) {
          generation += 1;
          supersedeInFlight();
          const interaction = profiler?.startInteraction(
            serverInteractions.install,
          );
          queueReceipt(interaction, "failed");
          if (state.kind === "report") {
            setState({
              ...state,
              error: parsedPort.message,
              confirmUninstall: false,
            });
          } else {
            setState({ kind: "unavailable", message: parsedPort.message });
          }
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
      if (disposed) return;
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
  const [, setReceiptTick] = useState(0);
  const sectionRef = useRef<HTMLElement | null>(null);

  const controller = useMemo(
    () =>
      createManagedServerController({
        managedServer: bridge.managedServer,
        profiler,
        onChange: setState,
        onReceipt: () => setReceiptTick((tick) => tick + 1),
      }),
    [bridge.managedServer, profiler],
  );

  useEffect(() => {
    setState({ kind: "reading" });
    void controller.refreshInitial();
    return () => {
      controller.dispose();
    };
  }, [controller]);

  useLayoutEffect(() => {
    controller.flushLayoutReceipts(() => {
      sectionRef.current?.getBoundingClientRect();
    });
  });

  useEffect(() => {
    if (connectedOrigin !== undefined || !bridge.endpoint) {
      setOrigin(connectedOrigin);
      return;
    }
    let cancelled = false;
    setOrigin(undefined);
    void Promise.resolve(bridge.endpoint())
      .then((ep) => {
        if (!cancelled) setOrigin(ep.origin);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bridge, connectedOrigin]);

  const effectiveOrigin = connectedOrigin ?? origin;
  return (
    <ServerSettings
      sectionRef={sectionRef}
      view={serverSettingsView(state, { database }, effectiveOrigin)}
      database={database}
      port={port}
      onDatabase={setDatabase}
      onPort={setPort}
      onAction={(action) => {
        void controller.act(action, database, port);
      }}
      onConfirm={() => {
        void controller.confirmUninstall();
      }}
      onCancel={() => controller.cancelUninstall()}
    />
  );
}
