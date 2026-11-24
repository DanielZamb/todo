export const attachmentInteraction = {
  attachFile: { inventory_id: "I18", subtype: "attachFile" },
  attachLink: { inventory_id: "I18", subtype: "attachLink" },
  pasteImage: { inventory_id: "I18", subtype: "pasteImage" },
  dropImage: { inventory_id: "I18", subtype: "dropImage" },
  labelAttachment: { inventory_id: "I18", subtype: "labelAttachment" },
  detach: { inventory_id: "I18", subtype: "detach" },
  previewAttachments: { inventory_id: "I18", subtype: "previewAttachments" },
  applyAttachments: { inventory_id: "I18", subtype: "applyAttachments" },
  openAttachment: { inventory_id: "I18", subtype: "openAttachment" },
  revealAttachment: { inventory_id: "I18", subtype: "revealAttachment" },
  previewImage: { inventory_id: "I18", subtype: "previewImage" },
} as const;
