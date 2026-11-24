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

it("renders empty BatchDependPanel with offline notice and selectors", () => {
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
  expect(html).toContain("Dependencies are read-only while offline");
  expect(html).toContain("No Dependency changes queued yet.");
  expect(html).toContain('data-testid="dependency-batch-preview"');
  expect(html).toContain('data-testid="dependency-batch-apply"');
});

it("renders queued edges, conflict/cycle report outcomes, Done button, and unknown/refusal alerts", () => {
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
    ],
  };

  const appliedHtml = renderPanel({
    snapshot: makeSnapshot(9),
    root,
    canWrite: true,
    busy: false,
    write: noopWrite("idle"),
    onBack: () => {},
    initial: {
      items: [
        {
          id: 1,
          action: "depend",
          dependentId: root.id,
          blockerId: blocker.id,
        },
        {
          id: 2,
          action: "undepend",
          dependentId: blocker.id,
          blockerId: root.id,
        },
      ],
      report,
      applied: true,
    },
  });
  expect(appliedHtml).toContain(
    "Applied: 1 added, 0 removed, 0 unchanged, 1 refused.",
  );
  expect(appliedHtml).toContain('data-role="caution"');
  expect(appliedHtml).toContain("Current Version: v8");
  expect(appliedHtml).toContain(">Done<");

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
