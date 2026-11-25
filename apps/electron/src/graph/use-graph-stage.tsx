import { useCallback, useLayoutEffect, useRef, useState } from "react";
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
import { dirtyDraftTaskIds, pendingTaskIds } from "./graph-dependency-edit.ts";
import {
  createObservationSlot,
  startGraphInteraction,
} from "./graph-interactions.ts";
import { GraphStage } from "./graph-stage.tsx";

const usableControl = (element: HTMLElement) =>
  element.isConnected && !element.matches(":disabled");

type Host = {
  readonly bridge: DesktopBridge;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  openCreated(
    created: Task["id"],
    draft: EditorDraft | undefined,
    message: string,
  ): void;
};

type ProfileView = Extract<View, { kind: "profile" }>;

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
) {
  const [graph, setGraph] = useState<GraphLaunch<EditorDraft | undefined>>();
  const triggerRef = useRef<HTMLElement | null>(null);
  const openSlot = useRef(createObservationSlot());
  const closeObservation = useRef<ShellInteraction | undefined>(undefined);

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
      openSlot.current.dispose();
      closeObservation.current?.end("superseded");
      closeObservation.current = undefined;
    },
    [],
  );

  const takeInitialObservation = useCallback(() => openSlot.current.take(), []);

  function open(
    event: Event,
    trigger: HTMLElement,
    draft: EditorDraft | undefined,
  ) {
    const launch = launchGraph(selected, quickOpen, draft);
    if (!launch) return;
    triggerRef.current = trigger;
    openSlot.current.set(startGraphInteraction(host.profiler, "show", event));
    setGraph(launch);
  }

  function closeStage(event?: Event) {
    if (!graph) return;
    openSlot.current.dispose();
    closeObservation.current?.end("superseded");
    closeObservation.current = startGraphInteraction(
      host.profiler,
      "close",
      event,
    );
    setGraph(undefined);
  }

  function openTask(opened: Task) {
    if (!graph) return;
    const leave = leaveGraph(graph, selected, opened.id);
    if (leave.kind === "close") {
      closeStage();
      return;
    }
    triggerRef.current = null;
    openSlot.current.dispose();
    setGraph(undefined);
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
      close={(event) => closeStage(event)}
      openTask={openTask}
      copyText={host.bridge.clipboard?.copyMermaid ?? host.bridge.copyText}
    />
  ) : null;

  return { open, openNow: Boolean(graph), stage };
}
