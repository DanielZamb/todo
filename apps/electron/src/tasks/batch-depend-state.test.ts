import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import type { BatchEdgeReport, Bootstrap, Task } from "@todo/contract";
import { Task as TaskSchema } from "@todo/contract";
import {
  buildBatchEdgeRequest,
  captureBatchDependDrawn,
  formatBatchEdgeSummary,
  hasBatchDependDrifted,
  moveQueueItem,
  presentBatchEdgeResult,
  retainValidQueueItems,
  summarizeBatchEdgeReport,
  taskLabel,
  validateEdgeDraft,
} from "./batch-depend-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const at = "2026-11-21T00:00:00Z";
const profileId = TaskSchema.fields.profile_id.make("profile-1");
const projectId = "proj-1" as NonNullable<Task["project_id"]>;

const root = fixtureTask({
  id: TaskSchema.fields.id.make("t-root"),
  version: TaskSchema.fields.version.make(2),
  title: "Launch release",
  project_id: projectId,
});

const blocker = fixtureTask({
  id: TaskSchema.fields.id.make("t-blocker"),
  version: TaskSchema.fields.version.make(4),
  title: "Write changelog",
  status: "open",
});

const third = fixtureTask({
  id: TaskSchema.fields.id.make("t-third"),
  version: TaskSchema.fields.version.make(7),
  title: "QA signoff",
  status: "open",
});

function makeSnapshot(
  tasks: readonly Task[],
  seq = 10,
  generation = "G",
): ProfileSnapshot {
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: `${generation}/${seq}`,
    through: { generation, seq },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks: [...tasks],
    dependencies: [
      { profile_id: profileId, dependent_id: root.id, blocker_id: third.id },
    ],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [
        {
          id: projectId,
          name: "Ops",
          profile_id: profileId,
          created_at: at,
          updated_at: at,
          open_task_count: 1,
        },
      ],
      tags: [],
      counts: {
        all: tasks.length,
        today: 0,
        overdue: 0,
        scheduled: 0,
        inbox: 0,
      },
      views: { all: [], today: [], overdue: [], scheduled: [], inbox: [] },
      dependency_order: [],
      lightest_first: [],
    },
  } as unknown as Bootstrap);
}

it("captures drawn snapshot versions, edges, and detects drift", () => {
  const initial = makeSnapshot([blocker, root, third], 10);
  const drawn = captureBatchDependDrawn(initial, root.id);
  expect(drawn.tasks.map((t) => t.id)).toEqual([root.id, third.id, blocker.id]);
  expect(drawn.versions.get(root.id)).toBe(2);
  expect(drawn.edges.has(`${root.id}>${third.id}`)).toBe(true);
  expect(taskLabel(root, drawn.projectNames, root.id)).toBe(
    "Launch release (open · Ops · v2)",
  );

  expect(hasBatchDependDrifted(drawn, initial)).toBe(false);
  expect(hasBatchDependDrifted(drawn, makeSnapshot([root, blocker], 11))).toBe(
    true,
  );
  const appliedAt = { generation: "G", seq: 11 };
  expect(
    hasBatchDependDrifted(drawn, makeSnapshot([root, blocker], 11), appliedAt),
  ).toBe(false);
  expect(
    hasBatchDependDrifted(drawn, makeSnapshot([root, blocker], 12), appliedAt),
  ).toBe(true);
  expect(
    hasBatchDependDrifted(
      drawn,
      makeSnapshot([root, blocker], 11, "H"),
      appliedAt,
    ),
  ).toBe(true);
});

it("validates draft items, retains existing targets on reload, and reorders items", () => {
  const initial = makeSnapshot([root, blocker, third], 10);
  const drawn = captureBatchDependDrawn(initial, root.id);

  expect(validateEdgeDraft("depend", root.id, "", drawn, 0).ok).toBe(false);
  expect(
    validateEdgeDraft("depend", root.id, "missing" as Task["id"], drawn, 0).ok,
  ).toBe(false);
  expect(validateEdgeDraft("depend", root.id, blocker.id, drawn, 0).ok).toBe(
    true,
  );

  const items = [
    {
      id: 1,
      action: "depend" as const,
      dependentId: root.id,
      blockerId: blocker.id,
    },
    {
      id: 2,
      action: "undepend" as const,
      dependentId: root.id,
      blockerId: third.id,
    },
  ];
  expect(moveQueueItem(items, 0, 1).map((i) => i.id)).toEqual([2, 1]);
  expect(moveQueueItem(items, 0, -1).map((i) => i.id)).toEqual([1, 2]);

  const reloaded = captureBatchDependDrawn(
    makeSnapshot([root, blocker], 11),
    root.id,
  );
  expect(retainValidQueueItems(items, reloaded).map((i) => i.id)).toEqual([1]);
});

