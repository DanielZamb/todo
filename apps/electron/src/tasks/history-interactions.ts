import type { InteractionCategory } from "@todo/profiler";

export const historyInteraction = {
  retry: { inventory_id: "I15", subtype: "retryHistory" },
  expand: { inventory_id: "I15", subtype: "expandHistory" },
} as const satisfies Record<string, InteractionCategory>;
