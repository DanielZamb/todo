export const batchDependInteraction = {
  review: { inventory_id: "I22", subtype: "reviewDependency" },
  confirm: { inventory_id: "I22", subtype: "confirmDependency" },
  preview: { inventory_id: "I22", subtype: "previewDependencyBatch" },
  apply: { inventory_id: "I22", subtype: "applyDependencyBatch" },
  cancel: { inventory_id: "I22", subtype: "cancelDependency" },
} as const;
