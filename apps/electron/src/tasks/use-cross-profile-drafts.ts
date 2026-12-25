import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DesktopBridge,
  DesktopEditorDraft,
  DesktopProfileDraftSummary,
} from "../../desktop/bridge.ts";
import type { Profile, ProfileId } from "../session/session-types.ts";
import { selectOtherProfileDrafts } from "../shell/other-profile-draft-banner.tsx";
import type { Task } from "./commands.ts";
import type { KeptEditorDrafts } from "./restored-drafts.ts";
import { type EditorDraft, editorDirty } from "./task-editor-state.ts";

/** Builds serializable draft metadata for a dirty Task-editor draft. */
export function editorDraftMetadata(
  draft: Pick<EditorDraft, "base"> & {
    readonly values: Pick<EditorDraft["values"], "title">;
  },
  now: () => string = () => new Date().toISOString(),
): DesktopEditorDraft {
  return {
    taskId: draft.base.id,
    title: draft.values.title.trim() || draft.base.title,
    updatedAt: now(),
  };
}

/** Loads Profile ids that currently have unsaved desktop drafts for the chooser screen. */
export function useChooserDraftProfileIds(
  bridge: Pick<DesktopBridge, "state">,
  active: boolean,
): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const stateBridge = bridge.state;

  useEffect(() => {
    const readSummaries = stateBridge?.getDraftSummaries;
    if (!active || !readSummaries) {
      setIds(new Set());
      return;
    }
    let cancelled = false;
    const load = () => {
      void readSummaries()
        .then((summaries) => {
          if (!cancelled) {
            setIds(new Set(summaries.map((summary) => summary.profileId)));
          }
        })
        .catch(() => {});
    };
    load();
    if (typeof window !== "undefined") {
      window.addEventListener("focus", load);
      return () => {
        cancelled = true;
        window.removeEventListener("focus", load);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [stateBridge, active]);

  return ids;
}

/** Tracks cross-Profile draft summaries and reports active Task-editor drafts to desktop state. */
export function useCrossProfileDrafts({
  bridge,
  profileId,
  profiles,
  quickOpen,
  parked,
  selected,
  kept,
  onSettled,
  debounceMs = 180,
}: {
  readonly bridge: Pick<DesktopBridge, "state">;
  readonly profileId: ProfileId;
  readonly profiles: readonly Pick<Profile, "id" | "name">[];
  readonly quickOpen: boolean;
  readonly parked: ReadonlyMap<Task["id"], EditorDraft>;
  /** The Task whose editor is open: what was parked for it is older than what the editor holds. */
  readonly selected?: Task["id"] | undefined;
  /** Where the whole drafts outlive the workspace. The desktop state holds only their titles. */
  readonly kept?: KeptEditorDrafts;
  /** The draft for a Task was written or thrown away. */
  readonly onSettled?: (taskId: Task["id"]) => void;
  readonly debounceMs?: number;
}) {
  const stateBridge = bridge.state;
  const [summaries, setSummaries] = useState<
    readonly DesktopProfileDraftSummary[]
  >([]);
  const mountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const parkedRef = useRef(parked);
  parkedRef.current = parked;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;
  const latestDraftRef = useRef<EditorDraft | undefined>(undefined);
  const activeTaskIdRef = useRef<Task["id"] | undefined>(undefined);
  const lastPersistedRef = useRef<
    { readonly taskId: Task["id"]; readonly title: string } | undefined
  >(undefined);
  const pendingWriteRef = useRef<
    | { readonly taskId: Task["id"]; readonly meta: DesktopEditorDraft }
    | undefined
  >(undefined);
  const writeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const refreshSummaries = useCallback(() => {
    const readSummaries = stateBridge?.getDraftSummaries;
    if (!readSummaries) return;
    const seq = ++refreshSeqRef.current;
    void readSummaries()
      .then((next) => {
        if (mountedRef.current && seq === refreshSeqRef.current) {
          setSummaries(next);
        }
      })
      .catch(() => {});
  }, [stateBridge]);

  const flushWrite = useCallback(
    (meta: DesktopEditorDraft) => {
      const saveDraft = stateBridge?.setEditorDraft;
      if (!saveDraft) return;
      lastPersistedRef.current = {
        taskId: meta.taskId as Task["id"],
        title: meta.title,
      };
      void saveDraft(profileId, meta)
        .then(() => refreshSummaries())
        .catch(() => {});
    },
    [stateBridge, profileId, refreshSummaries],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (writeTimerRef.current !== undefined) {
        clearTimeout(writeTimerRef.current);
        writeTimerRef.current = undefined;
      }
      const pending = pendingWriteRef.current;
      pendingWriteRef.current = undefined;
      if (
        pending &&
        (latestDraftRef.current?.base.id === pending.taskId ||
          parkedRef.current.has(pending.taskId))
      ) {
        void stateBridge
          ?.setEditorDraft?.(profileId, pending.meta)
          .catch(() => {});
      }
    };
  }, [stateBridge, profileId]);

  useEffect(() => {
    void profiles;
    void quickOpen;
    refreshSummaries();
  }, [refreshSummaries, profiles, quickOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.addEventListener("focus", refreshSummaries);
    return () => window.removeEventListener("focus", refreshSummaries);
  }, [refreshSummaries]);

  const clearEditorDraft = useCallback(
    (taskId: Task["id"]) => {
      kept?.editors.delete(taskId);
      if (kept?.opened === taskId) kept.opened = undefined;
      settledRef.current?.(taskId);
      if (pendingWriteRef.current?.taskId === taskId) {
        pendingWriteRef.current = undefined;
        if (writeTimerRef.current !== undefined) {
          clearTimeout(writeTimerRef.current);
          writeTimerRef.current = undefined;
        }
      }
      if (lastPersistedRef.current?.taskId === taskId) {
        lastPersistedRef.current = undefined;
      }
      const clearDraft = stateBridge?.clearEditorDraft;
      if (!clearDraft) return;
      void clearDraft(profileId, taskId)
        .then(() => refreshSummaries())
        .catch(() => {});
    },
    [stateBridge, profileId, refreshSummaries, kept],
  );

  const reportDirtyDraft = useCallback(
    (draft: EditorDraft | undefined) => {
      latestDraftRef.current = draft;
      if (draft && editorDirty(draft)) {
        kept?.editors.set(draft.base.id, draft);
        if (kept) kept.opened = draft.base.id;
        const meta = editorDraftMetadata(draft);
        const sameTask = lastPersistedRef.current?.taskId === draft.base.id;
        activeTaskIdRef.current = draft.base.id;
        if (sameTask && lastPersistedRef.current?.title === meta.title) {
          return;
        }
        if (writeTimerRef.current !== undefined) {
          clearTimeout(writeTimerRef.current);
          writeTimerRef.current = undefined;
        }
        if (!sameTask) {
          pendingWriteRef.current = undefined;
          flushWrite(meta);
          return;
        }
        pendingWriteRef.current = { taskId: draft.base.id, meta };
        writeTimerRef.current = setTimeout(() => {
          writeTimerRef.current = undefined;
          const pending = pendingWriteRef.current;
          pendingWriteRef.current = undefined;
          if (pending) flushWrite(pending.meta);
        }, debounceMs);
        return;
      }

      const previousTaskId = activeTaskIdRef.current;
      activeTaskIdRef.current = undefined;
      if (!previousTaskId) return;
      queueMicrotask(() => {
        if (!mountedRef.current || latestDraftRef.current !== undefined) return;
        if (
          parkedRef.current.has(previousTaskId) &&
          selectedRef.current !== previousTaskId
        ) {
          if (kept?.opened === previousTaskId) kept.opened = undefined;
          return;
        }
        clearEditorDraft(previousTaskId);
      });
    },
    [clearEditorDraft, debounceMs, flushWrite, kept],
  );

  const bindDirtyDraft = useCallback(
    (setDirtyDraft: (draft: EditorDraft | undefined) => void) =>
      (draft: EditorDraft | undefined) => {
        setDirtyDraft(draft);
        reportDirtyDraft(draft);
      },
    [reportDirtyDraft],
  );

  const otherProfileDrafts = useMemo(
    () => selectOtherProfileDrafts(summaries, profiles, profileId),
    [summaries, profiles, profileId],
  );
  const draftProfileIds = useMemo(
    () => new Set(summaries.map((summary) => summary.profileId)),
    [summaries],
  );

  return {
    otherProfileDrafts,
    draftProfileIds,
    reportDirtyDraft,
    bindDirtyDraft,
    clearEditorDraft,
  };
}
