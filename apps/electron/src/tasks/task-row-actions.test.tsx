import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureTask } from "./task-fixture.ts";
import { copyFeedbackPlacement, RowActions } from "./task-row-actions.tsx";

const task = fixtureTask();
const copied = "Task id copied";
const liveRegions = (html: string) => html.match(/role="status"/g) ?? [];

function render(message: string | undefined, menuOpen: boolean) {
  return renderToStaticMarkup(
    <RowActions
      task={task}
      menuOpen={menuOpen}
      onMenuOpenChange={() => {}}
      copy={async () => {}}
      message={message}
    />,
  );
}

it("draws the Copy confirmation inside the open menu and announces it once", () => {
  expect(copyFeedbackPlacement(copied, true)).toEqual({
    announce: copied,
    menu: copied,
    row: undefined,
  });
});

it("draws the Copy confirmation in the row after the menu closes", () => {
  expect(copyFeedbackPlacement(copied, false)).toEqual({
    announce: copied,
    menu: undefined,
    row: copied,
  });
});

it("announces the same text whether the menu is open or closed", () => {
  expect(copyFeedbackPlacement(copied, true).announce).toBe(
    copyFeedbackPlacement(copied, false).announce,
  );
});

it("renders nothing before the bridge acknowledges a copy", () => {
  for (const open of [false, true])
    expect(copyFeedbackPlacement(undefined, open)).toEqual({
      announce: undefined,
      menu: undefined,
      row: undefined,
    });
});

it("keeps one live region while the open menu draws the visible confirmation", () => {
  const html = render(copied, true);
  expect(liveRegions(html)).toHaveLength(1);
  expect(html).toContain(
    `<span class="task-row-copy-status" role="status" data-covered="true">${copied}</span>`,
  );
  expect(html).toContain(
    `<span class="task-row-menu-copy-status" aria-hidden="true">${copied}</span>`,
  );
});

it("keeps the same single live region visible in the row once the menu closes", () => {
  const html = render(copied, false);
  expect(liveRegions(html)).toHaveLength(1);
  expect(html).toContain(
    `<span class="task-row-copy-status" role="status">${copied}</span>`,
  );
  expect(html).not.toContain("task-row-menu-copy-status");
  expect(html.split(copied)).toHaveLength(2);
});

it("leaves the live region and the menu label empty before any copy", () => {
  expect(render(undefined, false)).toContain(
    '<span class="task-row-copy-status" role="status"></span>',
  );
  const open = render(undefined, true);
  expect(liveRegions(open)).toHaveLength(1);
  expect(open).toContain(
    '<span class="task-row-menu-copy-status" aria-hidden="true"></span>',
  );
});

it("names the Copy controls with the full Task id", () => {
  const html = render(undefined, true);
  expect(html).toContain(`aria-label="Copy Task id ${task.id}"`);
  expect(html).toContain(`aria-description="${task.id}"`);
  expect(html).toContain(`Copy Task id <code>${task.id}</code>`);
});

it("holds a Copy Task id item, with the id, in the open menu, and not in the closed one", () => {
  const open = render(undefined, true);
  expect(open).toContain(`aria-description="${task.id}"`);
  expect(open).toContain(`Copy Task id <code>${task.id}</code>`);
  expect(render(undefined, false)).not.toContain("aria-description");
});
