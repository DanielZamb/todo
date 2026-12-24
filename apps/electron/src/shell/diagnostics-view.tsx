import type { RequestOptions } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Toggle, ToggleIcon } from "@ui-sdk/react/toggle";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { DiagnosticsReadResult } from "../session/session-diagnostics.ts";
import type { ProfilerSessionApi } from "../session/session-profiler.ts";
import type { ReadAuthRejections } from "./auth-rejections-card.tsx";
import {
  type DiagnosticsPaneId,
  diagnosticsPanes,
  isDiagnosticsPane,
} from "./diagnostics-format.ts";
import {
  finishDiagnosticsInteraction,
  startDiagnosticsInteraction,
} from "./diagnostics-interactions.ts";
import {
  LatencyPane,
  OperationsPane,
  OverviewPane,
  SecurityPane,
  StoragePane,
} from "./diagnostics-panes.tsx";
import { ProfilerPane } from "./diagnostics-profiler-pane.tsx";
import { RecordingsPane } from "./diagnostics-recordings-pane.tsx";
import {
  createDiagnosticsController,
  type DiagnosticsViewState,
} from "./diagnostics-state.ts";
import { Icon } from "./icons.tsx";
import type { ShellProfiler } from "./interaction.ts";
import "./diagnostics.css";

export type DiagnosticsBodyActions = {
  readonly onSelectPane: (pane: DiagnosticsPaneId, event?: Event) => void;
  readonly onSelectRow: (rowId: string, event: Event) => void;
  readonly onPause: (event: Event) => void;
  readonly onResume: (event: Event) => void;
  readonly onToggleFollow: (next: boolean, event?: Event) => void;
  readonly onToggleDetail: (next: boolean) => void;
  readonly onRefresh: () => void;
};

function statusLine(state: DiagnosticsViewState) {
  if (state.status.kind === "forbidden") return "Owner session required.";
  if (state.status.kind === "offline") return state.status.message;
  if (state.paused) return "Live polling is paused.";
  if (state.status.kind === "loading") return "Reading server diagnostics…";
  if (state.status.kind === "error") return state.status.message;
  if (state.status.kind === "ready") {
    if (state.status.error) return state.status.error;
    const mode = state.detail ? "64 KiB detail" : "compact";
    const follow = state.following ? "following latest" : "pinned selection";
    return `Polling every ${state.status.snapshot.poll_interval_ms} ms · ${mode} · ${follow}`;
  }
  return "Inspect live server storage, operations, latency, and spans.";
}

