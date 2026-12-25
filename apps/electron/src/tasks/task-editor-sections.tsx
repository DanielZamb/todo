import type { ProfileSnapshot } from "@todo/client-core";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { AttachmentWriteBlock } from "./attachment-state.ts";
import type { AttachmentEditing } from "./attachments-panel.tsx";
import type { Task } from "./commands.ts";
import type { useConflictResolutionPane } from "./conflict-interactions.ts";
import { type MergeValues, valuesOf } from "./conflict-merge.ts";
import { ConflictResolution } from "./conflict-resolution.tsx";
import type { DependencyEditing } from "./dependency-dialog.tsx";
import type { DependencyLists, RelationRow } from "./dependency-lists.ts";
import type { OpenGraphWithDraft } from "./graph-opening.ts";
import type { HistoryTab } from "./task-detail-tabs.tsx";
import type { TaskDetails } from "./task-details.tsx";
import type { TaskLifecycleTriggers } from "./task-editor-menu.tsx";
import type { EditorDraft } from "./task-editor-state.ts";
import { timeLabel } from "./task-time.ts";

export type TaskEditorHost = {
  session: DesktopSession;
  bridge: DesktopBridge;
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  dismiss: (event: Event | undefined) => void;
  // Create Series makes a new Task and the editor opens it, as candidates 15
  // and 16 do; the Task being left keeps its draft parked.
  openCreated: (
    created: Task["id"],
    draft: EditorDraft | undefined,
    announcement: string,
  ) => void;
  // The Conflict resolution view replaces the list and the detail panel (DESIGN.md): the editor renders
  // it into this element, beside the History view, and says when it is open so the shell can step aside.
  conflictHost: HTMLElement | null;
  onConflictView: (open: boolean) => void;
};

export type TaskEditorProps = TaskEditorHost & {
  task: Task;
  // A Dependency row opens the Task it names; the Task being left keeps its draft parked, as with Create Series.
  openNeighbour: (
    row: RelationRow,
    draft: EditorDraft | undefined,
    event: Event,
  ) => void;
  openGraph?: OpenGraphWithDraft<EditorDraft | undefined>;
  /** Where the Compact bar holds the list's Search field. */
  searchSlot?: (element: HTMLElement | null) => void;
  // The Task's direct Dependencies, read from the snapshot, and what the History tab and the full view need.
  relations: DependencyLists;
  // The Profile as the list draws it: the Dependency dialog lists its Tasks and edges. Without it there is no dialog.
  snapshot?: ProfileSnapshot;
  lifecycle?: TaskLifecycleTriggers;
  history: HistoryTab & {
    watch: (event: Event | undefined) => void;
    release: () => void;
  };
  seriesRule?: Parameters<typeof TaskDetails>[0]["seriesRule"];
  catalog: Parameters<typeof TaskDetails>[0]["catalog"] & {
    profile: { name: string };
  };
  connection: React.ReactNode;
  initialDraft: EditorDraft | undefined;
  back: (event: Event, draft: EditorDraft | undefined) => void;
  onDirtyDraftChange?: (draft: EditorDraft | undefined) => void;
};

export type TaskEditorSection = "dependencies" | "attachments" | "task";

export type EditorWriteGate = {
  readonly canWrite: boolean;
  readonly dirty: boolean;
  readonly hasConflict: boolean;
  readonly unknown: boolean;
  readonly busy: boolean;
};

export function resolveWriteBlock(
  gate: Omit<EditorWriteGate, "busy">,
): AttachmentWriteBlock | undefined {
  if (!gate.canWrite) return "offline";
  if (gate.hasConflict) return "conflict";
  if (gate.unknown) return "unknown";
  if (gate.dirty) return "draft";
  return undefined;
}

const OFFLINE_SECTION_REASON: Record<TaskEditorSection, string> = {
  dependencies:
    "Dependencies are read-only while offline or writes are unavailable.",
  attachments:
    "Attachments are read-only while offline or writes are unavailable.",
  task: "Offline (read only): reconnect to save Task changes.",
};

const CONFLICT_SECTION_REASON: Record<TaskEditorSection, string> = {
  dependencies: "Resolve the Task conflict before editing Dependencies.",
  attachments: "Resolve the Task conflict before changing Attachments.",
  task: "Resolve the Task conflict before saving changes.",
};

const UNKNOWN_SECTION_REASON: Record<TaskEditorSection, string> = {
  dependencies: "Check History or reload before editing Dependencies.",
  attachments: "Check History or reload before changing Attachments.",
  task: "Check History or reload before saving Task changes.",
};

const DRAFT_SECTION_REASON: Record<TaskEditorSection, string> = {
  dependencies: "Save or discard your Task draft before editing Dependencies.",
  attachments: "Save or discard your Task draft before changing Attachments.",
  task: "Save or discard your unsaved Task draft first.",
};

