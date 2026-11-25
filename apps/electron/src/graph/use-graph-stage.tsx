import {
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { View } from "../session/session-types.ts";
import type { ShellInteraction, ShellProfiler } from "../shell/interaction.ts";
import { commitLayout } from "../shell/interaction.ts";
import type { Task } from "../tasks/commands.ts";
import {
  focusAfterGraph,
  type GraphLaunch,
  launchGraph,
  leaveGraph,
} from "../tasks/graph-opening.ts";
import type { EditorDraft } from "../tasks/task-editor.tsx";
import { compactNow, subscribeToLayout } from "../tasks/workspace-dialogs.tsx";
import { dirtyDraftTaskIds, pendingTaskIds } from "./graph-dependency-edit.ts";
import {
  createObservationSlot,
  startGraphInteraction,
} from "./graph-interactions.ts";
import { GraphStage, type ResolvedGraphOpen } from "./graph-stage.tsx";
import type { PrefetchedGraphFetch } from "./graph-stage-controller.ts";

const usableControl = (element: HTMLElement) =>
  element.isConnected && !element.matches(":disabled");

const OPEN_DEFER_MS = 16;

type Host = {
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly workspaceRef?: RefObject<GraphStageWorkspaceContext | null>;
  openCreated(
    created: Task["id"],
    draft: EditorDraft | undefined,
    message: string,
  ): void;
};

type ProfileView = Extract<View, { kind: "profile" }>;

export type GraphStageWorkspaceContext = {
  readonly selected: Task["id"] | undefined;
  readonly quickOpen: boolean;
  readonly parked: ReadonlyMap<Task["id"], EditorDraft>;
  readonly canWrite: boolean;
  readonly openCreated: Host["openCreated"];
};

type PendingOpen = {
  readonly life: AbortController;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly observation?: ShellInteraction | undefined;
};

/**
 * Coordinates launching, focusing, closing, and instrumenting the full-window
 * Dependency graph stage from the active Task workspace.
 */
export function useGraphStage(
  host: Host,
  state: ProfileView,
  selected: Task["id"] | undefined,
  quickOpen: boolean,
  compact: boolean,
  parked: ReadonlyMap<Task["id"], EditorDraft> = new Map(),
  onOpenChange?: (open: boolean) => void,
) {
  const [graph, setGraph] = useState<GraphLaunch<EditorDraft | undefined>>();
  const triggerRef = useRef<HTMLElement | null>(null);
  const openSlot = useRef(createObservationSlot());
  const prefetchedRef = useRef<PrefetchedGraphFetch | undefined>(undefined);
  const pendingOpenRef = useRef<PendingOpen | undefined>(undefined);
  const resolvedOpenRef = useRef<ResolvedGraphOpen | undefined>(undefined);
  const closeObservation = useRef<ShellInteraction | undefined>(undefined);
  const openChangeRef = useRef(onOpenChange);
  openChangeRef.current = onOpenChange;

  const setGraphState = useCallback(
    (next: GraphLaunch<EditorDraft | undefined> | undefined) => {
      setGraph(next);
      openChangeRef.current?.(next !== undefined);
    },
    [],
  );

  const disposePrefetched = useCallback(() => {
    const pending = pendingOpenRef.current;
    if (pending) {
      pendingOpenRef.current = undefined;
      clearTimeout(pending.timer);
      pending.life.abort();
      pending.observation?.end("superseded");
    }
    const resolved = resolvedOpenRef.current;
    if (resolved) {
      resolvedOpenRef.current = undefined;
      resolved.observation?.end("superseded");
    }
    const current = prefetchedRef.current;
    if (!current) return;
    prefetchedRef.current = undefined;
    current.life.abort();
    current.observation?.end("superseded");
  }, []);

  useLayoutEffect(() => {
    if (graph || !triggerRef.current) return;
    const trigger = triggerRef.current;
    triggerRef.current = null;
    const doc = trigger.ownerDocument ?? document;
    const fallback = doc.querySelector<HTMLElement>(".quick-add-trigger");
    const target = focusAfterGraph(trigger, usableControl, fallback);
    target?.focus();
    (target ?? doc.body).getBoundingClientRect();
    commitLayout(closeObservation.current);
    closeObservation.current = undefined;
  }, [graph]);

  useLayoutEffect(
    () => () => {
      disposePrefetched();
      openSlot.current.dispose();
      closeObservation.current?.end("superseded");
      closeObservation.current = undefined;
    },
    [disposePrefetched],
  );

  const takeInitialObservation = useCallback(() => openSlot.current.take(), []);
  const takePrefetched = useCallback(() => {
    const current = prefetchedRef.current;
    prefetchedRef.current = undefined;
    return current;
  }, []);
  const takeResolvedOpen = useCallback(() => {
    const current = resolvedOpenRef.current;
    resolvedOpenRef.current = undefined;
    return current;
  }, []);

  function open(
    event: Event,
    trigger: HTMLElement,
    draft: EditorDraft | undefined,
  ) {
    const current = host.workspaceRef?.current;
    const launch = launchGraph(
      current ? current.selected : selected,
      current ? current.quickOpen : quickOpen,
      draft,
    );
    if (!launch) return;
    disposePrefetched();
    triggerRef.current = trigger;
    const observation = startGraphInteraction(host.profiler, "show", event);
    if (!state.reconnecting) {
      const life = new AbortController();
      const snap = state.snapshot;
      const promise = host.session.readTaskGraph(snap.profile_id, launch.root, {
        ...observation?.request(life.signal),
        signal: life.signal,
      });
      const prefetched: PrefetchedGraphFetch = {
        profileId: snap.profile_id,
        root: launch.root,
        tasksRef: snap.tasks,
        dependenciesRef: snap.dependencies,
        life,
        promise,
        observation,
      };
      const token: PendingOpen = {
        life,
        observation,
        timer: setTimeout(() => {
          if (pendingOpenRef.current !== token) return;
          pendingOpenRef.current = undefined;
          prefetchedRef.current = prefetched;
          setGraphState(launch);
        }, OPEN_DEFER_MS),
      };
      pendingOpenRef.current = token;
      void promise.then((result) => {
        if (pendingOpenRef.current !== token) return;
        pendingOpenRef.current = undefined;
        clearTimeout(token.timer);
        if (result.kind === "aborted" || result.kind === "stale_scope") {
          observation?.end("superseded");
          return;
        }
        const initialLoad =
          result.kind === "ok"
            ? ({
                kind: "ready",
                root: launch.root,
                report: result.report,
                tasksRef: snap.tasks,
                dependenciesRef: snap.dependencies,
              } as const)
            : result.kind === "not_found"
              ? ({
                  kind: "not_found",
                  root: launch.root,
                  message: result.message,
                } as const)
              : ({
                  kind: "error",
                  root: launch.root,
                  message: result.message,
                } as const);
        resolvedOpenRef.current = {
          load: initialLoad,
          observation,
          outcome: result.kind === "ok" ? "completed" : "failed",
        };
        setGraphState(launch);
      });
      return;
    }
    openSlot.current.set(observation);
    setGraphState(launch);
  }

  function closeStage(event?: Event) {
    if (!graph) return;
    disposePrefetched();
    openSlot.current.dispose();
    closeObservation.current?.end("superseded");
    closeObservation.current = startGraphInteraction(
      host.profiler,
      "close",
      event,
    );
    setGraphState(undefined);
  }

  function openTask(opened: Task) {
    if (!graph) return;
    const current = host.workspaceRef?.current;
    const leave = leaveGraph(
      graph,
      current ? current.selected : selected,
      opened.id,
    );
    if (leave.kind === "close") {
      closeStage();
      return;
    }
    disposePrefetched();
    triggerRef.current = null;
    openSlot.current.dispose();
    setGraphState(undefined);
    host.openCreated(
      leave.id,
      leave.draft,
      `Opened ${opened.title ?? state.snapshot.tasks.get(leave.id)?.title ?? leave.id}`,
    );
  }

  const dirtyDrafts = graph ? dirtyDraftTaskIds(parked, graph) : undefined;
  const pendingTasks = graph ? pendingTaskIds(state.pending) : undefined;

  const stage = graph ? (
    <GraphStage
      key={graph.root}
      session={host.session}
      snapshot={state.snapshot}
      root={graph.root}
      compact={compact}
      online={!state.reconnecting}
      canWrite={host.canWrite}
      dirtyDrafts={dirtyDrafts}
      pendingTasks={pendingTasks}
      profiler={host.profiler}
      takeInitialObservation={takeInitialObservation}
      takePrefetched={takePrefetched}
      takeResolvedOpen={takeResolvedOpen}
      close={(event) => closeStage(event)}
      openTask={openTask}
      copyText={host.bridge.clipboard?.copyMermaid ?? host.bridge.copyText}
    />
  ) : null;

  return { open, openNow: Boolean(graph), stage };
}

/** Isolates graph state transitions from the workspace list and editor subtree. */
export function GraphStageHost({
  bridge,
  session,
  profiler,
  state,
  workspaceRef,
  openGraphRef,
  onOpenChange,
}: {
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler | undefined;
  readonly state: ProfileView;
  readonly workspaceRef: RefObject<GraphStageWorkspaceContext | null>;
  readonly openGraphRef: RefObject<
    (event: Event, trigger: HTMLElement, draft: EditorDraft | undefined) => void
  >;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const compact = useSyncExternalStore(subscribeToLayout, compactNow);
  const ctx = workspaceRef.current;
  const graph = useGraphStage(
    {
      bridge,
      session,
      profiler,
      canWrite: ctx?.canWrite ?? false,
      workspaceRef,
      openCreated: (created, draft, message) =>
        workspaceRef.current?.openCreated(created, draft, message),
    },
    state,
    ctx?.selected,
    ctx?.quickOpen ?? false,
    compact,
    ctx?.parked ?? new Map(),
    onOpenChange,
  );
  openGraphRef.current = graph.open;
  return graph.stage;
}
