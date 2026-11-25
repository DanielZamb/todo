import { dependencyGraph, type ProfileSnapshot } from "@todo/client-core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ShellInteraction, ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "../tasks/commands.ts";
import { DependencyDialog } from "../tasks/dependency-dialog.tsx";
import { dependencyInteraction } from "../tasks/task-editor-interactions.ts";
import { taskInteraction } from "../tasks/task-write.ts";
import { createGraphCanvasHandle } from "./graph-canvas.ts";
import {
  graphEditGate,
  openGraphEditTarget,
  resolveGraphTask,
  shouldCloseStageOnEscape,
} from "./graph-dependency-edit.ts";
import {
  flushGraphReceipts,
  type GraphInteractionKey,
  type PendingGraphReceipt,
  startGraphInteraction,
  viewportInteractionKind,
} from "./graph-interactions.ts";
import { layout as layoutOf } from "./graph-layout.ts";
import { shouldShowGraphSearch } from "./graph-search.ts";
import {
  cleanupGraphStage,
  type GraphStageRefs,
  loadGraphReport,
  type PrefetchedGraphFetch,
} from "./graph-stage-controller.ts";
import {
  cameraMoved,
  expand,
  focus,
  type GraphLoadState,
  loadErrorFor,
  openStage,
  preview,
  reconcile,
  refits,
  resetCamera,
  resolveActiveGraph,
  showWhole,
  visibleIds,
} from "./graph-stage-state.ts";
import { GraphStageView } from "./graph-stage-view.tsx";

type Id = Task["id"];

export type ResolvedGraphOpen = {
  readonly load: GraphLoadState;
  readonly observation?: ShellInteraction | undefined;
  readonly outcome: "completed" | "failed";
};

/**
 * Full-window Dependency graph stage combining fetched `tasks.graph` HTTP
 * reports with live SSE snapshot patches and full I23 diagnostics receipts.
 */