export function sectionWriteBlockReason(
  section: TaskEditorSection,
  gate: EditorWriteGate,
): string | undefined {
  const block = resolveWriteBlock(gate);
  if (block === "offline") return OFFLINE_SECTION_REASON[section];
  if (block === "conflict") return CONFLICT_SECTION_REASON[section];
  if (block === "unknown") return UNKNOWN_SECTION_REASON[section];
  if (block === "draft") return DRAFT_SECTION_REASON[section];
  if (gate.busy) return "A change is still being saved.";
  return undefined;
}

type SectionEditingInput = EditorWriteGate & {
  readonly snapshot?: ProfileSnapshot;
  readonly session: DesktopSession;
  readonly task: Task;
  readonly profiler?: ShellProfiler | undefined;
  readonly bridge: DesktopBridge;
  readonly onDialogOpen?: (open: boolean) => void;
};

export function buildDependencyEditing({
  snapshot,
  session,
  task,
  canWrite,
  dirty,
  hasConflict,
  unknown,
  busy,
  profiler,
  bridge,
  onDialogOpen,
}: SectionEditingInput): DependencyEditing | undefined {
  if (!snapshot) return undefined;
  const gate = { canWrite, dirty, hasConflict, unknown, busy };
  const block = resolveWriteBlock(gate);
  return {
    session,
    snapshot,
    task,
    canWrite: block === undefined,
    busy,
    reason: sectionWriteBlockReason("dependencies", gate),
    profiler,
    desktop: bridge.desktop,
    fileChooser: bridge.fileChooser,
    clipboard: bridge.clipboard,
    ...(onDialogOpen ? { onDialogOpen } : {}),
  };
}

export function buildAttachmentEditing({
  snapshot,
  session,
  task,
  canWrite,
  dirty,
  hasConflict,
  unknown,
  busy,
  profiler,
  bridge,
}: Omit<SectionEditingInput, "onDialogOpen">): AttachmentEditing | undefined {
  if (!snapshot) return undefined;
  const gate = { canWrite, dirty, hasConflict, unknown, busy };
  const writeBlock = resolveWriteBlock(gate);
  return {
    session,
    snapshot,
    task,
    canWrite: writeBlock === undefined,
    busy,
    writeBlock,
    reason: sectionWriteBlockReason("attachments", gate),
    profiler,
    desktop: bridge.desktop,
    // A path that is chosen here names no file on another computer.
    fileChooser: session.onThisComputer() ? bridge.fileChooser : undefined,
    clipboard: bridge.clipboard,
    copyText: bridge.copyText,
  };
}

/** Portals the Conflict resolution view into the shell conflict host when active. */
export function TaskEditorConflictPortal({
  open,
  standing,
  conflictHost,
  retrying,
  compact,
  baseTask,
  draftTask,
  newer,
  catalog,
  busy,
  canWrite,
  writeError,
  conflictPane,
  onResolve,
  profiler,
}: {
  readonly open: boolean;
  readonly standing: Task | undefined;
  readonly conflictHost: HTMLElement | null;
  readonly retrying: boolean;
  readonly compact: boolean;
  readonly baseTask: Task;
  readonly draftTask: Task;
  readonly newer: boolean;
  readonly catalog: Parameters<typeof TaskDetails>[0]["catalog"] & {
    profile: { name: string };
  };
  readonly busy: boolean;
  readonly canWrite: boolean;
  readonly writeError: string | undefined;
  readonly conflictPane: ReturnType<typeof useConflictResolutionPane>;
  readonly onResolve: (
    merged: MergeValues,
    event: Event,
    resolution: Parameters<
      Parameters<typeof ConflictResolution>[0]["onSave"]
    >[2],
  ) => void;
  readonly profiler?: ShellProfiler | undefined;
}) {
  if (!open || !standing || !conflictHost) return null;
  return createPortal(
    <ConflictResolution
      mode={retrying ? "retry" : "edit"}
      host="pane"
      compact={compact}
      baseVersion={baseTask.version}
      latestVersion={standing.version}
      newer={newer}
      draft={valuesOf(draftTask)}
      base={valuesOf(baseTask)}
      latest={valuesOf(standing)}
      context={{
        projects: catalog.projects,
        tags: catalog.tags,
        time: (value) => timeLabel(value),
        rule: (value) => value.rrule,
      }}
      pending={busy}
      readOnly={!canWrite}
      error={writeError}
      headingRef={conflictPane.viewHeading}
      onBack={conflictPane.cancelView}
      onSave={onResolve}
      profiler={profiler}
    />,
    conflictHost,
  );
}

export type TaskEditorCopyId = {
  readonly copy: (event: Event) => Promise<void>;
  readonly status: Ref<HTMLSpanElement>;
};
