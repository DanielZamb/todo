import type { ProfileSnapshot, RequestOptions } from "@todo/client-core";
import type { QuickAddDraft, QuickAddInput, Task } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { commitLayout, type ShellInteraction } from "../shell/interaction.ts";
import { createQuickAddTask, createTask } from "./commands.ts";
import {
  quickAddInteraction,
  quickAddSubmitCategory,
} from "./quick-add-interactions.ts";
import {
  adjustQuickAddPriority,
  hasQuickAddTokens,
  QUICK_ADD_PRIORITIES,
  quickAddChips,
  quickAddErrorMessage,
  quickAddInput,
  quickAddSubmitPlan,
  removeQuickAddChip,
} from "./quick-add-state.ts";
import { type TaskEditorHost, WriteFeedback } from "./task-editor.tsx";
import { taskInteraction, useTaskWrite } from "./task-write.ts";

export type QuickAddParse = (
  profile: Task["profile_id"],
  payload: QuickAddInput,
  options?: RequestOptions,
) => Promise<QuickAddDraft> | undefined;

export function QuickAddPreview({
  draft,
  disabled = false,
  onRemove,
  onAdjust,
}: {
  draft: QuickAddDraft;
  disabled?: boolean;
  onRemove?: (chipId: string, event: Event) => void;
  onAdjust?: (priority: QuickAddDraft["priority"], event: Event) => void;
}) {
  const chips = quickAddChips(draft);
  return (
    <section className="quick-add-preview" aria-label="Parsed task preview">
      <p className="quick-add-preview-title">{draft.title}</p>
      {chips.length > 0 && (
        <ul className="quick-add-chips">
          {chips.map((chip) => (
            <li key={chip.id} className="quick-add-chip" data-kind={chip.kind}>
              <span>
                {chip.label}: {chip.value}
              </span>
              {onRemove && (
                <Button
                  type="button"
                  className="quick-add-chip-remove"
                  aria-label={`Remove ${chip.label} ${chip.value}`}
                  disabled={disabled}
                  onClick={(event) => onRemove(chip.id, event.nativeEvent)}
                >
                  ×
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {onAdjust && (
        <fieldset className="quick-add-adjust" aria-label="Adjust priority">
          {QUICK_ADD_PRIORITIES.map((level) => (
            <Button
              key={level}
              type="button"
              className="quick-add-adjust-button"
              aria-pressed={draft.priority === level}
              disabled={disabled}
              onClick={(event) =>
                onAdjust(level as QuickAddDraft["priority"], event.nativeEvent)
              }
            >
              {level}
            </Button>
          ))}
        </fieldset>
      )}
    </section>
  );
}

export function AddTask({
  profile,
  profileName,
  session,
  profiler,
  canWrite,
  pending,
  dismiss,
  open,
  onAdded,
  onAddedAndEdit,
  returnFocus,
}: Pick<TaskEditorHost, "profiler" | "canWrite" | "pending" | "dismiss"> & {
  session: Omit<TaskEditorHost["session"], "parseQuickAdd"> & {
    parseQuickAdd?: QuickAddParse;
  };
  profile: ProfileSnapshot["profile_id"];
  profileName: string;
  open: boolean;
  onAdded: () => void;
  onAddedAndEdit?: (taskId: Task["id"], event: Event) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const [title, setTitle] = useState("");
  const [parsed, setParsed] = useState<
    { source: string; draft: QuickAddDraft } | undefined
  >(undefined);
  const [parseBusy, setParseBusy] = useState(false);
  const [parseError, setParseError] = useState<string | undefined>(undefined);
  const [, setParseTick] = useState(0);
  const field = useRef<HTMLInputElement>(null);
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
  const parseTriggerEvent = useRef<Event | undefined>(undefined);
  const lastAutoText = useRef<string | undefined>(undefined);
  const write = useTaskWrite(session, profile, profiler);
  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";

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
      const event = parseTriggerEvent.current;
      parseTriggerEvent.current = undefined;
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
        event,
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: profile switches discard drafts from the prior Profile
  useEffect(() => {
    cancelParse();
    setParsed(undefined);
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

  function close(event: Event | undefined) {
    if (busy) return;
    cancelParse();
    recordReceipt(taskInteraction(profiler, quickAddInteraction.close, event));
    setParseError(undefined);
    write.reset();
    dismiss(event);
  }

  function add(event: Event, editAfter = false) {
    const plan = quickAddSubmitPlan({
      rawText: title,
      draft: parsed?.draft,
      draftSource: parsed?.source,
    });
    if (!canWrite || busy || unknown || !plan) return;
    cancelParse();
    const category = quickAddSubmitCategory(plan.kind, editAfter, {
      inventory_id: "I11",
      subtype: "sheetAdd",
    });
    write.submit(
      plan.kind === "parsed"
        ? createQuickAddTask(plan.draft)
        : createTask(plan.title),
      undefined,
      category,
      event,
      ({ created }) => {
        lastAutoText.current = undefined;
        setTitle("");
        setParsed(undefined);
        setParseError(undefined);
        if (editAfter && created !== undefined && onAddedAndEdit)
          onAddedAndEdit(created, event);
        else onAdded();
      },
    );
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      onAddedAndEdit
    ) {
      event.preventDefault();
      add(event.nativeEvent, true);
    }
  }

  return (
    <section ref={write.surface}>
      <Dialog
        open={open}
        dismissible={!busy}
        onOpenChange={(next, details) => {
          if (!next) close(details.event);
        }}
      >
        <DialogBackdrop />
        <DialogContent
          className="task-editor quick-add"
          initialFocus={() => field.current}
          finalFocus={returnFocus}
        >
          <header>
            <DialogTitle>Add task</DialogTitle>
            <DialogDescription>Profile · {profileName}</DialogDescription>
          </header>
          <form
            onKeyDown={handleKeyDown}
            onSubmit={(event) => {
              event.preventDefault();
              add(event.nativeEvent);
            }}
            aria-busy={busy}
          >
            <Field name="title" className="task-field">
              <FieldLabel>Title</FieldLabel>
              <Input
                ref={field}
                value={title}
                required
                readOnly={!canWrite || busy || unknown}
                onValueChange={(value, details) => {
                  recordReceipt(
                    taskInteraction(
                      profiler,
                      { inventory_id: "I11", subtype: "editQuickAdd" },
                      details.event,
                    ),
                  );
                  setTitle(value);
                  setParseError(undefined);
                  if (parsed && parsed.source.trim() !== value.trim())
                    setParsed(undefined);
                }}
              />
            </Field>
            <div className="quick-add-tools">
              <p className="quick-add-hint">
                Supports p1-p4, #tag, @project, due:, scheduled:
              </p>
              {session.parseQuickAdd && (
                <Button
                  type="button"
                  className="quick-add-parse"
                  disabled={!canWrite || busy || unknown || !title.trim()}
                  onClickCapture={(event) => {
                    parseTriggerEvent.current = event.nativeEvent;
                  }}
                  onClick={() => requestParse(title)}
                >
                  Parse
                </Button>
              )}
              {onAddedAndEdit && (
                <Button
                  type="button"
                  className="quick-add-parse"
                  disabled={!canWrite || busy || unknown || !title.trim()}
                  onClick={(event) => add(event.nativeEvent, true)}
                >
                  Add &amp; edit
                </Button>
              )}
            </div>
            {parseBusy && (
              <p className="quick-add-status" role="status">
                Parsing quick add…
              </p>
            )}
            {parseError && (
              <p className="quick-add-error" role="alert">
                {parseError}
              </p>
            )}
            {parsed && parsed.source.trim() === title.trim() && (
              <QuickAddPreview
                draft={parsed.draft}
                disabled={busy || unknown}
                onRemove={(chipId, event) => {
                  recordReceipt(
                    taskInteraction(
                      profiler,
                      quickAddInteraction.removeChip,
                      event,
                    ),
                  );
                  setParsed((current) =>
                    current
                      ? {
                          ...current,
                          draft: removeQuickAddChip(current.draft, chipId),
                        }
                      : current,
                  );
                }}
                onAdjust={(priority, event) => {
                  recordReceipt(
                    taskInteraction(
                      profiler,
                      quickAddInteraction.adjust,
                      event,
                    ),
                  );
                  setParsed((current) =>
                    current
                      ? {
                          ...current,
                          draft: adjustQuickAddPriority(
                            current.draft,
                            priority,
                          ),
                        }
                      : current,
                  );
                }}
              />
            )}
            {write.state.kind !== "settled" && (
              <WriteFeedback state={write.state} pending={busy} />
            )}
            {unknown && (
              <p>
                Return to All tasks, locate the Task by its title, and open its
                History.
              </p>
            )}
            <footer>
              <Button
                type="button"
                disabled={busy}
                className="access-secondary"
                onClick={(event) => close(event.nativeEvent)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                data-variant="solid"
                disabled={!canWrite || busy || unknown || !title.trim()}
                onClick={(event) => {
                  event.preventDefault();
                  add(event.nativeEvent);
                }}
              >
                Add task
              </Button>
            </footer>
          </form>
        </DialogContent>
      </Dialog>
      <span role="status" className="sr-only">
        {!open && write.state.kind === "settled" && "Task added"}
      </span>
    </section>
  );
}
