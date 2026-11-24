import type { InteractionCategory } from "@todo/profiler";

export const settingsReachabilityInteraction = {
  serverURL: { inventory_id: "I28", subtype: "serverURL" },
  defaultProfile: { inventory_id: "I28", subtype: "defaultProfile" },
  checkCompatibility: { inventory_id: "I28", subtype: "checkCompatibility" },
} as const satisfies Record<string, InteractionCategory>;
