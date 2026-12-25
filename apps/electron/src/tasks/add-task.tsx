import type { ProfileSnapshot, RequestOptions } from "@todo/client-core";
import type { QuickAddDraft, QuickAddInput, Task } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { KeptDrafts } from "../session/kept-drafts.ts";
import { Icon } from "../shell/icons.tsx";
import { commitLayout, type ShellInteraction } from "../shell/interaction.ts";
import { createQuickAddTask, createTask } from "./commands.ts";
import {
  type QuickAddDependencyCandidate,
  QuickAddDependsButton,
  QuickAddDependsChips,
} from "./quick-add-depends.tsx";
import { useQuickAddDraftPersistence } from "./quick-add-draft-persistence.ts";
import {
  quickAddInteraction,
  quickAddSubmitCategory,
} from "./quick-add-interactions.ts";
import { QuickAddLine } from "./quick-add-line.tsx";
import { QuickAddPreview } from "./quick-add-preview.tsx";
import {
  LostAddNotice,
  type QuickAddParsed,
  SlowAnswerNotice,
  useKeptQuickAdd,
} from "./quick-add-recovery.tsx";
import {
  applyQuickAddIgnored,
  hasQuickAddTokens,
  quickAddChips,
  quickAddErrorMessage,
  quickAddInput,
  quickAddSubmitPlan,
  removeQuickAddChip,
  toggleQuickAddDependency,
} from "./quick-add-state.ts";
import { type TaskEditorHost, WriteFeedback } from "./task-editor.tsx";
import { isUncertain, taskInteraction, useTaskWrite } from "./task-write.ts";
import "./quick-add.css";

export { QuickAddPreview };

export type QuickAddParse = (
  profile: Task["profile_id"],
  payload: QuickAddInput,
  options?: RequestOptions,
) => Promise<QuickAddDraft> | undefined;

