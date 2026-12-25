import { Button } from "@ui-sdk/react/button";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { useHostSelection } from "../session/use-host-selection.ts";
import {
  initSystemAppearance,
  syncSystemAppearance,
} from "./appearance-init.ts";
import { createDiagnosticsController } from "./diagnostics-state.ts";
import {
  blockedDiagnosticsReason,
  DiagnosticsSurface,
} from "./diagnostics-view.tsx";
import { Icon } from "./icons.tsx";
import { commitLayout, inputKind, type ShellProfiler } from "./interaction.ts";
import "./diagnostics.css";

export function isDiagnosticsWindowLocation(
  locationLike:
    | Pick<Location, "hash" | "search">
    | undefined = typeof location !== "undefined" ? location : undefined,
): boolean {
  if (!locationLike) return false;
  return (
    locationLike.hash === "#diagnostics" ||
    locationLike.search === "?window=diagnostics"
  );
}

export function DiagnosticsWindowApp({
  bridge,
  session,
  profiler,
}: {
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
}) {
  const sessionState = useSyncExternalStore(
    session.subscribe,
    session.getView,
    session.getView,
  );
  const [controller] = useState(() =>
    createDiagnosticsController({
      readDiagnostics: session.readDiagnostics,
      profiler,
    }),
  );
  const diagState = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );

  useEffect(() => {
    document.title = "Diagnostics & Profiler — Todo";
    initSystemAppearance();
    const unsubSystem = syncSystemAppearance();
    const unsubAppearance = bridge.diagnostics?.onAppearanceChanged(
      (appearance) => {
        document.documentElement.dataset.appearance = appearance;
      },
    );
    return () => {
      unsubSystem();
      unsubAppearance?.();
    };
  }, [bridge]);

  useHostSelection(bridge, session);
  useEffect(() => {
    void session.restore();
    return () => session.close();
  }, [session]);

  useEffect(() => {
    const unsubAuth = bridge.diagnostics?.onAuthCleared(() => {
      controller.close();
      session.handleExternalSignOut();
    });
    const onFocus = () => {
      if (session.getView().kind === "signedOut") {
        void session.restore();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unsubAuth?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [bridge, controller, session]);

  useEffect(() => () => controller.dispose(), [controller]);

  const authenticated =
    sessionState.kind === "profile" || sessionState.kind === "choosing";
  const blocked =
    sessionState.kind === "profile"
      ? blockedDiagnosticsReason({
          offline: false,
          reconnecting: sessionState.reconnecting,
          signingOut: Boolean(sessionState.signingOut),
        })
      : undefined;

  useEffect(() => {
    controller.setBlocked(blocked);
  }, [controller, blocked]);

  useEffect(() => {
    if (authenticated) controller.open();
    else controller.close();
  }, [controller, authenticated]);

  useEffect(() => {
    const receipt = session.takeReceipt(sessionState);
    if (!receipt) return;
    commitLayout(receipt.interaction, receipt.failed ? "failed" : "completed");
  }, [session, sessionState]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "l"
      ) {
        event.preventDefault();
        if (controller.getState().paused) controller.resume(event);
        else controller.pause(event);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  function retrySource(event: Event) {
    return {
      input: inputKind(event),
      compact: matchMedia(`(width < ${wideWindowWidth}px)`).matches,
    };
  }

  return (
    <main className="diagnostics-window" aria-label="Diagnostics & Profiler">
      {sessionState.kind === "starting" && (
        <section className="diagnostics-window-auth">
          <h1>Diagnostics & Profiler</h1>
          <p className="diagnostics-status" role="status">
            Checking for a saved credential…
          </p>
        </section>
      )}

      {sessionState.kind === "signedOut" && (
        <section className="diagnostics-window-auth">
          <h1>Diagnostics & Profiler</h1>
          <p className="diagnostics-settings-hint">
            Sign in in the main Todo window to view Diagnostics.
          </p>
          {sessionState.error && (
            <div className="diagnostics-notice" data-tone="danger" role="alert">
              <Icon name="alert" />
              <span>{sessionState.error}</span>
            </div>
          )}
          <div className="diagnostics-window-actions">
            <Button
              type="button"
              className="diagnostics-open"
              onClick={() => void session.restore()}
            >
              <Icon name="refresh" />
              Check session
            </Button>
          </div>
        </section>
      )}

      {sessionState.kind === "unavailable" && (
        <section className="diagnostics-window-auth">
          <h1>Diagnostics & Profiler</h1>
          <div className="diagnostics-notice" data-tone="danger" role="alert">
            <Icon name="alert" />
            <span>{sessionState.error}</span>
          </div>
          <div className="diagnostics-window-actions">
            <Button
              type="button"
              className="diagnostics-open"
              onClick={(event) => session.retry(retrySource(event.nativeEvent))}
            >
              <Icon name="refresh" />
              Retry connection
            </Button>
          </div>
        </section>
      )}

      {authenticated && (
        <DiagnosticsSurface
          variant="window"
          state={diagState}
          profilerApi={session}
          readAuthRejections={session.readAuthRejections}
          profiler={profiler}
          copyText={bridge.copyText}
          actions={{
            onSelectPane: controller.selectPane,
            onSelectRow: controller.toggleRow,
            onPause: controller.pause,
            onResume: controller.resume,
            onToggleFollow: controller.setFollow,
            onToggleDetail: controller.setDetail,
            onRefresh: controller.refresh,
          }}
        />
      )}
    </main>
  );
}
