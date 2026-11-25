import type { ProfileSnapshot } from "@todo/client-core";
import {
  type DragEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import {
  canDropDependency,
  DEPENDENCY_DRAG_MIME,
  dependencyDropCall,
  hasForeignDragTypes,
  isRowWritable,
} from "./dependency-drag.ts";
import { dependencyDragInteraction } from "./dependency-drag-interactions.ts";
import {
  type RowWriteSubmit,
  taskInteraction,
  type WriteState,
} from "./task-write.ts";

export type DependencyDragMode = "pointer" | "keyboard";

export function createDependencyDragController({
  getSnapshot,
  getById,
  getCanWrite,
  getPending,
  getWriteState,
  getProfiler,
  submitWrite,
  onStateChange,
}: {
  readonly getSnapshot: () => ProfileSnapshot;
  readonly getById: () => ReadonlyMap<Task["id"], Task>;
  readonly getCanWrite: () => boolean;
  readonly getPending: () => ReadonlySet<Task["id"] | undefined>;
  readonly getWriteState: (id: Task["id"]) => WriteState;
  readonly getProfiler: () => ShellProfiler | undefined;
  readonly submitWrite: RowWriteSubmit;
  readonly onStateChange: () => void;
}) {
  let activeDragId: Task["id"] | undefined;
  let dropTargetId: Task["id"] | undefined;
  let mode: DependencyDragMode | undefined;
  let announcement: string | undefined;
  let pendingDragInteraction: ShellInteraction | undefined;

  function takeDragInteraction() {
    const current = pendingDragInteraction;
    pendingDragInteraction = undefined;
    return current;
  }

  function supersedeDragInteraction() {
    takeDragInteraction()?.end("superseded");
  }

  function availabilityFor(taskId: Task["id"]) {
    return {
      canWrite: getCanWrite(),
      pending: getPending().has(taskId),
      writeState: getWriteState(taskId),
    };
  }

  function canDrag(task: Task): boolean {
    if (!getCanWrite()) return false;
    return isRowWritable(
      true,
      getPending().has(task.id),
      getWriteState(task.id),
    );
  }

  function canDropOn(targetTask: Task): boolean {
    return canDropDependency(
      activeDragId,
      targetTask,
      getSnapshot(),
      availabilityFor(targetTask.id),
    ).ok;
  }

  function startDrag(
    sourceTask: Task,
    nextMode: DependencyDragMode,
    event: Event | undefined,
  ): boolean {
    if (!canDrag(sourceTask)) return false;
    supersedeDragInteraction();
    pendingDragInteraction = taskInteraction(
      getProfiler(),
      dependencyDragInteraction.drag,
      event,
    );
    activeDragId = sourceTask.id;
    dropTargetId = undefined;
    mode = nextMode;
    announcement = `Dragging blocker "${sourceTask.title}". Choose a Task to depend on it.`;
    onStateChange();
    return true;
  }

  function clearDragState() {
    const hadState =
      activeDragId !== undefined ||
      dropTargetId !== undefined ||
      mode !== undefined;
    activeDragId = undefined;
    dropTargetId = undefined;
    mode = undefined;
    return hadState;
  }

  function cancelDrag(nextAnnouncement = "Dependency drag cancelled.") {
    supersedeDragInteraction();
    const hadState = clearDragState();
    announcement = hadState ? nextAnnouncement : announcement;
    if (hadState) onStateChange();
  }

  function onDragStart(task: Task, event: DragEvent<HTMLLIElement>) {
    if (!canDrag(task)) {
      event.preventDefault();
      return;
    }
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "link";
      event.dataTransfer.setData(DEPENDENCY_DRAG_MIME, task.id);
      event.dataTransfer.setData("text/plain", task.title);
    }
    startDrag(task, "pointer", event.nativeEvent);
  }

  function onDragOver(task: Task, event: DragEvent<HTMLLIElement>) {
    if (!activeDragId || hasForeignDragTypes(event.dataTransfer)) {
      if (dropTargetId === task.id) {
        dropTargetId = undefined;
        onStateChange();
      }
      return;
    }
    const check = canDropDependency(
      activeDragId,
      task,
      getSnapshot(),
      availabilityFor(task.id),
    );
    if (!check.ok) {
      if (dropTargetId === task.id) {
        dropTargetId = undefined;
        onStateChange();
      }
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "link";
    }
    if (dropTargetId !== task.id) {
      dropTargetId = task.id;
      onStateChange();
    }
  }

  function onDragLeave(task: Task, event: DragEvent<HTMLLIElement>) {
    const related = event.relatedTarget;
    if (
      typeof Node !== "undefined" &&
      related instanceof Node &&
      event.currentTarget?.contains(related)
    ) {
      return;
    }
    if (dropTargetId === task.id) {
      dropTargetId = undefined;
      onStateChange();
    }
  }

  function dropOnTarget(
    drawnTarget: Task,
    event: Event,
    surface: HTMLLIElement | null,
    dataTransfer?: Pick<DataTransfer, "types" | "getData"> | null,
  ): boolean {
    const sourceId = activeDragId;
    clearDragState();
    if (!sourceId || hasForeignDragTypes(dataTransfer)) {
      onStateChange();
      return false;
    }
    if (
      dataTransfer &&
      Array.from(dataTransfer.types ?? []).includes(DEPENDENCY_DRAG_MIME)
    ) {
      const transferred = dataTransfer.getData(DEPENDENCY_DRAG_MIME);
      if (transferred && transferred !== sourceId) {
        announcement = "Drop ignored: mismatched Dependency source.";
        onStateChange();
        return false;
      }
    }

    const check = canDropDependency(
      sourceId,
      drawnTarget,
      getSnapshot(),
      availabilityFor(drawnTarget.id),
    );
    if (!check.ok) {
      announcement = check.message;
      onStateChange();
      return false;
    }

    const sourceTitle = getById().get(sourceId)?.title ?? sourceId;
    const submitted = submitWrite(
      drawnTarget,
      dependencyDropCall(sourceId, drawnTarget),
      dependencyDragInteraction.drop,
      event,
      surface,
    );
    announcement = submitted
      ? `Adding blocker "${sourceTitle}" to "${drawnTarget.title}".`
      : "Could not submit Dependency.";
    onStateChange();
    return submitted;
  }

  function onDrop(
    drawnTarget: Task,
    event: DragEvent<HTMLLIElement>,
    surface: HTMLLIElement | null,
  ) {
    event.preventDefault();
    dropOnTarget(drawnTarget, event.nativeEvent, surface, event.dataTransfer);
  }

  function onDragEnd() {
    if (mode !== "pointer") return;
    cancelDrag();
  }

  function flushDragLayout(measureLayout: () => void) {
    const interaction = takeDragInteraction();
    if (!interaction) return;
    measureLayout();
    commitLayout(interaction, "completed");
  }

  function resetScope() {
    supersedeDragInteraction();
    const hadState = clearDragState();
    announcement = undefined;
    if (hadState) onStateChange();
  }

  function dispose() {
    supersedeDragInteraction();
    clearDragState();
  }

  return {
    get activeDragId() {
      return activeDragId;
    },
    get activeSource() {
      return activeDragId ? getById().get(activeDragId) : undefined;
    },
    get dropTargetId() {
      return dropTargetId;
    },
    get mode() {
      return mode;
    },
    get announcement() {
      return announcement;
    },
    canDrag,
    canDropOn,
    startDrag,
    cancelDrag,
    onDragStart,
    onDragOver,
    onDragLeave,
    onDrop,
    onDragEnd,
    dropOnTarget,
    flushDragLayout,
    resetScope,
    dispose,
  };
}

