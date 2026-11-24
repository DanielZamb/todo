import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { ProfilesProjectsBody } from "./profiles-projects.tsx";
import {
  buildFallbackProfileLoad,
  buildProfileLoad,
  computeLoadScale,
  hasOverdueDue,
  profileCallouts,
  projectLoads,
  snapshotToTaskLoads,
} from "./profiles-projects-state.ts";

const at = "2026-11-24T12:00:00Z";
const profileId = Task.fields.profile_id.make("work-id");
const pOps = "proj-ops" as NonNullable<Task["project_id"]>;
const pEmpty = "proj-empty" as NonNullable<Task["project_id"]>;

const t1 = fixtureTask({
  id: Task.fields.id.make("task-a"),
  profile_id: profileId,
  project_id: pOps,
  priority: "P1",
  energy: 5,
  due_at: { kind: "date", date: "2026-11-20" as never },
});
const t2 = fixtureTask({
  id: Task.fields.id.make("task-b"),
  profile_id: profileId,
  project_id: null,
  priority: "P2",
  energy: null,
  due_at: { kind: "date", date: "2026-11-25" as never },
});

const snap = profileSnapshotFromBootstrap({
  kind: "bootstrap",
  profile_id: profileId,
  cursor: "G/1",
  through: { generation: "G", seq: 1 },
  view_clock: { now: at, day: "2026-11-24", time_zone: "UTC" },
  tasks: [t1, t2],
  dependencies: [
    {
      profile_id: profileId,
      dependent_id: t2.id,
      blocker_id: t1.id,
      created_at: at,
    },
  ],
  graph: [
    {
      task_id: t1.id,
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 5, unweighted: 0 },
    },
    {
      task_id: t2.id,
      ready: false,
      blocked: true,
      open_blocker_count: 1,
      remaining_energy: { energy: 5, unweighted: 1 },
    },
  ],
  catalog: {
    profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
    projects: [
      {
        id: pEmpty,
        name: "Empty",
        profile_id: profileId,
        created_at: at,
        updated_at: at,
        open_task_count: 0,
      },
      {
        id: pOps,
        name: "Ops",
        profile_id: profileId,
        created_at: at,
        updated_at: at,
        open_task_count: 1,
      },
    ],
    tags: [],
    counts: { all: 2, today: 0, overdue: 1, scheduled: 0, inbox: 1 },
    views: {
      all: [{ name: "P1", task_ids: [t1.id, t2.id] }],
      today: [],
      overdue: [{ name: "Overdue", task_ids: [t1.id] }],
      scheduled: [],
      inbox: [{ name: "Inbox", task_ids: [t2.id] }],
    },
    dependency_order: [t1.id, t2.id],
    lightest_first: [t2.id, t1.id],
  },
} as unknown as Bootstrap);

it("aggregates Task loads, sorts No Project last, and marks Most overdue callout with important tone", () => {
  expect(hasOverdueDue("2026-11-23", "2026-11-24")).toBe(true);
  expect(hasOverdueDue("2026-11-24", "2026-11-24")).toBe(false);

  const tasks = snapshotToTaskLoads(snap);
  expect(tasks).toHaveLength(2);
  const projects = projectLoads(
    tasks,
    [
      { id: pEmpty, name: "Empty" },
      { id: pOps, name: "Ops" },
    ],
    "2026-11-24",
  );
  expect(projects.map((p) => p.name)).toEqual(["Ops", "Empty", "No Project"]);
  expect(projects[0]?.id).toBe(pOps);
  expect(projects[0]?.overdue).toBe(1);
  expect(projects[2]?.blocked).toBe(1);
  expect(projects[2]?.unweighted).toBe(1);

  const workLoad = buildProfileLoad({
    id: profileId,
    name: "Work",
    isActive: true,
    tasks,
    projects: [
      { id: pEmpty, name: "Empty" },
      { id: pOps, name: "Ops" },
    ],
    todayDay: "2026-11-24",
  });
  const callouts = profileCallouts([workLoad]);
  const overdueCallout = callouts.find((c) => c.id === "most-overdue");
  expect(overdueCallout).toEqual(
    expect.objectContaining({
      label: "Most overdue",
      value: "1",
      detail: "Work",
      tone: "important",
    }),
  );
  expect(computeLoadScale([workLoad]).open).toBe(2);
});

it("renders ProfilesProjectsBody with purple callout, Project ids, fallback Project names, and clean CSS tokens", () => {
  const workLoad = buildProfileLoad({
    id: profileId,
    name: "Work",
    isActive: true,
    tasks: snapshotToTaskLoads(snap),
    projects: [
      { id: pEmpty, name: "Empty" },
      { id: pOps, name: "Ops" },
    ],
    todayDay: "2026-11-24",
  });
  const fallbackPersonal = buildFallbackProfileLoad({
    entry: {
      id: "personal-id" as never,
      name: "Personal",
      open_task_count: 3,
      projects: [{ id: "home-proj" as never, name: "Home" }],
    },
    isActive: false,
    message: "Tasks unavailable; showing Project names.",
  });

  const html = renderToStaticMarkup(
    <Dialog open>
      <ProfilesProjectsBody
        status="ready"
        profiles={[workLoad, fallbackPersonal]}
        callouts={profileCallouts([workLoad, fallbackPersonal])}
        canRetry={false}
        canWrite={true}
        busy={false}
        onRetry={() => {}}
        onClose={() => {}}
      />
    </Dialog>,
  );

  expect(html).toContain("Profiles and Projects");
  expect(html).toContain('data-callout-id="most-overdue"');
  expect(html).toContain('data-tone="important"');
  expect(html).toContain("work-id");
  expect(html).toContain("proj-ops");
  expect(html).toContain("Home (home-proj)");
  expect(html).toContain("Tasks unavailable; showing Project names.");

  const emptyHtml = renderToStaticMarkup(
    <Dialog open>
      <ProfilesProjectsBody
        status="ready"
        profiles={[]}
        callouts={[]}
        error={undefined}
        canRetry={false}
        canWrite={false}
        busy={false}
        onRetry={() => {}}
        onClose={() => {}}
      />
    </Dialog>,
  );
  expect(emptyHtml).toContain("No Profiles");

  const offlineHtml = renderToStaticMarkup(
    <Dialog open>
      <ProfilesProjectsBody
        status="ready"
        profiles={[]}
        callouts={[]}
        error="Offline (read only)"
        canRetry={true}
        canWrite={false}
        busy={false}
        onRetry={() => {}}
        onClose={() => {}}
      />
    </Dialog>,
  );
  expect(offlineHtml).toContain("Offline (read only)");
  expect(offlineHtml).toContain("profiles-projects-retry");
});
