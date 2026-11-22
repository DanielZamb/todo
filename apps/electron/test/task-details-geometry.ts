export function panelGeometry() {
  const panel = document.querySelector(".shell-detail");
  if (!panel) throw new Error("Missing Task Details panel.");
  const { top, bottom } = panel.getBoundingClientRect();
  return {
    top,
    bottom,
    viewport: innerHeight,
    scroll:
      document.querySelector(".task-editor-body")?.scrollTop ?? panel.scrollTop,
    pageScroll: document.scrollingElement?.scrollTop,
  };
}

export function revealColumns() {
  const rows = [
    ...document.querySelectorAll(".task-details section > dl > div"),
  ];
  const rowsByLabel = new Map(
    rows.map((row) => [row.querySelector("dt")?.textContent, row]),
  );
  const priority = rowsByLabel.get("Priority");
  const project = rowsByLabel.get("Project");
  const external = rowsByLabel.get("External id");
  // Compact keeps Attachments as a group of the Details; Wide draws them as the first tab of the detail panel.
  const attachment =
    rowsByLabel.get("Attachments")?.querySelector("dd dl > div") ??
    document.querySelector(
      ".task-detail-tabs .task-detail-attachments dl > div",
    );
  const position = (element: Element | null | undefined) =>
    element?.getBoundingClientRect().x;
  const weight = (element: Element | null | undefined) =>
    element && getComputedStyle(element).fontWeight;
  return {
    priority: position(priority?.querySelector("dd")),
    project: position(project?.querySelector("dd")),
    standardWeight: weight(priority?.querySelector("dt")),
    externalWeight: weight(external?.querySelector("dt")),
    attachmentWeight: weight(attachment?.querySelector("dt")),
    externalSwitch: position(external?.querySelector('[role="switch"]')),
    attachmentSwitch: position(attachment?.querySelector('[role="switch"]')),
    externalValue: position(external?.querySelector(".hidden-value > span")),
    attachmentValue: position(
      attachment?.querySelector(".hidden-value > span"),
    ),
  };
}

export function compactQuickAddGeometry() {
  const header = document.querySelector(".shell-actions");
  const add = header?.querySelector(".quick-add-trigger");
  if (!header || !add) throw new Error("Missing Compact list Quick add.");
  return {
    text: add.textContent,
    icon: Boolean(add.querySelector("svg")),
    trailingOffset:
      header.getBoundingClientRect().right - add.getBoundingClientRect().right,
  };
}
