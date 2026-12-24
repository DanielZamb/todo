import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { ProfileGraphBody } from "./profile-graph-dialog.tsx";

const at = "2026-11-21T00:00:00Z";
const profile_id = Task.fields.profile_id.make("profile-1");
const task = (name: string, energy: Task["energy"]) =>
  fixtureTask({ id: Task.fields.id.make(name), title: `Do ${name}`, energy });

const snapshotOf = (
  tasks: readonly Task[],
  edges: readonly (readonly [string, string])[],
): ProfileSnapshot =>
  profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id,
    cursor: "G/1",
    through: { generation: "G", seq: 1 },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks,
    dependencies: edges.map(([dependent_id, blocker_id]) => ({
      profile_id,
      dependent_id,
      blocker_id,
    })),
    graph: [],
    catalog: {
      profile: { id: profile_id, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: { all: [], today: [], overdue: [], scheduled: [], inbox: [] },
      dependency_order: [],
      lightest_first: [],
    },
  } as unknown as Bootstrap);

const render = (snapshot: ProfileSnapshot) =>
  renderToStaticMarkup(
    <Dialog open>
      <DialogContent>
        <ProfileGraphBody
          snapshot={snapshot}
          onOpenTask={() => {}}
          onClose={() => {}}
        />
      </DialogContent>
    </Dialog>,
  );
const rows = (html: string) =>
  [...html.matchAll(/data-task-id="([^"]+)"/g)].map(([, id]) => id);

it("shows the Critical path and every level of the Profile's Dependencies", () => {
  const html = render(
    snapshotOf(
      [task("design", 3), task("code", 5), task("ship", 1), task("alone", 2)],
      [
        ["code", "design"],
        ["ship", "code"],
      ],
    ),
  );
  expect(html).toContain(
    "3 Tasks, 2 Dependencies. 1 Task without Dependencies not shown.",
  );
  expect(html).toContain('data-section="critical-path"');
  expect(html).toContain("Energy 9");
  expect(rows(html)).toEqual(["design", "code", "ship"]);
  expect(html).toContain('data-section="level-2"');
  expect(html).not.toContain("Do alone");
});

it("starts a long level with its first rows", () => {
  const names = Array.from({ length: 30 }, (_, index) => `need-${index}`);
  const html = render(
    snapshotOf(
      [task("goal", 1), ...names.map((name) => task(name, 1))],
      names.map((name) => ["goal", name] as const),
    ),
  );
  expect(rows(html)).toHaveLength(9);
  expect(html).toContain("Show all 30");
});

it("says so when no Task has a Dependency", () => {
  const html = render(snapshotOf([task("alone", 2)], []));
  expect(html).toContain("No Task in this Profile has a Dependency.");
  expect(html).not.toContain('data-section="critical-path"');
});
