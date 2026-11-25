import type { ProfileSnapshot } from "@todo/client-core";
import { useCallback, useEffect, useRef } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { Task } from "./commands.ts";

/** Returns sorted dependency candidates for Quick Add when the sheet is open. */
export function sortedQuickAddCandidates(
  snapshot: ProfileSnapshot,
  open: boolean,
) {
  if (!open) return [];
  return [...snapshot.tasks.values()]
    .map((candidate) => ({
      id: candidate.id,
      title: candidate.title,
      status: candidate.status,
    }))
    .toSorted(
      (left, right) =>
        left.title.localeCompare(right.title) ||
        left.id.localeCompare(right.id),
    );
}

/** Hydrates and persists per-Profile Quick Add drafts when `bridge.state` is available. */
export function useQuickAddDraftPersistence({
  stateBridge,
  profile,
  value,
  setValue,
  debounceMs = 180,
}: {
  readonly stateBridge?: DesktopBridge["state"];
  readonly profile: Task["profile_id"];
  readonly value: string;
  readonly setValue: (next: string) => void;
  readonly debounceMs?: number;
}) {
  const latestValue = useRef(value);
  latestValue.current = value;
  const userEdited = useRef(false);
  const skipNextWrite = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    userEdited.current = false;
    skipNextWrite.current = true;
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    if (!stateBridge) return;
    let active = true;
    void stateBridge
      .getQuickAddDraft(profile)
      .then((draft) => {
        if (!active || userEdited.current || latestValue.current.length > 0) {
          return;
        }
        if (draft.length > 0) {
          skipNextWrite.current = true;
          setValue(draft);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [stateBridge, profile, setValue]);

  useEffect(() => {
    if (!stateBridge) return;
    if (skipNextWrite.current) {
      skipNextWrite.current = false;
      return;
    }
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      void stateBridge.setQuickAddDraft(profile, value).catch(() => {});
    }, debounceMs);
    return () => {
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
        timer.current = undefined;
      }
    };
  }, [stateBridge, profile, value, debounceMs]);

  const markUserEdited = useCallback(() => {
    userEdited.current = true;
  }, []);

  const clearPersistedDraft = useCallback(() => {
    userEdited.current = true;
    skipNextWrite.current = true;
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    if (!stateBridge) return;
    void stateBridge.setQuickAddDraft(profile, "").catch(() => {});
  }, [stateBridge, profile]);

  return { markUserEdited, clearPersistedDraft };
}
