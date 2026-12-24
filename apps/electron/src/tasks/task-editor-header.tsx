import { Button } from "@ui-sdk/react/button";
import { memo } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task, Transition } from "./commands.ts";
import type { Resolution } from "./conflict-view-model.ts";
import { resolvedShown } from "./conflict-view-model.ts";
import { ResolvedNotice } from "./task-conflict.tsx";
import type { sectionHeading } from "./task-editor-fields.ts";
import {
  TaskEditorMenu,
  type TaskLifecycleTriggers,
  type TaskRecurrenceMenuAction,
} from "./task-editor-menu.tsx";

type TaskEditorHeaderProps = {
  readonly task: Task;
  readonly compact: boolean;
  readonly busy: boolean;
  readonly unknown: boolean;
  readonly heading: ReturnType<typeof sectionHeading>;
  readonly sectionView: string | null;
  readonly menuOpen: boolean;
  readonly onMenuOpenChange: (open: boolean) => void;
  readonly menu: {
    readonly triggerDisabled: boolean;
    readonly transitionsDisabled: boolean;
    readonly canDiscard: boolean;
  };
  readonly actions: readonly Transition[];
  readonly onTransition: (action: Transition, event: Event) => void;
  readonly recurrenceMenu: TaskRecurrenceMenuAction | undefined;
  readonly copyFeedback: string | undefined;
  readonly onCopyId: (event: Event) => void;
  readonly onDiscard: (event: Event) => void;
  readonly onLeaveField: (event: Event) => void;
  readonly onCloseBack: (event: Event) => void;
  readonly lifecycle?: TaskLifecycleTriggers | undefined;
  readonly resolved: Resolution | undefined;
  readonly dirty: boolean;
  readonly onDismissResolved: () => void;
  /** Holds the list's Search field while the Compact editor covers the list. */
  readonly searchSlot?: ((element: HTMLElement | null) => void) | undefined;
};

function sameHeaderProps(
  prev: TaskEditorHeaderProps,
  next: TaskEditorHeaderProps,
): boolean {
  if (
    prev.task !== next.task ||
    prev.compact !== next.compact ||
    prev.busy !== next.busy ||
    prev.unknown !== next.unknown ||
    prev.sectionView !== next.sectionView ||
    prev.menuOpen !== next.menuOpen ||
    prev.copyFeedback !== next.copyFeedback ||
    prev.lifecycle !== next.lifecycle ||
    prev.resolved !== next.resolved ||
    prev.dirty !== next.dirty ||
    prev.searchSlot !== next.searchSlot
  ) {
    return false;
  }
  if (
    prev.menu.triggerDisabled !== next.menu.triggerDisabled ||
    prev.menu.transitionsDisabled !== next.menu.transitionsDisabled ||
    prev.menu.canDiscard !== next.menu.canDiscard
  ) {
    return false;
  }
  if (prev.heading !== next.heading) {
    if (
      !prev.heading ||
      !next.heading ||
      prev.heading.section !== next.heading.section ||
      prev.heading.backLabel !== next.heading.backLabel ||
      prev.heading.backTitle !== next.heading.backTitle ||
      prev.heading.name !== next.heading.name
    ) {
      return false;
    }
  }
  if (prev.recurrenceMenu !== next.recurrenceMenu) {
    if (
      !prev.recurrenceMenu ||
      !next.recurrenceMenu ||
      prev.recurrenceMenu.kind !== next.recurrenceMenu.kind ||
      prev.recurrenceMenu.disabled !== next.recurrenceMenu.disabled
    ) {
      return false;
    }
  }
  if (
    prev.actions.length !== next.actions.length ||
    prev.actions.some((action, index) => action !== next.actions[index])
  ) {
    return false;
  }
  return true;
}

/** Sticky header bar and conflict-resolution confirmation notice for `TaskEditor`. */
export const TaskEditorHeader = memo(function TaskEditorHeader({
  task,
  compact,
  busy,
  unknown,
  heading,
  sectionView,
  menuOpen,
  onMenuOpenChange,
  menu,
  actions,
  onTransition,
  recurrenceMenu,
  copyFeedback,
  onCopyId,
  onDiscard,
  onLeaveField,
  onCloseBack,
  lifecycle,
  resolved,
  dirty,
  onDismissResolved,
  searchSlot,
}: TaskEditorHeaderProps) {
  const holdsSearch = compact && !heading && searchSlot !== undefined;
  return (
    <>
      <header
        className="task-editor-heading"
        data-section={sectionView ?? undefined}
        data-search={holdsSearch || undefined}
      >
        <Button
          className="shell-control"
          aria-label={heading?.backLabel ?? "Back to tasks"}
          disabled={busy || unknown}
          onClick={(event) =>
            sectionView
              ? onLeaveField(event.nativeEvent)
              : onCloseBack(event.nativeEvent)
          }
        >
          <Icon name={compact ? "back" : "close"} />
          {heading && (
            <span className="task-editor-back-title">{heading.backTitle}</span>
          )}
        </Button>
        <h2 id="task-editor-title" className="sr-only">
          Edit task
        </h2>
        {holdsSearch && <div className="task-editor-search" ref={searchSlot} />}
        {heading && <p className="task-editor-section-name">{heading.name}</p>}
        <p className="task-version">
          <span className="sr-only">{task.status} · </span>Version{" "}
          {task.version}
        </p>
        <TaskEditorMenu
          task={task}
          compact={compact}
          open={menuOpen}
          onOpenChange={onMenuOpenChange}
          menu={menu}
          actions={actions}
          onTransition={onTransition}
          recurrence={recurrenceMenu}
          copyFeedback={copyFeedback}
          onCopyId={onCopyId}
          onDiscard={onDiscard}
          lifecycle={lifecycle}
        />
      </header>
      <ResolvedNotice
        version={task.version}
        kind={resolvedShown(resolved, dirty) ? resolved : undefined}
        onDismiss={onDismissResolved}
      />
    </>
  );
}, sameHeaderProps);