export function DiagnosticsSurface({
  state,
  actions,
  profilerApi,
  readAuthRejections,
  profiler,
  copyText,
  variant = "window",
}: {
  readonly state: DiagnosticsViewState;
  readonly actions: DiagnosticsBodyActions;
  readonly profilerApi?: ProfilerSessionApi;
  readonly readAuthRejections?: ReadAuthRejections;
  readonly profiler?: ShellProfiler;
  readonly copyText?: (value: string) => Promise<void>;
  readonly variant?: "window" | "dialog";
}) {
  const blocked = state.blockedReason !== undefined;
  const forbidden = state.status.kind === "forbidden";
  const loading =
    state.status.kind === "loading" ||
    (state.status.kind === "ready" && state.status.refreshing);
  const snapshot =
    state.status.kind === "ready"
      ? state.status.snapshot
      : state.status.kind === "offline"
        ? state.status.snapshot
        : undefined;
  const summary = statusLine(state);

  return (
    <div
      className={
        variant === "window"
          ? "diagnostics-surface diagnostics-surface-window"
          : "diagnostics-surface"
      }
    >
      {variant === "dialog" ? (
        <header className="diagnostics-dialog-head">
          <div>
            <DialogTitle>Diagnostics & Profiler</DialogTitle>
            <DialogDescription>{summary}</DialogDescription>
          </div>
          <DialogClose
            className="diagnostics-close"
            aria-label="Close Diagnostics"
          >
            <Icon name="close" />
          </DialogClose>
        </header>
      ) : (
        <header className="diagnostics-window-head">
          <div>
            <h1 className="diagnostics-window-title">Diagnostics & Profiler</h1>
            <p className="diagnostics-subtitle">{summary}</p>
          </div>
        </header>
      )}

      <div className="diagnostics-toolbar">
        {state.paused ? (
          <Button
            className="diagnostics-action"
            disabled={blocked || forbidden}
            onClick={(event) => actions.onResume(event.nativeEvent)}
          >
            <Icon name="play" />
            Resume
          </Button>
        ) : (
          <Button
            className="diagnostics-action"
            disabled={blocked || forbidden}
            onClick={(event) => actions.onPause(event.nativeEvent)}
          >
            <Icon name="pause" />
            Pause
          </Button>
        )}

        <Toggle
          className="diagnostics-toggle"
          pressed={state.following}
          disabled={blocked || forbidden}
          onPressedChange={(next, details) =>
            actions.onToggleFollow(next, details.event)
          }
        >
          <ToggleIcon>
            <Icon name="activity" />
          </ToggleIcon>
          Follow latest
        </Toggle>

        <Toggle
          className="diagnostics-toggle"
          pressed={state.detail}
          disabled={blocked || forbidden}
          onPressedChange={(next) => actions.onToggleDetail(next)}
        >
          Detailed spans
        </Toggle>

        <Button
          className="diagnostics-action diagnostics-refresh"
          disabled={blocked || loading}
          onClick={() => actions.onRefresh()}
        >
          <Icon name="refresh" />
          Refresh
        </Button>
      </div>

      <div className="diagnostics-scroll">
        {state.status.kind === "loading" && (
          <p className="diagnostics-status" role="status">
            Loading diagnostics…
          </p>
        )}

        {state.status.kind === "idle" && state.paused && (
          <p className="diagnostics-status" role="status">
            Polling paused. Choose Resume or Refresh to read a snapshot.
          </p>
        )}

        {state.status.kind === "forbidden" && (
          <div className="diagnostics-notice" data-tone="danger" role="alert">
            <Icon name="alert" />
            <span>{state.status.message}</span>
          </div>
        )}

        {state.status.kind === "error" && (
          <div className="diagnostics-notice" data-tone="danger" role="alert">
            <Icon name="alert" />
            <span>{state.status.message}</span>
          </div>
        )}

        {state.status.kind === "offline" && (
          <div className="diagnostics-notice" role="status">
            <Icon name="alert" />
            <span>{state.status.message}</span>
          </div>
        )}

        {state.status.kind === "ready" && state.status.error && (
          <div className="diagnostics-notice" data-tone="danger" role="alert">
            <Icon name="alert" />
            <span>{state.status.error}</span>
          </div>
        )}

        {snapshot && (
          <Tabs
            className="diagnostics-tabs"
            value={state.pane}
            onValueChange={(value, details) => {
              if (isDiagnosticsPane(value))
                actions.onSelectPane(value, details.event);
            }}
          >
            <TabsList aria-label="Diagnostics sections">
              {diagnosticsPanes.map((pane) => (
                <TabsTab key={pane.id} value={pane.id}>
                  {pane.label}
                </TabsTab>
              ))}
            </TabsList>
            <TabsPanel value="overview">
              <OverviewPane
                snapshot={snapshot}
                selectedRow={state.selectedRow}
                onSelectRow={actions.onSelectRow}
                copyText={copyText}
              />
            </TabsPanel>
            <TabsPanel value="storage">
              <StoragePane
                snapshot={snapshot}
                selectedRow={state.selectedRow}
                onSelectRow={actions.onSelectRow}
              />
            </TabsPanel>
            <TabsPanel value="operations">
              <OperationsPane
                snapshot={snapshot}
                selectedRow={state.selectedRow}
                onSelectRow={actions.onSelectRow}
                following={state.following}
              />
            </TabsPanel>
            <TabsPanel value="security">
              <SecurityPane
                snapshot={snapshot}
                selectedRow={state.selectedRow}
                onSelectRow={actions.onSelectRow}
                following={state.following}
                readAuthRejections={readAuthRejections}
                active={state.open && state.pane === "security"}
              />
            </TabsPanel>
            <TabsPanel value="latency">
              <LatencyPane
                snapshot={snapshot}
                selectedRow={state.selectedRow}
                onSelectRow={actions.onSelectRow}
              />
            </TabsPanel>
            <TabsPanel value="profiler">
              <ProfilerPane
                snapshot={snapshot}
                selectedRow={state.selectedRow}
                onSelectRow={actions.onSelectRow}
                detailEnabled={state.detail}
              />
            </TabsPanel>
            <TabsPanel value="recordings">
              {profilerApi ? (
                <RecordingsPane
                  profilerApi={profilerApi}
                  profiler={profiler}
                  copyText={copyText}
                  active={state.open && state.pane === "recordings"}
                  blockedReason={state.blockedReason}
                />
              ) : (
                <p className="diagnostics-empty">
                  Profiler recordings bridge is unavailable.
                </p>
              )}
            </TabsPanel>
          </Tabs>
        )}
      </div>
    </div>
  );
}

