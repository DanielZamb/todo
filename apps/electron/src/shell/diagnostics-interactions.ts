import type { InteractionCategory } from "@todo/profiler";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";

export const diagnosticsInteraction = {
  open: { inventory_id: "I27", subtype: "openDiagnostics" },
  close: { inventory_id: "I27", subtype: "closeDiagnostics" },
  pane: { inventory_id: "I27", subtype: "diagnosticsPane" },
  row: { inventory_id: "I27", subtype: "diagnosticsRow" },
  pause: { inventory_id: "I27", subtype: "pauseDiagnostics" },
  resume: { inventory_id: "I27", subtype: "resumeDiagnostics" },
  follow: { inventory_id: "I27", subtype: "followDiagnostics" },
} as const satisfies Record<string, InteractionCategory>;

export type DiagnosticsInteractionKey = keyof typeof diagnosticsInteraction;

function isCompactViewport() {
  return (
    typeof matchMedia === "function" &&
    matchMedia(`(width < ${wideWindowWidth}px)`).matches
  );
}

export function startDiagnosticsInteraction(
  profiler: ShellProfiler | undefined,
  key: DiagnosticsInteractionKey,
  event: Event | undefined,
): ShellInteraction | undefined {
  return profiler?.startInteraction(diagnosticsInteraction[key], {
    mode: isCompactViewport() ? "compact" : "full",
    input_kind: inputKind(event),
  });
}

export function finishDiagnosticsInteraction(
  interaction: ShellInteraction | undefined,
  outcome: "completed" | "failed" | "superseded" = "completed",
) {
  if (!interaction) return;
  if (outcome === "superseded") {
    interaction.end("superseded");
    return;
  }
  commitLayout(interaction, outcome);
}
