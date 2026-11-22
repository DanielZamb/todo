import { Button } from "@ui-sdk/react/button";
import { Icon } from "../shell/icons.tsx";
import type { FooterState } from "./task-editor-state.ts";

export function EditorFooter({
  state,
  form,
  busy,
  canSave,
  label,
  onCancel,
  onSave,
}: {
  state: FooterState;
  form: string;
  busy: boolean;
  canSave: boolean;
  label: string;
  onCancel: (event: Event) => void;
  onSave: (event: Event) => void;
}) {
  return (
    <footer className="task-editor-foot">
      <span className="task-editor-state" data-state={state.kind} role="status">
        {state.text}
      </span>
      <Button
        type="button"
        className="task-editor-cancel"
        disabled={busy}
        onClick={(event) => onCancel(event.nativeEvent)}
      >
        Cancel
      </Button>
      <Button
        type="submit"
        form={form}
        data-variant={state.kind === "dirty" ? "solid" : undefined}
        disabled={!canSave}
        onClick={(event) => {
          event.preventDefault();
          onSave(event.nativeEvent);
        }}
      >
        <Icon name="check" />
        {label}
      </Button>
    </footer>
  );
}
