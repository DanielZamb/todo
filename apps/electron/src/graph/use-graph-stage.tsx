import { useLayoutEffect, useRef, useState } from "react";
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
import { startGraphInteraction } from "./graph-interactions.ts";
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
) {
  const [graph, setGraph] = useState<GraphLaunch<EditorDraft | undefined>>();
  const triggerRef = useRef<HTMLElement | null>(null);
  const focusReturn = useRef(false);
  const focusEditTrigger = useRef(false);
  const openObservation = useRef<ShellInteraction | undefined>(undefined);
  const closeObservation = useRef<ShellInteraction | undefined>(undefined);

  useLayoutEffect(() => {
    if (graph || !focusReturn.current) return;
    focusReturn.current = false;
    const editNow = focusEditTrigger.current;
    focusEditTrigger.current = false;
    const trigger = triggerRef.current;
    triggerRef.current = null;
    const doc = trigger?.ownerDocument ?? document;
    const fallback = doc.querySelector<HTMLElement>(".quick-add-trigger");
    const editTarget = editNow
      ? doc.querySelector<HTMLElement>('[data-testid="dependency-add"]')
      : null;
    const target =
      editTarget && usableControl(editTarget)
        ? editTarget
        : focusAfterGraph(trigger, usableControl, fallback);
    target?.focus();
    (target ?? doc.body).getBoundingClientRect();
    commitLayout(closeObservation.current);
    closeObservation.current = undefined;
  }, [graph]);

  useLayoutEffect(
    () => () => {
      openObservation.current?.end("superseded");
      openObservation.current = undefined;
      closeObservation.current?.end("superseded");
      closeObservation.current = undefined;
    },
    [],
  );

  function open(
    event: Event,
    trigger: HTMLElement,
    draft: EditorDraft | undefined,
  ) {
    const launch = launchGraph(selected, quickOpen, draft);
    if (!launch) return;
    triggerRef.current = trigger;
    focusEditTrigger.current = false;
    openObservation.current?.end("superseded");
    openObservation.current = startGraphInteraction(
      host.profiler,
      "show",
      event,
    );
    setGraph(launch);
  }

  function closeStage(event?: Event, focusEdit = false) {
    if (!graph) return;
    closeObservation.current?.end("superseded");
    closeObservation.current = startGraphInteraction(
      host.profiler,
      "close",
      event,
    );
    focusReturn.current = true;
    focusEditTrigger.current = focusEdit;
    openObservation.current = undefined;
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
    focusReturn.current = false;
    focusEditTrigger.current = false;
    openObservation.current = undefined;
    setGraph(undefined);
    host.openCreated(
      leave.id,
      leave.draft,
      `Opened ${opened.title ?? state.snapshot.tasks.get(leave.id)?.title ?? leave.id}`,
    );
  }

  const stage = graph ? (
    <GraphStage
      key={graph.root}
      session={host.session}
      snapshot={state.snapshot}
      root={graph.root}
      compact={compact}
      online={!state.reconnecting}
      canWrite={host.canWrite}
      profiler={host.profiler}
      initialObservation={openObservation.current}
      close={(event) => closeStage(event, false)}
      openTask={openTask}
      editDependencies={
        host.canWrite ? (event) => closeStage(event, true) : undefined
      }
      copyText={host.bridge.copyText}
    />
  ) : null;

  return { open, openNow: Boolean(graph), stage };
}
