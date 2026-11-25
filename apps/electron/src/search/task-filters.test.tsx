import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import type { Bootstrap, Task } from "@todo/contract";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { filterChip } from "./search-input.ts";
import { TaskFilterLines } from "./task-filter-lines.tsx";
import { EMPTY_FILTER_DRAFT } from "./task-filter-model.ts";
import { TaskFilterDialogBody, TaskFilters } from "./task-filters.tsx";
import { TaskSearch } from "./task-search.tsx";

const projects = [
  { id: "p-1", name: "Launch", open_task_count: 5 },
  { id: "p-2", name: "Home", open_task_count: 1 },
] as unknown as ProfileSnapshot["catalog"]["projects"];

const tags = [
  { id: "t-1", name: "ops", open_task_count: 3 },
] as unknown as ProfileSnapshot["catalog"]["tags"];

it("never mounts dialog content when closed and renders centered command modal with D4 controls when open", () => {
  const closedHtml = renderToStaticMarkup(
    <TaskFilters
      chips={[filterChip("p1", "P1")]}
      projects={projects}
      tags={tags}
      apply={() => {}}
    />,
  );
  expect(closedHtml).not.toContain('class="task-filter-dialog"');
  expect(closedHtml).not.toContain("<form");

  const wideHtml = renderToStaticMarkup(
    <Dialog open>
      <TaskFilterDialogBody
        chips={[filterChip("p1", "P1"), filterChip("blocked", "Blocked")]}
        projects={projects}
        tags={tags}
        compact={false}
        planning={false}
        today="2026-11-24"
        returnFocus={() => null}
        onInteract={() => {}}
        onApplyDraft={() => {}}
        onClose={() => {}}
      />
    </Dialog>,
  );
  expect(wideHtml).toContain('class="task-filter-dialog"');
  expect(wideHtml).not.toContain("task-filter-popover");
  expect(wideHtml).toContain('aria-label="Type a filter"');
  expect(wideHtml).toContain('aria-label="Status"');
  expect(wideHtml).toContain(">Open</button>");
  expect(wideHtml).toContain(">Closed</button>");
  expect(wideHtml).toContain(">All</button>");
  expect(wideHtml).toContain('data-tone="important" aria-label="Remove P1"');
  expect(wideHtml).toContain('data-tone="blocked" aria-label="Remove Blocked"');
  expect(wideHtml).toContain("Show all filters");
  expect(wideHtml).toContain("Apply filters");

  const linesHtml = renderToStaticMarkup(
    <TaskFilterLines
      draft={{
        ...EMPTY_FILTER_DRAFT,
        due: { kind: "date", date: "2026-12-01" },
      }}
      projects={projects}
      tags={tags}
      planning={false}
      todayIso="2026-11-24"
      advancedCount={0}
      moreOpen
      prefixInvalid={false}
      onMoreOpenChange={() => {}}
      onDraftChange={() => {}}
    />,
  );
  const rowOrder = [...linesHtml.matchAll(/data-filter-row="([^"]+)"/g)].map(
    ([, name]) => name,
  );
  expect(rowOrder.slice(0, 5)).toEqual([
    "Priority",
    "Energy",
    "Dependencies",
    "Project",
    "Due",
  ]);
  expect(rowOrder.slice(5)).toEqual([
    "Tag",
    "Scheduled",
    "Status",
    "Estimate",
    "Attachment",
    "Id",
  ]);
  expect(linesHtml).toContain("Do first");
  expect(linesHtml).toContain('class="energy-meter"');
  expect(linesHtml).toContain("Heavy");
  expect(linesHtml).toContain('data-deps="blocked"');
  expect(linesHtml).toContain('class="filter-project"');
  expect(linesHtml).toContain('data-slot="date-picker"');
  expect(linesHtml).not.toContain('type="date"');

  const compactHtml = renderToStaticMarkup(
    <Dialog open>
      <TaskFilterDialogBody
        chips={[]}
        projects={projects}
        tags={tags}
        compact
        planning
        today="2026-11-24"
        returnFocus={() => null}
        onInteract={() => {}}
        onApplyDraft={() => {}}
        onClose={() => {}}
      />
    </Dialog>,
  );
  expect(compactHtml).toContain('data-compact=""');
  expect(compactHtml).toContain("Planning views show open Tasks only.");
  expect(compactHtml).not.toContain("Show all filters");
  expect(compactHtml).toContain("Apply filters");
});

it("renders the quickAdd slot directly in TaskSearch", () => {
  const at = "2026-11-24T12:00:00Z";
  const profileId = "work" as Task["profile_id"];
  const task = fixtureTask({ profile_id: profileId });
  const snapshot = profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: "initial/1",
    through: { generation: "initial", seq: 1 },
    view_clock: { now: at, day: "2026-11-24", time_zone: "UTC" },
    tasks: [task],
    dependencies: [],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: {
        all: [{ name: "P3", task_ids: [task.id] }],
        today: [],
        overdue: [],
        scheduled: [],
        inbox: [],
      },
      dependency_order: [task.id],
      lightest_first: [task.id],
    },
  } as unknown as Bootstrap);

  const searchHtml = renderToStaticMarkup(
    <TaskSearch
      snapshot={snapshot}
      queryTasks={() => undefined}
      view="all"
      compact={false}
      order={{ value: "planning", select: () => {} }}
      quickAdd={<section aria-label="Quick add" />}
      renderResults={() => <div />}
    />,
  );
  expect(searchHtml).toContain('<section aria-label="Quick add"></section>');
});

const loadFilterCss = async () => {
  const url = new URL("./task-filters.css", import.meta.url);
  const mod = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readFileSync(u: URL, enc: "utf8"): string;
        };
      };
    }
  ).process?.getBuiltinModule?.("node:fs");
  return mod ? mod.readFileSync(url, "utf8") : (await fetch(url)).text();
};

it("moves focus outline onto .filter-type and preserves ToggleGroup priority pill contrast", async () => {
  const css = await loadFilterCss();
  expect(css).toContain(".filter-type:has(:focus-visible)");
  expect(css).toContain(
    '.filter-command-root [data-slot="command-input"]:focus-visible',
  );
  expect(css).toContain("outline: none;");
  expect(css).toContain(
    '.filter-chips[data-slot="toggle-group"]\n  .filter-chip[data-slot="toggle"][data-priority="P1"]:is(',
  );
});