export function useDependencyDrag({
  snapshot,
  byId,
  canWrite,
  pending,
  writeStateFor,
  profiler,
  submitWrite,
  listSurface,
}: {
  readonly snapshot: ProfileSnapshot;
  readonly byId: ReadonlyMap<Task["id"], Task>;
  readonly canWrite: boolean;
  readonly pending: ReadonlySet<Task["id"] | undefined>;
  readonly writeStateFor: (id: Task["id"]) => WriteState;
  readonly profiler: ShellProfiler | undefined;
  readonly submitWrite: RowWriteSubmit;
  readonly listSurface: RefObject<HTMLElement | null>;
}) {
  const [, setRevision] = useState(0);
  const [refs] = useState(() => ({
    snapshot,
    byId,
    canWrite,
    pending,
    writeStateFor,
    profiler,
    submitWrite,
    profileId: snapshot.profile_id,
  }));
  refs.snapshot = snapshot;
  refs.byId = byId;
  refs.canWrite = canWrite;
  refs.pending = pending;
  refs.writeStateFor = writeStateFor;
  refs.profiler = profiler;
  refs.submitWrite = submitWrite;

  const [controller] = useState(() =>
    createDependencyDragController({
      getSnapshot: () => refs.snapshot,
      getById: () => refs.byId,
      getCanWrite: () => refs.canWrite,
      getPending: () => refs.pending,
      getWriteState: (id) => refs.writeStateFor(id),
      getProfiler: () => refs.profiler,
      submitWrite: (...args) => refs.submitWrite(...args),
      onStateChange: () => setRevision((n) => n + 1),
    }),
  );

  useLayoutEffect(() => {
    if (refs.profileId === snapshot.profile_id) return;
    refs.profileId = snapshot.profile_id;
    controller.resetScope();
  }, [controller, refs, snapshot.profile_id]);

  useLayoutEffect(() => {
    controller.flushDragLayout(() => {
      listSurface.current?.getBoundingClientRect();
    });
  });

  useLayoutEffect(() => () => controller.dispose(), [controller]);

  const activeDragId = controller.activeDragId;
  useEffect(() => {
    if (!activeDragId || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        controller.cancelDrag();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDragId, controller]);

  return controller;
}