export function GraphStage({
  session,
  snapshot,
  root,
  compact,
  online,
  canWrite,
  dirtyDrafts,
  pendingTasks,
  profiler,
  takeInitialObservation,
  takePrefetched,
  takeResolvedOpen,
  close,
  openTask,
  copyText,
}: {
  session?: Pick<
    DesktopSession,
    "readTaskGraph" | "queryTasks" | "submitTaskIntent"
  >;
  snapshot: ProfileSnapshot;
  root: Id;
  compact: boolean;
  online: boolean;
  canWrite: boolean;
  dirtyDrafts?: ReadonlySet<Id>;
  pendingTasks?: ReadonlySet<Id>;
  profiler?: ShellProfiler;
  takeInitialObservation?: () => ShellInteraction | undefined;
  takePrefetched?: () => PrefetchedGraphFetch | undefined;
  takeResolvedOpen?: () => ResolvedGraphOpen | undefined;
  close: (event?: Event) => void;
  openTask: (task: Task) => void;
  copyText: DesktopBridge["copyText"];
}) {
  const [state, setState] = useState(() => openStage(root));
  const [initialResolved] = useState(() => takeResolvedOpen?.());
  const [load, setLoad] = useState<GraphLoadState>(
    () => initialResolved?.load ?? { kind: "idle", root },
  );
  const consumedInitialRoot = useRef(initialResolved ? root : undefined);
  const [diagram, setDiagram] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [editTarget, setEditTarget] = useState<Task | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [, setReceiptTick] = useState(0);

  const handle = useMemo(() => createGraphCanvasHandle(), []);
  const host = useRef<HTMLDivElement>(null);
  const title = useRef(snapshot.tasks.get(root)?.title ?? "");
  const refs = useRef<GraphStageRefs>({
    mounted: { current: true },
    fetchRef: { current: null },
    fetchId: { current: 0 },
    pendingReceipts: { current: [] as PendingGraphReceipt[] },
    latestSnapshot: { current: snapshot },
    latestOnline: { current: online },
  });
  refs.current.latestSnapshot.current = snapshot;
  refs.current.latestOnline.current = online;

  const suppressZoomChange = useRef(false);
  const takeInitialRef = useRef(takeInitialObservation);
  const takePrefetchedRef = useRef(takePrefetched);
  const prevOnline = useRef(online);
  const latestSession = useRef(session);
  latestSession.current = session;
  const latestLoadKind = useRef(load.kind);
  latestLoadKind.current = load.kind;
  const latestRoot = useRef(state.root);
  latestRoot.current = state.root;

  const queueReceipt = useCallback(
    (
      interaction: ShellInteraction | undefined,
      outcome: "completed" | "failed" = "completed",
      bump = false,
    ) => {
      if (!interaction) return;
      refs.current.pendingReceipts.current.push({ interaction, outcome });
      if (bump) setReceiptTick((n) => n + 1);
    },
    [],
  );

  const recordInstant = (
    key: GraphInteractionKey,
    event?: Event,
    bump = true,
  ) => {
    queueReceipt(
      startGraphInteraction(profiler, key, event),
      "completed",
      bump,
    );
  };

  const loadGraph = useCallback(
    (
      targetRoot: Id,
      observation?: ShellInteraction,
      prefetched?: PrefetchedGraphFetch,
    ) => {
      void loadGraphReport({
        session: latestSession.current,
        refs: refs.current,
        targetRoot,
        observation,
        prefetched,
        setLoad,
        queueReceipt,
      });
    },
    [queueReceipt],
  );

  const usesServerReport =
    load.kind === "ready" &&
    load.root === state.root &&
    load.tasksRef === snapshot.tasks &&
    load.dependenciesRef === snapshot.dependencies;
  const snapshotGraph = useMemo(
    () => (usesServerReport ? null : dependencyGraph(snapshot, state.root)),
    [usesServerReport, snapshot, state.root],
  );
  const graph = useMemo(
    () => resolveActiveGraph(load, snapshotGraph, snapshot, state.root),
    [load, snapshotGraph, snapshot, state.root],
  );
  const projects = useMemo(
    () =>
      new Map(
        snapshot.catalog.projects.map(({ id, name }) => [id as string, name]),
      ),
    [snapshot.catalog.projects],
  );
  const report = graph?.report ?? null;
  const chain = graph?.chain ?? [];
  const loadError = loadErrorFor(load, state.root);

  const { root: stageRoot, expanded, overview } = state;
  const drawing = useMemo(() => {
    if (!report) return { visible: [] as readonly Id[], layout: null };
    const visible = visibleIds(
      { ...openStage(stageRoot), expanded, overview },
      report,
    );
    return { visible, layout: layoutOf(report, visible) };
  }, [report, stageRoot, expanded, overview]);
  const { visible, layout } = drawing;
  const rootNode = report?.nodes.find((entry) => entry.task.id === state.root);
  if (rootNode) title.current = rootNode.task.title;

  useLayoutEffect(() => {
    host.current
      ?.querySelector<HTMLElement>('[data-testid="dependency-graph-close"]')
      ?.focus();
    if (consumedInitialRoot.current === root && initialResolved) {
      consumedInitialRoot.current = undefined;
      if (initialResolved.observation) {
        refs.current.pendingReceipts.current.push({
          interaction: initialResolved.observation,
          outcome: initialResolved.outcome,
        });
        flushGraphReceipts(host.current, refs.current.pendingReceipts.current);
      }
      return;
    }
    const prefetched = takePrefetchedRef.current?.();
    takePrefetchedRef.current = undefined;
    const obs = takeInitialRef.current?.();
    takeInitialRef.current = undefined;
    loadGraph(root, obs, prefetched);
  }, [loadGraph, root, initialResolved]);

  useEffect(() => {
    const cameOnline = !prevOnline.current && online;
    prevOnline.current = online;
    if (
      cameOnline &&
      (latestLoadKind.current === "idle" || latestLoadKind.current === "error")
    ) {
      loadGraph(latestRoot.current);
    }
  }, [loadGraph, online]);

  useEffect(() => {
    setState((now) => reconcile(now, report));
  }, [report]);

  useEffect(() => {
    if (!shouldShowGraphSearch(visible.length)) setSearchQuery("");
  }, [visible.length]);

  useLayoutEffect(() => {
    flushGraphReceipts(host.current, refs.current.pendingReceipts.current);
  });

  useLayoutEffect(() => {
    const stageRefs = refs.current;
    stageRefs.mounted.current = true;
    return () => {
      cleanupGraphStage(stageRefs);
    };
  }, []);

  const canvasShown = !compact || diagram;
  const fits = useRef(false);
  fits.current = refits(state);
  useEffect(() => {
    if (canvasShown && layout && state.camera === "fit") handle.fit();
  }, [layout, canvasShown, state.camera, handle]);

  useEffect(() => {
    const area = host.current;
    if (!area || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (fits.current) handle.fit();
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [handle]);

  const known = (id: Id) =>
    report ? report.nodes.some((n) => n.task.id === id) : false;

  const zoomBy = (direction: "in" | "out", event?: Event) => {
    recordInstant("zoom", event, true);
    suppressZoomChange.current = true;
    try {
      if (direction === "in") handle.zoomIn(event);
      else handle.zoomOut(event);
    } finally {
      suppressZoomChange.current = false;
    }
    setState(cameraMoved);
  };

  const openEditDependencies = (id: Id, event?: Event) => {
    const target = openGraphEditTarget(id, snapshot, report, {
      canWrite,
      online,
      dirtyDrafts,
      pendingTasks,
      hasSession: Boolean(session),
    });
    if (!target) return;
    setMenuOpen(false);
    queueReceipt(
      taskInteraction(profiler, dependencyInteraction.open, event),
      "completed",
      false,
    );
    setEditTarget(target);
  };

  const actions = {
    close,
    openTask,
    showDependencies: (id: Id) => {
      setMenuOpen(false);
      setEditTarget(null);
      setCopied(false);
      setSearchQuery("");
      setState(openStage(id));
      loadGraph(id);
    },
    editGate: (id: Id) =>
      graphEditGate({
        task: resolveGraphTask(id, snapshot, report),
        canWrite,
        online,
        dirtyDrafts,
        pendingTasks,
        hasSession: Boolean(session),
      }),
    editDependencies: openEditDependencies,
    focusNode: (id: Id, event?: Event) => {
      if (!report) return;
      setState((now) => {
        const next = focus(now, report, id);
        if (next.selected !== now.selected)
          recordInstant("select", event, false);
        return next;
      });
    },
    preview: (id: Id, event?: Event) => {
      if (!report) return;
      setState((now) => {
        const next = preview(now, report, id);
        if (next.selected !== now.selected)
          recordInstant("select", event, false);
        return next;
      });
    },
    activate: (id: Id) => {
      const task =
        report?.nodes.find((entry) => entry.task.id === id)?.task ??
        snapshot.tasks.get(id);
      if (task && known(id)) openTask(task);
    },
    context: (id: Id, event?: Event) => {
      if (!report) return;
      setState((now) => {
        const next = preview(now, report, id);
        if (next.selected !== now.selected)
          recordInstant("select", event, false);
        return next;
      });
      if (compact && diagram) {
        openEditDependencies(id, event);
        return;
      }
      recordInstant("menu", event, false);
      setMenuOpen(true);
    },
    expand: (id: Id, event?: Event) => {
      if (!report) return;
      setState((now) => {
        const next = expand(now, report, id);
        if (next !== now) recordInstant("expand", event, false);
        return next;
      });
    },
    toggleWhole: (event?: Event) => {
      recordInstant("group", event, false);
      setState((now) => showWhole(now, !now.overview));
    },
    zoomIn: (event?: Event) => zoomBy("in", event),
    zoomOut: (event?: Event) => zoomBy("out", event),
    reset: (event?: Event) => {
      recordInstant("reset", event, true);
      setState(resetCamera);
      handle.fit();
    },
    retry: (event?: Event) => {
      loadGraph(state.root, startGraphInteraction(profiler, "retry", event));
    },
    setDiagram: (on: boolean, event?: Event) => {
      if (on && !diagram) recordInstant("show", event, false);
      setDiagram(on);
    },
    setSearchQuery,
    setMenuOpen: (open: boolean, event?: Event) => {
      if (open && !menuOpen) recordInstant("menu", event, false);
      setMenuOpen(open);
    },
    rowMenuOpen: (open: boolean, event?: Event) => {
      if (open) recordInstant("menu", event, true);
    },
    copyMermaid: () => {
      if (!report) return;
      const targetRoot = state.root;
      void Promise.resolve(copyText(report.mermaid))
        .then(() => {
          if (refs.current.mounted.current && targetRoot === latestRoot.current)
            setCopied(true);
        })
        .catch(() => {});
    },
    viewportMoved: (reason: string, event?: Event) => {
      const kind = viewportInteractionKind(reason, event);
      if (kind && !(kind === "zoom" && suppressZoomChange.current)) {
        recordInstant(kind, event, true);
      }
      if (reason !== "imperative" && reason !== "focus-in")
        setState(cameraMoved);
    },
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the stage from anywhere inside it, after a menu has had it
    <div
      ref={host}
      className="graph-host"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          shouldCloseStageOnEscape({
            key: event.key,
            defaultPrevented: event.defaultPrevented,
            menuOpen,
            editOpen: editTarget !== null,
          })
        )
          close(event.nativeEvent);
      }}
    >
      <GraphStageView
        report={report}
        chain={chain}
        layout={layout}
        visible={visible}
        state={state}
        searchQuery={searchQuery}
        rootTitle={title.current}
        compact={compact}
        diagram={compact ? diagram : true}
        online={online}
        loadError={loadError}
        projects={projects}
        handle={handle}
        menuOpen={menuOpen}
        copied={copied}
        actions={actions}
      />
      {session && (
        <DependencyDialog
          session={session}
          snapshot={snapshot}
          task={editTarget ?? undefined}
          open={editTarget !== null}
          hideTrigger
          canWrite={Boolean(
            editTarget &&
              online &&
              canWrite &&
              !dirtyDrafts?.has(editTarget.id),
          )}
          busy={Boolean(editTarget && pendingTasks?.has(editTarget.id))}
          profiler={profiler}
          onOpenChange={(next) => {
            if (!next) setEditTarget(null);
          }}
        />
      )}
    </div>
  );
}
