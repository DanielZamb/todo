import { Button } from "@ui-sdk/react/button";
import { Icon } from "../shell/icons.tsx";
import type { FooterState } from "./task-editor-state.ts";

// Save stays focusable while there is nothing to save, so pressing it never
// drops focus to the page. It refuses the press instead of being disabled.
// With nothing to save it reads as candidate 16's resting secondary button;
// it dims only when saving is unavailable (offline or busy).
export function activateSave(
  canSave: boolean,
  event: { preventDefault(): void; nativeEvent: Event },
  onSave: (event: Event) => void,
) {
  event.preventDefault();
  if (canSave) onSave(event.nativeEvent);
}

export function EditorFooter({
  state,
  form,
  canSave,
  unavailable,
  blocked = false,
  reason,
  label,
  onSave,
}: {
  state: FooterState;
  form: string;
  canSave: boolean;
  unavailable: boolean;
  // A conflict stands: the draft is kept and not sent. The button keeps its place as the dirty
  // primary but is drawn dimmed, as Save Series is, and stays focusable.
  blocked?: boolean;
  // The id of the text that says why Save is not available (a standing conflict).
  reason?: string | undefined;
  label: string;
  onSave: (event: Event) => void;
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
        aria-disabled={canSave ? undefined : true}
        aria-describedby={reason}
        data-disabled={unavailable ? "" : undefined}
        data-blocked={blocked ? "" : undefined}
        onClick={(event) => activateSave(canSave, event, onSave)}
      >
        <Icon name="check" />
        {label}
      </Button>
    </footer>
  );
}
