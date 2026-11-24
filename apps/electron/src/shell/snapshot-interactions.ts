export const snapshotInteraction = {
  listSnapshots: { inventory_id: "I26", subtype: "listSnapshots" },
  retrySnapshots: { inventory_id: "I26", subtype: "retrySnapshots" },
  createSnapshot: { inventory_id: "I26", subtype: "createSnapshot" },
  showSnapshot: { inventory_id: "I26", subtype: "showSnapshot" },
  previewRestore: { inventory_id: "I26", subtype: "previewRestore" },
  restoreSnapshot: { inventory_id: "I26", subtype: "restoreSnapshot" },
  cancelRestore: { inventory_id: "I26", subtype: "cancelRestore" },
  pruneSnapshots: { inventory_id: "I26", subtype: "pruneSnapshots" },
  revealSnapshot: { inventory_id: "I26", subtype: "revealSnapshot" },
} as const;
