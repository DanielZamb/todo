import type { ProfileSnapshot } from "@todo/client-core";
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
import { useRef, useState } from "react";
import { createTask } from "./commands.ts";
import { type TaskEditorHost, WriteFeedback } from "./task-editor.tsx";
import { taskInteraction, useTaskWrite } from "./task-write.ts";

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
  returnFocus,
}: Omit<TaskEditorHost, "bridge"> & {
  profile: ProfileSnapshot["profile_id"];
  profileName: string;
  open: boolean;
  onAdded: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const [title, setTitle] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const write = useTaskWrite(session, profile, profiler);
  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";

  function close(event: Event | undefined) {
    if (busy) return;
    write.reset();
    dismiss(event);
  }

  function add(event: Event) {
    if (!canWrite || busy || unknown || !title.trim()) return;
    write.submit(
      createTask(title),
      undefined,
      { inventory_id: "I11", subtype: "sheetAdd" },
      event,
      () => {
        setTitle("");
        onAdded();
      },
    );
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
                  const interaction = taskInteraction(
                    profiler,
                    { inventory_id: "I11", subtype: "editQuickAdd" },
                    details.event,
                  );
                  if (interaction)
                    write.receipt.current = {
                      interaction,
                      outcome: "completed",
                    };
                  setTitle(value);
                }}
              />
            </Field>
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
