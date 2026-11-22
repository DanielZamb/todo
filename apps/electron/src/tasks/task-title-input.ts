// Candidate 16's headline is a wrapping field that never holds a line break.
// Enter saves. Shift+Enter types a break that the field turns into a space.
export function titleKeyAction(event: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
}): "submit" | "default" {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing
    ? "submit"
    : "default";
}

export function titleText(value: string): string {
  return value.replaceAll("\n", " ");
}
