import { Button } from "@ui-sdk/react/button";
import { Icon } from "../shell/icons.tsx";
import type { FooterState } from "./task-editor-state.ts";
import type { useTaskWrite } from "./task-write.ts";

// Save stays focusable while there is nothing to save, so pressing it never
// drops focus to the page. It refuses the press instead of being disabled.
// With nothing to save it reads as candidate 16's resting secondary button;
// it dims only when saving is unavailable (offline or busy).
export function activateSave(
  canSave: boolean,
  event: { preventDefault(): void; nativeEvent: Event },
  onSave: (event: Event) => void,
  onDisabledIntent?: (event: Event) => void,
) {
  event.preventDefault();
  if (canSave) onSave(event.nativeEvent);
  else onDisabledIntent?.(event.nativeEvent);
}

// While a conflict stands Save sends nothing: it looks unavailable (dimmed, aria-disabled), gives the note as its reason, and a
// press still opens the review (the same rule as Save Series and Skip Occurrence in the Series dialog).
export function EditorFooter({
  state,
  form,
  canSave,
  unavailable,
  held = false,
  reasonId,
  label,
  onSave,
  onDisabledIntent,
}: {
  state: FooterState;
  form: string;
  canSave: boolean;
  unavailable: boolean;
  // A conflict stands, and the id of the note that says why.
  held?: boolean;
  reasonId?: string | undefined;
  label: string;
  onSave: (event: Event) => void;
  onDisabledIntent?: (event: Event) => void;
}) {
  return (
    <footer className="task-editor-foot">
      <span className="task-editor-state" data-state={state.kind} role="status">
        {state.text}
      </span>
      <Button
        type="submit"
        form={form}
        data-variant={state.kind === "dirty" ? "solid" : undefined}
        aria-disabled={canSave && !held ? undefined : true}
        aria-describedby={held ? reasonId : undefined}
        data-disabled={unavailable ? "" : undefined}
        data-held={held ? "" : undefined}
        onClick={(event) =>
          activateSave(
            canSave,
            event,
            onSave,
            unavailable ? onDisabledIntent : undefined,
          )
        }
      >
        <Icon name="check" />
        {label}
      </Button>
    </footer>
  );
}

/** Shows pending, settled, or error status feedback for a write surface. */
export function WriteFeedback({
  state,
  pending,
}: {
  state: ReturnType<typeof useTaskWrite>["state"];
  pending: boolean;
}) {
  if (pending) return <p role="status">Pending…</p>;
  if (state.kind === "settled") return <p role="status">Saved</p>;
  return <WriteAlerts state={state} />;
}

/** Maps non-conflict write failures and unknown outcomes into alert text. */
export function writeErrorText(
  state: ReturnType<typeof useTaskWrite>["state"],
): string | undefined {
  switch (state.kind) {
    case "refused":
      return state.current ? undefined : state.reason;
    case "failed":
      return state.error.message;
    case "unknown":
      return state.reason;
    case "stale_scope":
      return "The authorized scope changed. Check History before trying again.";
    default:
      return undefined;
  }
}

/** Renders the editor's write alert line when a failure should be announced. */
export function WriteAlerts({
  state,
}: {
  state: ReturnType<typeof useTaskWrite>["state"];
}) {
  const message = writeErrorText(state);
  return message ? <p role="alert">{message}</p> : null;
}
