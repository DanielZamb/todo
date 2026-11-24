import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import { editTask, type Task } from "./commands.ts";
import {
  type DraftProtectionPrompt,
  draftSaveErrorMessage,
  needsDraftProtection,
  type PendingNavigation,
} from "./draft-protection-state.ts";
import { draftProtectionInteraction } from "./task-editor-field-interactions.ts";
import { type EditorDraft, hasFieldPart } from "./task-editor-state.ts";
import { receiptOutcome, taskInteraction } from "./task-write.ts";

export function useDraftProtection({
  session,
  profileId,
  canWrite,
  profiler,
  onClearParked,
}: {
  readonly session: Pick<DesktopSession, "submitTaskIntent">;
  readonly profileId: Task["profile_id"];
  readonly canWrite: boolean;
  readonly profiler?: ShellProfiler;
  readonly onClearParked: (taskId: Task["id"]) => void;
}) {
  const dirtyDraftRef = useRef<EditorDraft | undefined>(undefined);
  const savingRef = useRef(false);
  const generationRef = useRef(0);
  const [prompt, setPrompt] = useState<DraftProtectionPrompt>();

  useEffect(() => {
    void profileId;
    generationRef.current += 1;
    savingRef.current = false;
    setPrompt(undefined);
    return () => {
      generationRef.current += 1;
      savingRef.current = false;
    };
  }, [profileId]);

  const setDirtyDraft = useCallback((draft: EditorDraft | undefined) => {
    dirtyDraftRef.current = draft;
  }, []);

  function guardNavigation(
    target: Omit<PendingNavigation, "proceed">,
    event: Event | undefined,
    proceed: () => void,
  ) {
    const activeDraft = dirtyDraftRef.current;
    if (!needsDraftProtection(activeDraft)) {
      proceed();
      return;
    }
    const interaction = taskInteraction(
      profiler,
      draftProtectionInteraction.navigate,
      event,
    );
    commitLayout(interaction, "completed");
    setPrompt({
      draft: activeDraft,
      target: { ...target, proceed },
      saving: false,
    });
  }

  async function saveAndContinue(event: Event) {
    if (!prompt || savingRef.current || !canWrite) return;
    if (!hasFieldPart(prompt.draft) || prompt.draft.rule !== undefined) return;
    const currentPrompt = prompt;
    const attempt = ++generationRef.current;
    const interaction = taskInteraction(
      profiler,
      draftProtectionInteraction.save,
      event,
    );
    const intent = session.submitTaskIntent(
      profileId,
      editTask(
        currentPrompt.draft.base,
        currentPrompt.draft.values,
        currentPrompt.draft.base.version,
      ),
      {
        ...interaction?.request(),
        task: currentPrompt.draft.base.id,
      },
    );
    if (!intent) {
      commitLayout(interaction, "failed");
      setPrompt({
        ...currentPrompt,
        saving: false,
        error: "Session or profile scope changed. Keep editing and try again.",
      });
      return;
    }
    savingRef.current = true;
    setPrompt({ ...currentPrompt, saving: true, error: undefined });
    const outcome = await intent.result;
    if (attempt !== generationRef.current) {
      interaction?.end("superseded");
      return;
    }
    savingRef.current = false;
    commitLayout(interaction, receiptOutcome(outcome));
    if (outcome.kind === "settled" || outcome.kind === "unchanged") {
      onClearParked(currentPrompt.draft.base.id);
      dirtyDraftRef.current = undefined;
      setPrompt(undefined);
      currentPrompt.target.proceed();
      return;
    }
    setPrompt({
      ...currentPrompt,
      saving: false,
      error: draftSaveErrorMessage(outcome),
    });
  }

  function discardAndLeave(event: Event) {
    if (!prompt || savingRef.current) return;
    const currentPrompt = prompt;
    const interaction = taskInteraction(
      profiler,
      draftProtectionInteraction.discard,
      event,
    );
    commitLayout(interaction, "completed");
    onClearParked(currentPrompt.draft.base.id);
    dirtyDraftRef.current = undefined;
    setPrompt(undefined);
    currentPrompt.target.proceed();
  }

  function keepEditing(event: Event | undefined) {
    if (!prompt || savingRef.current) return;
    const interaction = taskInteraction(
      profiler,
      draftProtectionInteraction.cancel,
      event,
    );
    commitLayout(interaction, "completed");
    setPrompt(undefined);
  }

  return {
    prompt,
    setDirtyDraft,
    guardNavigation,
    saveAndContinue,
    discardAndLeave,
    keepEditing,
  };
}
