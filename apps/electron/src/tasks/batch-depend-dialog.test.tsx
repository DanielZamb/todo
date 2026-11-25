import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type BatchEdgeReport, type Bootstrap, Task } from "@todo/contract";
import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import { BatchDependPanel } from "./batch-depend-dialog.tsx";
import { fixtureTask } from "./task-fixture.ts";

const at = "2026-11-21T00:00:00Z";
const profileId = Task.fields.profile_id.make("profile-1");

const root = fixtureTask({
  id: Task.fields.id.make("t-root"),
  version: Task.fields.version.make(2),
  title: "Prepare launch notes",
});

const blocker = fixtureTask({
  id: Task.fields.id.make("t-blk"),
  version: Task.fields.version.make(4),
  title: "Review changelog",
});

function makeSnapshot(seq = 5): ProfileSnapshot {
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: `G/${seq}`,
    through: { generation: "G", seq },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks: [root, blocker],
    dependencies: [],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 2, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
      views: { all: [], today: [], overdue: [], scheduled: [], inbox: [] },
      dependency_order: [],
      lightest_first: [],
    },
  } as unknown as Bootstrap);
}

const noopWrite = (
  kind: "idle" | "unknown" | "stale_scope" | "refused" = "idle",
) =>
  ({
    state:
      kind === "unknown"
        ? {
            kind: "unknown",
            code: "write_outcome_unknown",
            reason: "Outcome unknown. Check History first.",
            recovery: { kind: "history" },
          }
        : kind === "stale_scope"
          ? { kind: "stale_scope" }
          : kind === "refused"
            ? {
                kind: "refused",
                reason: "Batch write refused",
                current: null,
                refusal: {} as never,
              }
            : { kind: "idle" },
    submit: () => true,
    reset: () => {},
    surface: { current: null },
    receipt: { current: null },
  }) as never;

const renderPanel = (props: Parameters<typeof BatchDependPanel>[0]) =>
  renderToStaticMarkup(
    <Dialog open>
      <DialogContent>
        <BatchDependPanel {...props} />
      </DialogContent>
    </Dialog>,
  );

it("renders empty BatchDependPanel with SegmentedControl and searchable Combobox selectors", () => {
  const html = renderPanel({
    snapshot: makeSnapshot(),
    root,
    canWrite: false,
    busy: false,
    write: noopWrite("idle"),
    onBack: () => {},
  });
  expect(html).toContain("Batch dependencies");
  expect(html).toContain("Prepare launch notes");
  expect(html).toContain('data-slot="segmented-control"');
  expect(html).toContain("Add dependency");
  expect(html).toContain("Remove dependency");
  expect(html).not.toContain('data-slot="radio"');
  expect(html).toContain('data-slot="combobox-input"');
  expect(html).toContain('aria-label="Dependent Task"');
  expect(html).toContain('aria-label="Blocker Task"');
  expect(html).not.toContain("<select");
  expect(html).toContain("Dependencies are read-only while offline");
  expect(html).toContain("No Dependency changes queued yet.");
  expect(html).toContain('data-testid="dependency-batch-preview"');
  expect(html).toContain('data-testid="dependency-batch-apply"');
});

it("deduplicates summary, suppresses self-stale banner, promotes Done, and preserves loop cards", () => {
  const gen = at as BatchEdgeReport["generated_at"];
  const report: BatchEdgeReport = {
    generated_at: gen,
    dry_run: false,
    operation_position: {
      generation: "G" as NonNullable<
        Extract<BatchEdgeReport, { dry_run: false }>["operation_position"]
      >["generation"],
      seq: 9,
    },
    results: [
      {
        index: 0,
        result: {
          generated_at: gen,
          dependent_id: root.id,
          blocker_id: blocker.id,
          from_version: Task.fields.version.make(2),
          to_version: Task.fields.version.make(3),
          outcome: "added",
          seq: 9,
          warnings: [],
        },
      },
      {
        index: 1,
        exit_code: 4,
        error: {
          exit_code: 4,
          exit_meaning: "Conflict",
          generated_at: gen,
          code: "occ_conflict",
          message: "Version stale",
          details: { current_version: Task.fields.version.make(8) },
        },
      },
      {
        index: 2,
        exit_code: 2,
        error: {
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: gen,
          code: "dependency_cycle",
          message: "Cycle detected",
          details: {
            dependent_id: root.id,
            blocker_id: blocker.id,
            path: [root.id, blocker.id, root.id],
          },
        },
      },
    ],
  };

  const summary = "Applied: 1 added, 0 removed, 0 unchanged, 2 refused.";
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
      dependentId: blocker.id,
      blockerId: root.id,
    },
    {
      id: 3,
      action: "depend" as const,
      dependentId: blocker.id,
      blockerId: root.id,
    },
  ];

  const appliedHtml = renderPanel({
    snapshot: makeSnapshot(9),
    root,
    canWrite: true,
    busy: false,
    write: noopWrite("idle"),
    onBack: () => {},
    initial: {
      drawnThrough: { generation: "G", seq: 5 },
      items,
      report,
      applied: true,
    },
  });
  expect(appliedHtml.split(summary).length - 1).toBe(1);
  expect(appliedHtml).not.toContain("New changes arrived in this Profile");
  expect(appliedHtml).toContain('data-role="caution"');
  expect(appliedHtml).toContain('data-role="danger"');
  expect(appliedHtml).toContain('data-loop="true"');
  expect(appliedHtml).toContain("Current Version: v8");
  expect(appliedHtml).toContain('data-testid="dependency-batch-done"');
  expect(appliedHtml).toContain('data-variant="solid"');
  expect(appliedHtml).not.toContain('data-testid="dependency-batch-apply"');

  const driftedLaterHtml = renderPanel({
    snapshot: makeSnapshot(10),
    root,
    canWrite: true,
    busy: false,
    write: noopWrite("idle"),
    onBack: () => {},
    initial: {
      drawnThrough: { generation: "G", seq: 5 },
      items,
      report,
      applied: true,
    },
  });
  expect(driftedLaterHtml).toContain("New changes arrived in this Profile");

  const unknownHtml = renderPanel({
    snapshot: makeSnapshot(),
    root,
    canWrite: true,
    busy: false,
    write: noopWrite("unknown"),
    onBack: () => {},
  });
  expect(unknownHtml).toContain("Outcome unknown. Check History first.");
});
