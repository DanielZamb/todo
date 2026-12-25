import type { ProfileSnapshot } from "@todo/client-core";
import { useState } from "react";
import type { DesktopSession } from "../App.tsx";
import type { KeptDrafts } from "../session/kept-drafts.ts";
import type { Task } from "./commands.ts";
import { type EditorDraft, fieldsDirty } from "./task-editor-state.ts";

export type KeptEditorDrafts = KeptDrafts<EditorDraft>;

/**
 * The drafts that a new workspace starts with. A draft whose values the Task holds by now was saved, although the
 * answer got lost with the connection, so it is no draft any more.
 */
export function restoreDrafts(
  kept: KeptEditorDrafts,
  { tasks }: Pick<ProfileSnapshot, "tasks">,
) {
  const parked = new Map<Task["id"], EditorDraft>();
  const saved: Task["id"][] = [];
  for (const [id, draft] of kept.editors) {
    const task = tasks.get(id);
    if (
      task &&
      task.version > draft.base.version &&
      draft.rule === undefined &&
      !fieldsDirty({ base: task, values: draft.values })
    )
      saved.push(id);
    else parked.set(id, draft);
  }
  const { opened } = kept;
  return {
    parked,
    saved,
    opened:
      opened !== undefined && parked.has(opened) && tasks.has(opened)
        ? opened
        : undefined,
  };
}

/** What the workspace shows first: what was being written when the last one went away. */
export function useRestoredWorkspace(
  session: Pick<DesktopSession, "draftsFor">,
  snapshot: ProfileSnapshot,
  initialSelected: Task["id"] | undefined,
) {
  // Only the workspace puts drafts there.
  const [kept] = useState(
    () => session.draftsFor(snapshot.profile_id) as KeptEditorDrafts,
  );
  const [restored] = useState(() => restoreDrafts(kept, snapshot));
  const [parked, setParked] = useState<ReadonlyMap<Task["id"], EditorDraft>>(
    restored.parked,
  );
  const [selected, setSelected] = useState(() =>
    initialSelected === undefined ? restored.opened : undefined,
  );
  const [quickOpen, setQuickOpen] = useState(
    () => kept.quickAdd !== undefined && kept.quickAdd.state !== "added",
  );
  return {
    kept,
    saved: restored.saved,
    parked,
    setParked,
    selected,
    setSelected,
    quickOpen,
    setQuickOpen,
  };
}