export function DiagnosticsDialogBody(props: {
  readonly state: DiagnosticsViewState;
  readonly actions: DiagnosticsBodyActions;
  readonly profilerApi?: ProfilerSessionApi;
  readonly readAuthRejections?: ReadAuthRejections;
  readonly profiler?: ShellProfiler;
  readonly copyText?: (value: string) => Promise<void>;
}) {
  return (
    <DialogContent className="diagnostics-dialog" initialFocus="content">
      <DiagnosticsSurface {...props} variant="dialog" />
    </DialogContent>
  );
}

export function blockedDiagnosticsReason({
  offline,
  reconnecting,
  signingOut,
}: {
  readonly offline: boolean;
  readonly reconnecting: boolean;
  readonly signingOut: boolean;
}) {
  if (signingOut) return "Diagnostics is paused while signing out.";
  if (reconnecting) return "Diagnostics is paused while reconnecting.";
  if (offline)
    return "Diagnostics is offline and read-only until connection returns.";
  return undefined;
}

export function DiagnosticsSection({
  readDiagnostics,
  readAuthRejections,
  profilerApi,
  copyText,
  offline,
  reconnecting,
  signingOut,
  profiler,
  onOpenWindow,
}: {
  readonly readDiagnostics: (
    detail?: boolean,
    options?: RequestOptions,
  ) => Promise<DiagnosticsReadResult>;
  readonly profilerApi?: ProfilerSessionApi;
  readonly readAuthRejections?: ReadAuthRejections;
  readonly copyText?: (value: string) => Promise<void>;
  readonly offline: boolean;
  readonly reconnecting: boolean;
  readonly signingOut: boolean;
  readonly profiler?: ShellProfiler;
  readonly onOpenWindow?: () => Promise<void> | void;
}) {
  const [controller] = useState(() =>
    createDiagnosticsController({ readDiagnostics, profiler }),
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const blocked = blockedDiagnosticsReason({
    offline,
    reconnecting,
    signingOut,
  });

  useEffect(() => {
    controller.setBlocked(blocked);
  }, [controller, blocked]);

  useEffect(() => () => controller.dispose(), [controller]);

  return (
    <section
      className="diagnostics-settings flex items-center justify-between gap-4"
      aria-labelledby="diagnostics-title"
    >
      <div className="diagnostics-settings-copy">
        <h2 id="diagnostics-title">Diagnostics</h2>
        <p className="diagnostics-settings-hint">
          Server storage, operations, streams, latency, and profiler spans.
        </p>
      </div>
      {onOpenWindow ? (
        <Button
          type="button"
          className="diagnostics-open"
          onClick={(event) => {
            const interaction = startDiagnosticsInteraction(
              profiler,
              "open",
              event.nativeEvent,
            );
            void Promise.resolve(onOpenWindow()).then(
              () => finishDiagnosticsInteraction(interaction, "completed"),
              () => finishDiagnosticsInteraction(interaction, "failed"),
            );
          }}
        >
          <Icon name="activity" />
          Open Diagnostics
        </Button>
      ) : (
        <Dialog
          open={state.open}
          onOpenChange={(next, details) => {
            if (next) controller.open(details.event);
            else controller.close(details.event);
          }}
        >
          <DialogTrigger className="diagnostics-open">
            <Icon name="activity" />
            Open Diagnostics
          </DialogTrigger>
          <DialogBackdrop className="diagnostics-backdrop" />
          <DiagnosticsDialogBody
            state={state}
            profilerApi={profilerApi}
            readAuthRejections={readAuthRejections}
            profiler={profiler}
            copyText={copyText}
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
        </Dialog>
      )}
    </section>
  );
}
