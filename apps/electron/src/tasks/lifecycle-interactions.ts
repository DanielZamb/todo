import type { InteractionCategory } from "@todo/profiler";

export const transferInteraction = {
  openMove: { inventory_id: "I13", subtype: "openMove" },
  openCopy: { inventory_id: "I13", subtype: "openCopy" },
  transferDestination: { inventory_id: "I13", subtype: "transferDestination" },
  previewTransfer: { inventory_id: "I13", subtype: "previewTransfer" },
  confirmMove: { inventory_id: "I13", subtype: "confirmMove" },
  confirmCopy: { inventory_id: "I13", subtype: "confirmCopy" },
  openTransferredTask: { inventory_id: "I13", subtype: "openTransferredTask" },
  dismissTransfer: { inventory_id: "I13", subtype: "dismissTransfer" },
} as const satisfies Record<string, InteractionCategory>;

export const deleteInteraction = {
  delete: { inventory_id: "I14", subtype: "delete" },
  openDelete: { inventory_id: "I14", subtype: "openDelete" },
  reviewDelete: { inventory_id: "I14", subtype: "reviewDelete" },
  cancelDelete: { inventory_id: "I14", subtype: "cancelDelete" },
  purge: { inventory_id: "I14", subtype: "purge" },
} as const satisfies Record<string, InteractionCategory>;

export const revertInteraction = {
  revert: { inventory_id: "I15", subtype: "revert" },
  revertRefusal: { inventory_id: "I15", subtype: "revertRefusal" },
} as const satisfies Record<string, InteractionCategory>;
