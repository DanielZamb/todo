import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryView } from "./history-view.tsx";
import { fixtureTask } from "./task-fixture.ts";
import type { History } from "./use-task-history.ts";

const task = fixtureTask({
  version: 2 as never,
  created_at: "2026-11-21T15:00:00Z" as never,
});
const entries = [
  {
    seq: 1,
    actor: "owner",
    outcome: "committed",
    reason: null,
    event: {
      kind: "TaskCreated",
      entity_version: 1,
      occurred_at: "2026-11-21T10:00:00Z",
      task: { id: task.id, title: task.title, priority: task.priority },
    },
  },
] as never;
const loaded: History = { task: task.id, kind: "loaded", entries };

const render = (compact: boolean, forTask: typeof task | null = task) =>
  renderToStaticMarkup(
    <HistoryView
      history={loaded}
      task={forTask ?? undefined}
      context={{ task: task.id, title: (id) => id }}
      compact={compact}
      intoEditor
      back={() => {}}
      result={{ current: null }}
      copyText={async () => {}}
    />,
  );

it("counts the changes, the rejections, the Version and the day the Task was created, in Wide", () => {
  const stats =
    render(false).split("history-stats")[1]?.split("</dl>")[0] ?? "";
  expect(
    [...stats.matchAll(/<dt>([^<]+)<\/dt><dd[^>]*>([^<]+)<\/dd>/g)].map(
      ([, label, value]) => [label, value],
    ),
  ).toEqual([
    ["Changes", "1"],
    ["Rejected", "0"],
    ["Version", "2"],
    ["Created", "Nov 21, 2026"],
  ]);
});

it("draws no stats in Compact and no Created stat for a Task the snapshot does not hold", () => {
  expect(render(true)).not.toContain("history-stats");
  expect(render(false, null)).not.toContain("<dt>Created</dt>");
});

it("draws each entry's lines inside the view's own list", () => {
  const html = render(false);
  expect(html).toContain(
    '<ol class="history-records" aria-label="History entries">',
  );
  expect(html).toContain('<p class="history-actor">by owner</p>');
  expect(html).toContain("<dt>Title</dt><dd>Prepare launch notes</dd>");
});

it("gives every entry the titles of the context and the set of entries a later one reverted", () => {
  const edit = (seq: number, extra: object = {}) => ({
    seq,
    actor: "owner",
    outcome: "committed",
    reason: null,
    event: {
      kind: "DependencyAdded",
      entity_version: 1,
      occurred_at: "2026-11-21T10:00:00Z",
      dependent_id: "d1",
      blocker_id: "b1",
      ...extra,
    },
  });
  const html = renderToStaticMarkup(
    <HistoryView
      history={
        {
          task: task.id,
          kind: "loaded",
          entries: [
            edit(1),
            edit(2, {
              kind: "TaskReverted",
              original_seq: 1,
              tasks: [],
              series: [],
            }),
          ],
        } as never
      }
      task={task}
      context={{ task: task.id, title: (id) => `Title of ${id}` }}
      compact={false}
      intoEditor
      back={() => {}}
      result={{ current: null }}
      copyText={async () => {}}
    />,
  );
  expect(html).toContain("Added: Title of d1 depends on Title of b1");
  // Entry 1 was reverted by entry 2, so only entry 2 offers Revert.
  expect(html.match(/history-revert/g)).toHaveLength(1);
  expect(html.indexOf('data-seq="2"')).toBeLessThan(
    html.indexOf("history-revert"),
  );
});