export function AddTask({
  profile,
  profileName,
  stateBridge,
  session,
  profiler,
  canWrite,
  pending,
  dismiss,
  open,
  onAdded,
  onAddedAndEdit,
  returnFocus,
  tags = [],
  projects = [],
  dependencyCandidates = [],
  kept,
}: Pick<TaskEditorHost, "profiler" | "canWrite" | "pending" | "dismiss"> & {
  session: Omit<TaskEditorHost["session"], "parseQuickAdd"> & {
    parseQuickAdd?: QuickAddParse;
  };
  profile: ProfileSnapshot["profile_id"];
  profileName: string;
  stateBridge?: DesktopBridge["state"];
  open: boolean;
  onAdded: () => void;
  onAddedAndEdit?: (taskId: Task["id"], event: Event) => void;
  returnFocus: () => HTMLElement | null;
  tags?: readonly string[];
  projects?: readonly string[];
  dependencyCandidates?: readonly QuickAddDependencyCandidate[];
  /** Where a line without an answer outlives this surface. */
  kept?: KeptDrafts;
}) {
  const last = useKeptQuickAdd(kept);
  const { lost } = last;
  const [title, setTitle] = useState(lost?.title ?? "");
  const [ignored, setIgnored] = useState(lost?.ignored ?? []);
  const [dependsOn, setDependsOn] = useState(lost?.dependsOn ?? []);
  const [dependsOpen, setDependsOpen] = useState(false);
  const [parsed, setParsed] = useState<QuickAddParsed | undefined>(
    lost?.parsed && { source: lost.title, draft: lost.parsed },
  );
  const [parseBusy, setParseBusy] = useState(false);
  const [parseError, setParseError] = useState<string | undefined>(undefined);
  const [, setParseTick] = useState(0);
  const { markUserEdited, clearPersistedDraft } = useQuickAddDraftPersistence({
    stateBridge,
    profile,
    value: title,
    setValue: setTitle,
  });
  const field = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const parseRun = useRef<
    | {
        id: number;
        controller: AbortController;
        interaction?: ShellInteraction;
      }
    | undefined
  >(undefined);
  const parseReceipt = useRef<
    | { interaction: ShellInteraction; outcome: "completed" | "failed" }
    | undefined
  >(undefined);
  const nextParseId = useRef(0);
  const lastAutoText = useRef<string | undefined>(undefined);
  const write = useTaskWrite(session, profile, profiler, {
    initial: last.initialWrite,
    onOutcome: last.answered,
  });
  const busy = pending || write.state.kind === "pending";
  const unknown = isUncertain(write.state);

  useLayoutEffect(() => {
    if (open && !wasOpen.current) field.current?.focus();
    wasOpen.current = open;
  }, [open]);

  useLayoutEffect(() => {
    const receipt = parseReceipt.current;
    if (!receipt) return;
    parseReceipt.current = undefined;
    write.surface.current?.getBoundingClientRect();
    commitLayout(receipt.interaction, receipt.outcome);
  });

  useEffect(
    () => () => {
      parseReceipt.current?.interaction.end("superseded");
      parseReceipt.current = undefined;
    },
    [],
  );

  const cancelParse = useCallback(() => {
    parseRun.current?.controller.abort();
    parseRun.current?.interaction?.end("superseded");
    parseRun.current = undefined;
    setParseBusy(false);
  }, []);

  const requestParse = useCallback(
    (rawText: string) => {
      if (!session.parseQuickAdd || !canWrite || !open) return;
      const payload = quickAddInput(rawText);
      if (!payload) {
        cancelParse();
        setParsed(undefined);
        setParseError(undefined);
        return;
      }
      cancelParse();
      const controller = new AbortController();
      const interaction = taskInteraction(
        profiler,
        quickAddInteraction.parse,
        undefined,
      );
      nextParseId.current += 1;
      const id = nextParseId.current;
      parseRun.current = { id, controller, interaction };
      setParseBusy(true);
      setParseError(undefined);
      const pendingParse = session.parseQuickAdd(profile, payload, {
        ...(interaction?.request(controller.signal) ?? {
          signal: controller.signal,
        }),
      });
      if (!pendingParse) {
        if (parseRun.current?.id === id) {
          interaction?.end("superseded");
          parseRun.current = undefined;
          setParseBusy(false);
        }
        return;
      }
      void pendingParse.then(
        (draft) => {
          if (controller.signal.aborted || parseRun.current?.id !== id) {
            interaction?.end("superseded");
            return;
          }
          parseRun.current = undefined;
          setParseBusy(false);
          setParseError(undefined);
          setParsed({ source: rawText, draft });
          if (interaction) {
            parseReceipt.current?.interaction.end("superseded");
            parseReceipt.current = { interaction, outcome: "completed" };
            setParseTick((n) => n + 1);
          }
        },
        (error) => {
          if (controller.signal.aborted || parseRun.current?.id !== id) {
            interaction?.end("superseded");
            return;
          }
          parseRun.current = undefined;
          setParseBusy(false);
          setParsed(undefined);
          const message = quickAddErrorMessage(error);
          if (message) setParseError(message);
          if (interaction) {
            parseReceipt.current?.interaction.end("superseded");
            parseReceipt.current = { interaction, outcome: "failed" };
            setParseTick((n) => n + 1);
          }
        },
      );
    },
    [session, profile, profiler, canWrite, open, cancelParse],
  );

  const drawnProfile = useRef(profile);
  useEffect(() => {
    // Another Profile discards the draft of the prior one.
    if (drawnProfile.current === profile) return;
    drawnProfile.current = profile;
    cancelParse();
    setParsed(undefined);
    setIgnored([]);
    setDependsOn([]);
    setDependsOpen(false);
    setParseError(undefined);
    lastAutoText.current = undefined;
  }, [profile, cancelParse]);

  useEffect(() => {
    if (!open || !canWrite || busy || unknown || !session.parseQuickAdd) {
      cancelParse();
      if (!open) lastAutoText.current = undefined;
      return;
    }
    const trimmed = title.trim();
    if (!hasQuickAddTokens(title)) {
      cancelParse();
      lastAutoText.current = undefined;
      return;
    }
    if (lastAutoText.current === trimmed || parsed?.source.trim() === trimmed)
      return;
    const timer = setTimeout(() => {
      lastAutoText.current = trimmed;
      requestParse(title);
    }, 160);
    return () => clearTimeout(timer);
  }, [
    open,
    canWrite,
    busy,
    unknown,
    title,
    session,
    parsed?.source,
    cancelParse,
    requestParse,
  ]);

  useEffect(() => () => cancelParse(), [cancelParse]);

  function recordReceipt(interaction: ShellInteraction | undefined) {
    if (!interaction) return;
    write.receipt.current?.interaction.end("superseded");
    write.receipt.current = { interaction, outcome: "completed" };
  }

  function clearLine() {
    lastAutoText.current = undefined;
    last.forget();
    clearPersistedDraft();
    setTitle("");
    setIgnored([]);
    setDependsOn([]);
    setDependsOpen(false);
    setParsed(undefined);
    setParseError(undefined);
  }

  const clearAdded = useRef(clearLine);
  useEffect(() => {
    if (last.addedMeanwhile) clearAdded.current();
  }, [last.addedMeanwhile]);

  function close(event: Event | undefined) {
    if (busy) return;
    cancelParse();
    setDependsOpen(false);
    recordReceipt(taskInteraction(profiler, quickAddInteraction.close, event));
    setParseError(undefined);
    // Whether the Task was added is still open when the sheet comes back.
    if (!unknown) write.reset();
    dismiss(event);
    returnFocus()?.focus();
  }

  function confirmAdded() {
    write.reset();
    clearLine();
    onAdded();
  }

  function add(event: Event, editAfter = false, again = false) {
    const plan = quickAddSubmitPlan({
      rawText: title,
      draft: parsed?.draft,
      draftSource: parsed?.source,
    });
    if (!canWrite || busy || (unknown && !again) || !plan) return;
    if (again) write.reset();
    cancelParse();
    const category = quickAddSubmitCategory(plan.kind, editAfter, {
      inventory_id: "I11",
      subtype: "sheetAdd",
    });
    const finalDraft =
      plan.kind === "parsed"
        ? applyQuickAddIgnored(plan.draft, ignored)
        : undefined;
    const sent = write.submit(
      finalDraft
        ? createQuickAddTask(finalDraft, dependsOn)
        : createTask(
            plan.kind === "plain" ? plan.title : title.trim(),
            dependsOn,
          ),
      undefined,
      category,
      event,
      ({ created }) => {
        clearLine();
        if (editAfter && created !== undefined && onAddedAndEdit)
          onAddedAndEdit(created, event);
        else onAdded();
      },
    );
    if (sent)
      last.sent({
        title,
        ignored,
        dependsOn,
        parsed: plan.kind === "parsed" ? plan.draft : undefined,
      });
  }

  function handleFormKeyDown(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      onAddedAndEdit
    ) {
      event.preventDefault();
      add(event.nativeEvent, true);
      return;
    }
    if (event.key === "Escape" && !dependsOpen && !busy) {
      event.preventDefault();
      close(event.nativeEvent);
    }
  }

  const matchedDraft =
    parsed && parsed.source.trim() === title.trim()
      ? applyQuickAddIgnored(parsed.draft, ignored)
      : undefined;
  const parsedChips = matchedDraft ? quickAddChips(matchedDraft) : [];
  const hasUnderstood = parsedChips.length > 0 || dependsOn.length > 0;
  const readOnly = !canWrite || busy || unknown;
  const submitDisabled = readOnly || !title.trim();

  return (
    <>
      {open && (
        <section
          ref={write.surface}
          className="quick-bar"
          aria-label="Quick add"
        >
          <form
            className="quick-add-form"
            onKeyDown={handleFormKeyDown}
            onSubmit={(event) => {
              event.preventDefault();
              add(event.nativeEvent);
            }}
            aria-busy={busy}
          >
            <label htmlFor="quick-title" className="sr-only">
              Title
            </label>
            <QuickAddLine
              id="quick-title"
              value={title}
              disabled={busy}
              readOnly={!canWrite || unknown}
              inputRef={field}
              ignored={ignored}
              tags={tags}
              projects={projects}
              submitDisabled={submitDisabled}
              onChange={(next, event) => {
                recordReceipt(
                  taskInteraction(
                    profiler,
                    {
                      inventory_id: "I11",
                      subtype: "editQuickAdd",
                    },
                    event,
                  ),
                );
                markUserEdited();
                setTitle(next);
                setIgnored([]);
                setParseError(undefined);
                if (parsed && parsed.source.trim() !== next.trim())
                  setParsed(undefined);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey) &&
                  onAddedAndEdit
                ) {
                  event.preventDefault();
                  add(event.nativeEvent, true);
                }
              }}
              lineAction={
                <>
                  <QuickAddDependsButton
                    open={dependsOpen}
                    onOpenChange={setDependsOpen}
                    candidates={dependencyCandidates}
                    dependsOn={dependsOn}
                    disabled={!canWrite || busy || unknown}
                    onToggle={(taskId) =>
                      setDependsOn((current) =>
                        toggleQuickAddDependency(current, taskId),
                      )
                    }
                  />
                  <Button
                    type="button"
                    className="shell-control quick-close"
                    aria-label="Close quick add"
                    disabled={busy}
                    onClick={(event) => close(event.nativeEvent)}
                  >
                    <Icon name="close" />
                  </Button>
                </>
              }
              understood={
                hasUnderstood ? (
                  <div className="parsed-draft" aria-live="polite">
                    {matchedDraft && (
                      <QuickAddPreview
                        inline
                        draft={matchedDraft}
                        disabled={busy || unknown}
                        onRemove={(chipId, event) => {
                          recordReceipt(
                            taskInteraction(
                              profiler,
                              quickAddInteraction.removeChip,
                              event,
                            ),
                          );
                          setIgnored((current) =>
                            current.includes(chipId)
                              ? current
                              : [...current, chipId],
                          );
                          setParsed((current) =>
                            current
                              ? {
                                  ...current,
                                  draft: removeQuickAddChip(
                                    current.draft,
                                    chipId,
                                  ),
                                }
                              : current,
                          );
                        }}
                      />
                    )}
                    <QuickAddDependsChips
                      dependsOn={dependsOn}
                      candidates={dependencyCandidates}
                      disabled={busy || unknown}
                      onToggle={(taskId) =>
                        setDependsOn((current) =>
                          toggleQuickAddDependency(current, taskId),
                        )
                      }
                    />
                  </div>
                ) : null
              }
              destination={<>in {profileName}</>}
              onAddAndEdit={
                onAddedAndEdit ? (event) => add(event, true) : undefined
              }
              onSubmitClick={(event) => add(event)}
            />
            {parseBusy && (
              <span className="sr-only" role="status">
                Parsing quick add…
              </span>
            )}
            {(parseError || write.state.kind !== "settled" || unknown) && (
              <div className="quick-notices">
                {parseError && (
                  <div className="quick-parse-error">
                    <p role="alert">{parseError}</p>
                    {session.parseQuickAdd && (
                      <Button
                        type="button"
                        className="shell-control"
                        disabled={busy || parseBusy || !canWrite || unknown}
                        onClick={() => requestParse(title)}
                      >
                        Retry
                      </Button>
                    )}
                  </div>
                )}
                {write.state.kind !== "settled" && !unknown && (
                  <WriteFeedback state={write.state} pending={busy} />
                )}
                {write.state.kind === "pending" && (
                  <SlowAnswerNotice stop={write.stopWaiting} />
                )}
                {unknown && (
                  <LostAddNotice
                    disabled={!canWrite || busy}
                    onInList={confirmAdded}
                    onAddAgain={(event) => add(event, false, true)}
                  />
                )}
              </div>
            )}
          </form>
        </section>
      )}
      <span role="status" className="sr-only">
        {!open && write.state.kind === "settled" && "Task added"}
      </span>
    </>
  );
}
