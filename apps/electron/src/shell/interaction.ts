import type { createClientProfiler } from "@todo/client-core";

export type ShellProfiler = ReturnType<typeof createClientProfiler>;
export type ShellInteraction = ReturnType<ShellProfiler["startInteraction"]>;

export function inputKind(
  event: Event | undefined,
): "keyboard" | "pointer" | "unknown" {
  if (!event?.isTrusted) return "unknown";
  if (event instanceof KeyboardEvent) return "keyboard";
  if (event instanceof MouseEvent)
    return event.detail === 0 ? "keyboard" : "pointer";
  return "unknown";
}

export function commitLayout(
  interaction: ShellInteraction | undefined,
  outcome: "completed" | "failed" = "completed",
) {
  interaction?.resultCommitted({
    render_stage: "layout_complete",
    correct: true,
    outcome,
  });
  interaction?.end(outcome);
}