it("projects sequential drawn Versions accurately for mutations vs no-ops", () => {
  const drawn = captureBatchDependDrawn(
    makeSnapshot([root, blocker, third]),
    root.id,
  );
  const built = buildBatchEdgeRequest(
    drawn,
    [
      // Already linked -> no-op, stays at v2.
      { id: 1, action: "depend", dependentId: root.id, blockerId: third.id },
      // New link -> mutates v2 -> v3.
      { id: 2, action: "depend", dependentId: root.id, blockerId: blocker.id },
      // Next item on root sees projected v3.
      { id: 3, action: "undepend", dependentId: root.id, blockerId: third.id },
    ],
    true,
  );
  expect(built).toEqual({
    ok: true,
    request: {
      items: [
        {
          action: "depend",
          dependent_id: root.id,
          blocker_id: third.id,
          from_version: TaskSchema.fields.version.make(2),
        },
        {
          action: "depend",
          dependent_id: root.id,
          blocker_id: blocker.id,
          from_version: TaskSchema.fields.version.make(2),
        },
        {
          action: "undepend",
          dependent_id: root.id,
          blocker_id: third.id,
          from_version: TaskSchema.fields.version.make(3),
        },
      ],
      dry_run: true,
    },
  });
});

it("summarizes BatchEdgeReport and presents warnings, conflicts, cycles, and blocked rows", () => {
  type PreviewRow = Extract<
    BatchEdgeReport,
    { dry_run: true }
  >["results"][number];
  const gen = at as BatchEdgeReport["generated_at"];
  const addedWarning: PreviewRow = {
    index: 0,
    result: {
      generated_at: gen,
      dependent_id: root.id,
      blocker_id: blocker.id,
      from_version: TaskSchema.fields.version.make(2),
      to_version: TaskSchema.fields.version.make(3),
      outcome: "added",
      seq: 12,
      warnings: [
        {
          code: "redundant_dependency",
          message: "Implied",
          dependent_id: root.id,
          blocker_id: blocker.id,
          path: [blocker.id, third.id, root.id],
        },
      ],
      dry_run: true,
    },
  };
  const conflictRow: PreviewRow = {
    index: 1,
    exit_code: 4,
    error: {
      exit_code: 4,
      exit_meaning: "Conflict",
      generated_at: gen,
      code: "occ_conflict",
      message: "Task changed.",
      details: { current_version: TaskSchema.fields.version.make(5) },
    },
  };
  const cycleRow: PreviewRow = {
    index: 2,
    exit_code: 2,
    error: {
      exit_code: 2,
      exit_meaning: "validation or usage",
      generated_at: gen,
      code: "dependency_cycle",
      message: "Cycle",
      details: {
        dependent_id: root.id,
        blocker_id: blocker.id,
        path: [root.id, blocker.id, root.id],
      },
    },
  };

  const report: BatchEdgeReport = {
    generated_at: gen,
    dry_run: true,
    results: [addedWarning, conflictRow, cycleRow],
  };

  expect(summarizeBatchEdgeReport(report)).toEqual({
    added: 1,
    removed: 0,
    unchanged: 0,
    refused: 2,
    conflicts: 1,
    warnings: 1,
  });
  expect(formatBatchEdgeSummary(report)).toBe(
    "Preview: 1 would add, 0 would remove, 0 unchanged, 2 refused, 1 warning.",
  );

  const v0 = presentBatchEdgeResult(addedWarning, true, [root, blocker, third]);
  expect(v0.kind).toBe("applied");
  if (v0.kind === "applied") {
    expect(v0.label).toBe("Would add");
    expect(v0.versionText).toBe("v2 → v3");
    expect(v0.warnings).toHaveLength(1);
  }

  const v1 = presentBatchEdgeResult(conflictRow, true, [root, blocker, third]);
  expect(v1.kind).toBe("refused");
  if (v1.kind === "refused") {
    expect(v1.role).toBe("caution");
    expect(v1.isConflict).toBe(true);
    expect(v1.message).toContain("v5");
  }

  const v2 = presentBatchEdgeResult(cycleRow, true, [root, blocker, third]);
  expect(v2.kind).toBe("refused");
  if (v2.kind === "refused") {
    expect(v2.role).toBe("danger");
    expect(v2.loop).toBe(true);
    expect(v2.message).toContain("loop");
  }
});
