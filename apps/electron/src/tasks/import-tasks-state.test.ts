import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, type ImportReport, Task } from "@todo/contract";
import { importCloseScope } from "./import-tasks-options.tsx";
import {
  extractImportRowSignals,
  importOutcomeSegments,
  summarizeImportSchema,
} from "./import-tasks-schema.ts";
import {
  buildImportRequest,
  captureImportDrawn,
  hasImportSnapshotDrifted,
  importReportSummary,
  importRowsByExternalId,
  parseImportDocument,
} from "./import-tasks-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const at = "2026-11-21T00:00:00Z";
const profileId = Task.fields.profile_id.make("profile-1");

const openSynced = fixtureTask({
  id: Task.fields.id.make("t-open"),
  version: Task.fields.version.make(4),
  external_id: "ext-existing",
  status: "open",
  title: "Existing open",
});

const doneSynced = fixtureTask({
  id: Task.fields.id.make("t-done"),
  version: Task.fields.version.make(2),
  external_id: "ext-done",
  status: "done",
  title: "Completed synced",
});

function makeSnapshot(tasks: readonly Task[], seq = 20): ProfileSnapshot {
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: `G/${seq}`,
    through: { generation: "G", seq },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks: [...tasks],
    dependencies: [],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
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

it("indexes drawn tracked tasks and only includes open or snoozed items as close candidates", () => {
  const snapshot = makeSnapshot([openSynced, doneSynced], 20);
  const drawn = captureImportDrawn(snapshot);
  expect(drawn.byExternalId.get("ext-existing")?.version).toBe(4);
  expect(drawn.openWithExternalId.map((t) => t.id)).toEqual([openSynced.id]);
  expect(hasImportSnapshotDrifted(drawn, makeSnapshot([openSynced], 21))).toBe(
    true,
  );
  const appliedAt = { generation: "G", seq: 21 };
  expect(
    hasImportSnapshotDrifted(drawn, makeSnapshot([openSynced], 21), appliedAt),
  ).toBe(false);
  expect(
    hasImportSnapshotDrifted(drawn, makeSnapshot([openSynced], 22), appliedAt),
  ).toBe(true);
});

it("flags unknown fields, duplicates, invalid dates/priorities, and blocks unsafe requests", () => {
  const drawn = captureImportDrawn(makeSnapshot([openSynced]));
  const doc = parseImportDocument(
    JSON.stringify([
      {
        external_id: "ext-bad-1",
        title: "Unknown field",
        bogus_key: 123,
        priority: "P9",
      },
      {
        external_id: "ext-dup",
        title: "First",
        due_at: { kind: "date", date: "2026-02-30" },
      },
      {
        external_id: "ext-dup",
        title: "Second",
        task_id: "   ",
        tags: [123],
      },
    ]),
    drawn,
  );
  expect(doc.ok).toBe(true);
  if (doc.ok) {
    expect(doc.unknownFields).toEqual(["bogus_key"]);
    expect(doc.invalidCount).toBe(3);
    expect(doc.rows[0]?.errors.join(" ")).toContain("bogus_key");
    expect(doc.rows[1]?.errors.join(" ")).toContain("Duplicate external_id");
    expect(doc.rows[2]?.errors.join(" ")).toContain("task_id");
    expect(doc.rows[2]?.errors.join(" ")).toContain("tags");
    expect(
      buildImportRequest(doc, { dryRun: true, closeMissing: false }).ok,
    ).toBe(false);
  }
});

it("stamps matched drawn from_version when omitted while keeping explicit versions and builds close_missing_candidates", () => {
  const drawn = captureImportDrawn(makeSnapshot([openSynced, doneSynced]));
  const doc = parseImportDocument(
    JSON.stringify({
      file_name: "sync.json",
      items: [
        { external_id: "ext-existing", title: "Updated via external id" },
        { external_id: "ext-done", from_version: null, status: "open" },
        { external_id: "ext-brand-new", title: "New item" },
      ],
    }),
    drawn,
  );
  expect(doc.ok).toBe(true);
  if (doc.ok) {
    expect(doc.invalidCount).toBe(0);
    const built = buildImportRequest(doc, {
      dryRun: false,
      closeMissing: true,
    });
    expect(built).toEqual({
      ok: true,
      request: {
        file_name: "sync.json",
        items: [
          {
            external_id: "ext-existing",
            title: "Updated via external id",
            from_version: 4,
          },
          { external_id: "ext-done", from_version: null, status: "open" },
          { external_id: "ext-brand-new", title: "New item" },
        ],
        dry_run: false,
        close_missing: true,
        close_missing_candidates: [
          {
            external_id: "ext-existing",
            task_id: openSynced.id,
            from_version: 4,
          },
        ],
      },
    });
  }
});

it("allows empty items list when close_missing is enabled with tracked open candidates", () => {
  const drawn = captureImportDrawn(makeSnapshot([openSynced]));
  const doc = parseImportDocument("[]", drawn);
  expect(doc.ok).toBe(true);
  if (doc.ok) {
    expect(
      buildImportRequest(doc, { dryRun: false, closeMissing: false }).ok,
    ).toBe(false);
    expect(
      buildImportRequest(doc, { dryRun: true, closeMissing: true }).ok,
    ).toBe(true);
  }
});

it("formats import report summaries and indexes rows by external_id", () => {
  const report: ImportReport = {
    generated_at: at as ImportReport["generated_at"],
    dry_run: true,
    items: [
      {
        external_id: "ext-existing",
        task_id: openSynced.id,
        from_version: Task.fields.version.make(4),
        changed_fields: ["title"],
        outcome: "updated",
      },
    ],
    totals: { created: 0, updated: 1, unchanged: 0, rejected: 0 },
  };
  expect(importReportSummary(report)).toBe(
    "Preview: 0 created, 1 updated, 0 unchanged, 0 rejected.",
  );
  expect(importRowsByExternalId(report).get("ext-existing")?.outcome).toBe(
    "updated",
  );
  expect(importOutcomeSegments(report)).toEqual([
    { outcome: "created", count: 0, label: "0 created" },
    { outcome: "updated", count: 1, label: "1 updated" },
    { outcome: "unchanged", count: 0, label: "0 unchanged" },
    { outcome: "rejected", count: 0, label: "0 rejected" },
  ]);
});

it("summarizes import schema fields, unknown keys, and task signals without synthetic from_version", () => {
  const drawn = captureImportDrawn(makeSnapshot([openSynced]));
  const doc = parseImportDocument(
    JSON.stringify([
      {
        external_id: "ext-existing",
        title: "Ship pricing page",
        priority: "P1",
        energy: 5,
        estimate_min: 120,
        project_name: "Website",
        tag_names: ["launch"],
        due_at: { kind: "date", date: "2026-11-19" },
        custom_flag: true,
      },
    ]),
    drawn,
  );
  expect(doc.ok).toBe(true);
  if (doc.ok) {
    const schema = summarizeImportSchema(doc.rows);
    expect(schema.some((f) => f.key === "from_version")).toBe(false);
    const titleField = schema.find((f) => f.key === "title");
    expect(titleField).toMatchObject({
      known: true,
      targetLabel: "Title",
      percent: 100,
    });
    const customField = schema.find((f) => f.key === "custom_flag");
    expect(customField).toMatchObject({
      known: false,
      targetLabel: null,
      sample: "true",
    });
    const first = doc.rows[0];
    expect(first).toBeDefined();
    if (first) {
      expect(extractImportRowSignals(first)).toEqual({
        priority: "P1",
        energy: 5,
        estimateMin: 120,
        dueText: "Nov 19",
        scheduledText: undefined,
        projectName: "Website",
        tags: ["launch"],
        isClosed: false,
      });
    }
  }
});

it("closes only the drawn Tasks in the scope, and sends the scope and the additive Dependency mode", () => {
  const tracked = (id: string, external_id: string, project_id: string) =>
    fixtureTask({
      id: Task.fields.id.make(id),
      external_id,
      project_id: project_id as NonNullable<Task["project_id"]>,
      status: "open",
    });
  const drawn = captureImportDrawn(
    makeSnapshot([
      tracked("t-1", "plan-1", "launch"),
      tracked("t-2", "plan-2", "sales"),
      tracked("t-3", "crm-1", "launch"),
    ]),
  );
  const closeScope = importCloseScope({
    closeMissing: true,
    closeProjectId: "launch",
    closePrefix: "plan-",
    addDependencies: true,
  });
  const doc = parseImportDocument("[]", drawn, undefined, closeScope);
  if (!doc.ok) throw new Error(doc.error);
  expect(doc.closeCandidates.map(({ task_id }) => task_id)).toEqual(["t-1"]);
  const built = buildImportRequest(doc, {
    dryRun: true,
    closeMissing: true,
    closeScope,
    addDependencies: true,
  });
  expect(built).toMatchObject({
    ok: true,
    request: {
      close_missing_scope: {
        project_id: "launch",
        external_id_prefix: "plan-",
      },
      depends_on_mode: "add",
    },
  });
  expect(
    importCloseScope({
      closeMissing: true,
      closeProjectId: "",
      closePrefix: " ",
      addDependencies: false,
    }),
  ).toBeUndefined();
});
