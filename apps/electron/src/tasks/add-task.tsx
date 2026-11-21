import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useLayoutEffect, useRef, useState } from "react";
import { createTask } from "./commands.ts";
import { type TaskEditorHost, WriteFeedback } from "./task-editor.tsx";
import { taskInteraction, useTaskWrite } from "./task-write.ts";

export function AddTask({
  profile,
  session,
  profiler,
  canWrite,
  pending,
  dismiss,
}: TaskEditorHost & { profile: ProfileSnapshot["profile_id"] }) {
  const [title, setTitle] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const write = useTaskWrite(session, profile, profiler);
  useLayoutEffect(() => field.current?.focus(), []);

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  useShortcut("escape", (event) => dismiss(event), {
    allowInInput: true,
    when: () =>
      !busy && write.surface.current?.contains(document.activeElement) === true,
  });

  function add(event: Event) {
    if (!canWrite || busy || unknown || !title.trim()) return;
    write.submit(
      createTask(title),
      undefined,
      { inventory_id: "I11", subtype: "sheetAdd" },
      event,
      () => {
        setTitle("");
        field.current?.focus();
      },
    );
  }

  return (
    <section
      className="task-editor"
      ref={write.surface}
      aria-labelledby="task-add-title"
    >
      <header>
        <h2 id="task-add-title">Add task</h2>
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
                write.receipt.current = { interaction, outcome: "completed" };
              setTitle(value);
            }}
          />
        </Field>
        <WriteFeedback state={write.state} pending={busy} />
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
            onClick={(event) => dismiss(event.nativeEvent)}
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
    </section>
  );
}
