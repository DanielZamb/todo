import type { InteractionCategory } from "@todo/profiler";

export const profileDiscoveryInteraction = {
  discoveryShow: { inventory_id: "I03", subtype: "discoveryShow" },
} as const satisfies Record<string, InteractionCategory>;

export const discoveryInteraction = {
  openDiscovery: { inventory_id: "I24", subtype: "openDiscovery" },
  expandDiscovery: { inventory_id: "I24", subtype: "expandDiscovery" },
  copyDiscovery: { inventory_id: "I24", subtype: "copyDiscovery" },
  editLookup: { inventory_id: "I24", subtype: "editLookup" },
  findTask: { inventory_id: "I24", subtype: "findTask" },
  retryLookup: { inventory_id: "I24", subtype: "retryLookup" },
  showDiscoveredTask: { inventory_id: "I24", subtype: "showDiscoveredTask" },
  closeDiscovery: { inventory_id: "I24", subtype: "closeDiscovery" },
} as const satisfies Record<string, InteractionCategory>;

export const profileDeleteInteraction = {
  deleteProfile: { inventory_id: "I25", subtype: "deleteProfile" },
  confirmDeleteProfileTasks: {
    inventory_id: "I25",
    subtype: "confirmDeleteProfileTasks",
  },
  cancelDeleteProfile: {
    inventory_id: "I25",
    subtype: "cancelDeleteProfile",
  },
  retryDeleteProfile: {
    inventory_id: "I25",
    subtype: "retryDeleteProfile",
  },
} as const satisfies Record<string, InteractionCategory>;
