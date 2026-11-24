export const batchInteraction = {
  open: { inventory_id: "I19", subtype: "openBatch" },
  chooseTasks: { inventory_id: "I19", subtype: "chooseBatchTasks" },
  editChange: { inventory_id: "I19", subtype: "editBatchChange" },
  preview: { inventory_id: "I19", subtype: "batchPreview" },
  apply: { inventory_id: "I19", subtype: "applyBatch" },
  reload: { inventory_id: "I19", subtype: "reloadBatch" },
  cancel: { inventory_id: "I19", subtype: "cancelBatch" },
} as const;

export const importInteraction = {
  open: { inventory_id: "I20", subtype: "openImport" },
  choose: { inventory_id: "I20", subtype: "chooseImport" },
  edit: { inventory_id: "I20", subtype: "editImport" },
  preview: { inventory_id: "I20", subtype: "importPreview" },
  apply: { inventory_id: "I20", subtype: "applyImport" },
  inspect: { inventory_id: "I20", subtype: "inspectImport" },
  retry: { inventory_id: "I20", subtype: "retryImport" },
} as const;
