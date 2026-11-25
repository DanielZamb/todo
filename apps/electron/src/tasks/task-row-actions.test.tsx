import { expect, it } from "@effect/vitest";
import { Menu, MenuContent } from "@ui-sdk/react/menu";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureTask } from "./task-fixture.ts";
import {
  copyFeedbackPlacement,
  ListRowActions,
  RowActions,
  SharedRowMenuItems,
} from "./task-row-actions.tsx";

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

it("gives RowActions explicit state attributes for CSS without :has()", () => {
  expect(render(undefined, false)).not.toContain("data-menu-open");
  expect(render(undefined, true)).toContain("data-menu-open");
  expect(render(copied, false)).toContain("data-copy-visible");
  expect(render(copied, true)).not.toContain("data-copy-visible");
});

it("renders ListRowActions with lightweight native slot buttons, menu-trigger attributes, and a single live region", () => {
  const closedHtml = renderToStaticMarkup(
    <ListRowActions
      task={task}
      menuOpen={false}
      copyMessage={undefined}
      onCopy={() => undefined}
      onMenuClick={() => undefined}
      onMenuKeyDown={() => undefined}
    />,
  );
  expect(closedHtml).toContain('data-slot="button"');
  expect(closedHtml).toContain('data-slot="menu-trigger"');
  expect(closedHtml).toContain('aria-haspopup="menu"');
  expect(closedHtml).toContain('aria-expanded="false"');
  expect(closedHtml).toContain('data-closed=""');
  expect(closedHtml).not.toContain("data-open");
  expect(closedHtml).not.toContain("data-menu-open");
  expect(closedHtml).not.toContain("data-copy-visible");
  expect(liveRegions(closedHtml)).toHaveLength(1);

  const openCopiedHtml = renderToStaticMarkup(
    <ListRowActions
      task={task}
      menuOpen={true}
      copyMessage={copied}
      onCopy={() => undefined}
      onMenuClick={() => undefined}
      onMenuKeyDown={() => undefined}
    />,
  );
  expect(openCopiedHtml).toContain("data-menu-open");
  expect(openCopiedHtml).toContain('aria-expanded="true"');
  expect(openCopiedHtml).toContain('data-open=""');
  expect(openCopiedHtml).not.toContain("data-closed");
  expect(openCopiedHtml).not.toContain("data-copy-visible");
  expect(openCopiedHtml).toContain(
    `<span class="task-row-copy-status" role="status" data-covered="true">${copied}</span>`,
  );

  const closedCopiedHtml = renderToStaticMarkup(
    <ListRowActions
      task={task}
      menuOpen={false}
      copyMessage={copied}
      onCopy={() => undefined}
      onMenuClick={() => undefined}
      onMenuKeyDown={() => undefined}
    />,
  );
  expect(closedCopiedHtml).toContain("data-copy-visible");
  expect(closedCopiedHtml).toContain(
    `<span class="task-row-copy-status" role="status">${copied}</span>`,
  );
});

it("renders STATES.md row menu actions for open and closed tasks", () => {
  const openHtml = renderToStaticMarkup(
    <Menu open={true} onOpenChange={() => {}}>
      <MenuContent>
        <SharedRowMenuItems
          payload={task}
          open={true}
          copyMessage={undefined}
          onCopy={() => {}}
          actions={{
            canWrite: true,
            busy: () => false,
            onTransition: () => {},
            onEditDependencies: () => {},
            onMove: () => {},
            onCopyToProfile: () => {},
            onDelete: () => {},
          }}
        />
      </MenuContent>
    </Menu>,
  );
  expect(openHtml).toContain("Cancel task");
  expect(openHtml).toContain("Edit Dependencies…");
  expect(openHtml).toContain("Move to Profile…");
  expect(openHtml).toContain("Copy to Profile…");
  expect(openHtml).toContain("Copy Task id");
  expect(openHtml).toContain("Delete task…");

  const closedHtml = renderToStaticMarkup(
    <Menu open={true} onOpenChange={() => {}}>
      <MenuContent>
        <SharedRowMenuItems
          payload={{ ...task, status: "done" }}
          open={true}
          copyMessage={undefined}
          onCopy={() => {}}
          actions={{
            canWrite: true,
            busy: () => false,
            onTransition: () => {},
            onEditDependencies: () => {},
          }}
        />
      </MenuContent>
    </Menu>,
  );
  expect(closedHtml).toContain("Reopen task");
  expect(closedHtml).not.toContain("Cancel task");
});
