import type { Bootstrap, Patch, ProfileCatalog } from "@todo/contract";

const instant = "2025-06-07T12:00:00Z";
const viewClock = { now: instant, day: "2025-06-07", time_zone: "UTC" };
export const profile = {
  id: "work",
  name: "Work",
  created_at: instant,
  updated_at: instant,
};

const task = {
  profile_id: "work",
  version: 1,
  description: null,
  project_id: "publish",
  scheduled_at: null,
  energy: 2,
  estimate_min: null,
  source: "fixture",
  tags: ["guide"],
  status: "open",
  occurrence: null,
  created_at: instant,
  updated_at: instant,
  completed_at: null,
  deleted_at: null,
} as const;

export const draft = {
  ...task,
  id: "draft",
  title: "Draft",
  priority: "P1",
  due_at: { kind: "date", date: "2025-06-07" },
} as const;
const publish = {
  ...task,
  id: "publish",
  title: "Publish",
  priority: "P3",
  due_at: null,
} as const;
export const edge = {
  profile_id: "work",
  dependent_id: "publish",
  blocker_id: "draft",
};
const draftGraph = {
  task_id: "draft",
  ready: true,
  blocked: false,
  open_blocker_count: 0,
  remaining_energy: { energy: 2, unweighted: 0 },
};
const blockedPublish = {
  task_id: "publish",
  ready: false,
  blocked: true,
  open_blocker_count: 1,
  remaining_energy: { energy: 4, unweighted: 0 },
};
const readyPublish = {
  task_id: "publish",
  ready: true,
  blocked: false,
  open_blocker_count: 0,
  remaining_energy: { energy: 2, unweighted: 0 },
};

export const catalog = {
  profile,
  projects: [
    {
      id: "publish",
      profile_id: "work",
      name: "Publish",
      created_at: instant,
      updated_at: instant,
      open_task_count: 2,
    },
  ] as const,
  tags: [
    { id: "guide", profile_id: "work", name: "Guide", open_task_count: 2 },
  ] as const,
  counts: { all: 2, today: 1, overdue: 0, scheduled: 0, inbox: 1 },
  views: {
    all: [
      { name: "P1", task_ids: ["draft"] },
      { name: "P2", task_ids: [] },
      { name: "P3", task_ids: ["publish"] },
      { name: "P4", task_ids: [] },
    ],
    today: [
      { name: "Overdue", task_ids: [] },
      { name: "Due today", task_ids: ["draft"] },
      { name: "Scheduled today", task_ids: [] },
    ],
    overdue: [{ name: "Overdue", task_ids: [] }],
    scheduled: [{ name: "Scheduled", task_ids: [] }],
    inbox: [{ name: "Inbox", task_ids: ["publish"] }],
  },
  dependency_order: ["draft", "publish"],
  lightest_first: ["draft", "publish"],
} satisfies typeof ProfileCatalog.Encoded;

export const bootstrap = {
  kind: "bootstrap",
  profile_id: "work",
  cursor: "cut-blue",
  through: { generation: "generation-A", seq: 2 },
  view_clock: viewClock,
  tasks: [draft, publish],
  dependencies: [edge],
  graph: [draftGraph, blockedPublish],
  catalog,
} satisfies typeof Bootstrap.Encoded;

const afterDelete = {
  ...catalog,
  projects: [{ ...catalog.projects[0], open_task_count: 1 }],
  tags: [{ ...catalog.tags[0], open_task_count: 1 }],
  counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
  views: {
    ...catalog.views,
    all: [
      { name: "P1", task_ids: [] },
      catalog.views.all[1],
      catalog.views.all[2],
      catalog.views.all[3],
    ],
    today: [
      { name: "Overdue", task_ids: [] },
      { name: "Due today", task_ids: [] },
      { name: "Scheduled today", task_ids: [] },
    ],
  },
  dependency_order: ["publish"],
  lightest_first: ["publish"],
} satisfies typeof ProfileCatalog.Encoded;

export const deletion = {
  kind: "patch",
  profile_id: "work",
  predecessor: "cut-blue",
  cursor: "cut-yellow",
  through: { generation: "generation-A", seq: 7 },
  view_clock: viewClock,
  tasks: { upserted: [], removed: ["draft"] },
  dependencies: { added: [], removed: [edge] },
  graph: { upserted: [readyPublish], removed: ["draft"] },
  catalog: afterDelete,
} satisfies typeof Patch.Encoded;

export const emptyChanges = {
  tasks: { upserted: [], removed: [] },
  dependencies: { added: [], removed: [] },
  graph: { upserted: [], removed: [] },
};

export const unchanged = {
  kind: "patch",
  profile_id: "work",
  predecessor: "cut-yellow",
  cursor: "cut-green",
  through: { generation: "generation-A", seq: 12 },
  view_clock: viewClock,
  ...emptyChanges,
} satisfies typeof Patch.Encoded;

export const finalRead = {
  kind: "bootstrap",
  profile_id: "work",
  cursor: "cut-green",
  through: { generation: "generation-A", seq: 12 },
  view_clock: viewClock,
  tasks: [publish],
  dependencies: [],
  graph: [readyPublish],
  catalog: afterDelete,
} satisfies typeof Bootstrap.Encoded;

const nextDayCatalog = {
  ...catalog,
  counts: { all: 2, today: 1, overdue: 1, scheduled: 0, inbox: 1 },
  views: {
    ...catalog.views,
    today: [
      { name: "Overdue", task_ids: ["draft"] },
      { name: "Due today", task_ids: [] },
      { name: "Scheduled today", task_ids: [] },
    ],
    overdue: [{ name: "Overdue", task_ids: ["draft"] }],
  },
} satisfies typeof ProfileCatalog.Encoded;

export const nextDay = {
  kind: "patch",
  profile_id: "work",
  cursor: "cut-silver",
  predecessor: "cut-blue",
  through: { generation: "generation-A", seq: 2 },
  view_clock: {
    now: "2025-06-08T12:00:00Z",
    day: "2025-06-08",
    time_zone: "UTC",
  },
  ...emptyChanges,
  catalog: nextDayCatalog,
} satisfies typeof Patch.Encoded;

export const newZone = {
  kind: "patch",
  profile_id: "work",
  cursor: "cut-gold",
  predecessor: "cut-silver",
  through: { generation: "generation-A", seq: 2 },
  view_clock: {
    now: "2025-06-08T12:00:00Z",
    day: "2025-06-08",
    time_zone: "America/Bogota",
  },
  ...emptyChanges,
  catalog: nextDayCatalog,
} satisfies typeof Patch.Encoded;

export const replacement = {
  ...finalRead,
  cursor: "cut-red",
  through: { generation: "generation-B", seq: 14 },
} satisfies typeof Bootstrap.Encoded;

export const deletedTask = { ...draft, deleted_at: instant };
