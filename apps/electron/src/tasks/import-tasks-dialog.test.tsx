import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type Bootstrap, type ImportReport, Task } from "@todo/contract";
import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ImportTasksDialogBody,
  type ImportTasksInitialState,
} from "./import-tasks-dialog.tsx";
import { fixtureTask } from "./task-fixture.ts";

const at = "2026-11-21T00:00:00Z";
const profileId = Task.fields.profile_id.make("profile-1");
const trackedTask = fixtureTask({
  id: Task.fields.id.make("t-tracked"),
  version: Task.fields.version.make(3),
  external_id: "crm:1040",
  title: "Ship pricing page",
  status: "open",
});

function makeSnapshot(seq = 20): ProfileSnapshot {
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: `G/${seq}`,
    through: { generation: "G", seq },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks: [trackedTask],
    dependencies: [],
    graph: [],
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [],
      tags: [],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: { all: [], today: [], overdue: [], scheduled: [], inbox: [] },
      dependency_order: [],
      lightest_first: [],
    },
  } as unknown as Bootstrap);
}

const idleWrite = {
  state: { kind: "idle" },
  submit: () => true,
  reset: () => {},
  surface: { current: null },
  receipt: { current: null },
} as never;

function renderBody(
  snapshot: ProfileSnapshot,
  initial?: ImportTasksInitialState,
) {
  return renderToStaticMarkup(
    <Dialog open>
      <DialogContent>
        <ImportTasksDialogBody
          snapshot={snapshot}
          canWrite
          pending={false}
          write={idleWrite}
          onClose={() => {}}
          initial={initial}
        />
      </DialogContent>
    </Dialog>,
  );
}

it("renders FileInput dropzone, secondary JSON disclosure, schema table, and styled Task preview rows", () => {
  const sourceText = JSON.stringify([
    {
      external_id: "crm:1040",
      title: "Ship pricing page",
      priority: "P1",
      energy: 5,
      estimate_min: 120,
      due_at: { kind: "date", date: "2026-11-19" },
      custom_flag: "yes",
    },
    {
      external_id: "crm:1041",
      title: "Ready item",
      priority: "P2",
      energy: 3,
    },
  ]);

  const html = renderBody(makeSnapshot(20), {
    sourceText,
    fileName: "crm-sync.json",
  });
  expect(html).toContain('data-slot="file-input-dropzone"');
  expect(html).toContain("Load sample");
  expect(html).toContain('data-slot="collapsible-trigger"');
  expect(html).toContain('aria-label="Import JSON items"');
  expect(html).toContain("Close missing tracked Tasks (1 candidates)");
  expect(html).toContain('aria-label="Schema"');
  expect(html).toContain("custom_flag");
  expect(html).toContain('data-unknown="true"');
  expect(html).toContain("Not a Task field");
  expect(html).toContain('class="import-coverage"');
  expect(html).toContain('class="import-task-row"');
  expect(html).toContain("Energy 5 of 5");
  expect(html).toContain("Due Nov 19");
  expect(html).toContain('data-state="rejected"');
});

it("renders colored outcome bar, deduplicated summary, zero self-stale banner, and primary Done CTA after Apply", () => {
  const report: ImportReport = {
    generated_at: at as ImportReport["generated_at"],
    dry_run: false,
    operation_position: {
      generation: "G" as NonNullable<
        ImportReport["operation_position"]
      >["generation"],
      seq: 25,
    },
    items: [
      {
        external_id: "crm:1040",
        task_id: trackedTask.id,
        from_version: Task.fields.version.make(3),
        changed_fields: ["title"],
        outcome: "updated",
      },
      {
        external_id: "crm:1041",
        task_id: null,
        from_version: null,
        changed_fields: [],
        outcome: "created",
      },
      {
        external_id: "crm:1042",
        task_id: null,
        from_version: null,
        changed_fields: [],
        outcome: "rejected",
        error: {
          exit_code: 2,
          exit_meaning: "validation or usage",
          code: "title_required",
          message: "Title required.",
        },
      },
    ],
    totals: { created: 1, updated: 1, unchanged: 0, rejected: 1 },
  };

  const sourceText = JSON.stringify([
    { external_id: "crm:1040", title: "Ship pricing page", priority: "P1" },
    { external_id: "crm:1041", title: "Created Task", priority: "P2" },
    { external_id: "crm:1042", title: "" },
  ]);

  const appliedHtml = renderBody(makeSnapshot(25), {
    drawnThrough: { generation: "G", seq: 20 },
    sourceText,
    fileName: "crm-sync.json",
    report,
    applied: true,
  });

  const summary = "1 created, 1 updated, 0 unchanged, 1 rejected.";
  expect(appliedHtml.split(summary).length - 1).toBe(1);
  expect(appliedHtml).toContain('class="import-outcome-bar"');
  expect(appliedHtml).toContain('data-outcome="created"');
  expect(appliedHtml).toContain('data-outcome="updated"');
  expect(appliedHtml).toContain('data-outcome="rejected"');
  expect(appliedHtml).not.toContain("New changes arrived in this Profile");
  expect(appliedHtml).toContain('data-testid="import-tasks-done"');
  expect(appliedHtml).toContain('data-variant="solid"');
  expect(appliedHtml).not.toContain(">Import<");

  const driftedLaterHtml = renderBody(makeSnapshot(26), {
    drawnThrough: { generation: "G", seq: 20 },
    sourceText,
    fileName: "crm-sync.json",
    report,
    applied: true,
  });
  expect(driftedLaterHtml).toContain("New changes arrived in this Profile");
});

const loadText = async (path: string) => {
  const url = new URL(path, import.meta.url);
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

it("keeps the Import schema table bounded inside Compact dialog widths", async () => {
  const css = await loadText("./batch-dialogs.css");
  const compactMedia = css.slice(css.indexOf("@media (max-width: 720px)"));
  expect(compactMedia).toContain(".import-schema");
  expect(compactMedia).toContain("overflow-x: auto");
  expect(compactMedia).toContain(".import-schema-table");
  expect(compactMedia).toContain("table-layout: fixed");
  expect(compactMedia).toContain("overflow-wrap: anywhere");
});

it("shows the close-missing scope only while Close missing is on, and the Snapshot of a finished Import", () => {
  const sourceText = '[{"external_id":"new-1","title":"New"}]';
  const plain = renderBody(makeSnapshot(), { sourceText });
  expect(plain).toContain("Keep Dependencies the file does not list");
  expect(plain).not.toContain("Close missing Tasks in Project");

  const scoped = renderBody(makeSnapshot(), {
    sourceText,
    options: { closeMissing: true, closePrefix: "other:" },
  });
  expect(scoped).toContain("Close missing Tasks in Project");
  expect(scoped).toContain("(0 candidates)");
  expect(
    renderBody(makeSnapshot(), {
      sourceText,
      options: { closeMissing: true, closePrefix: "crm:" },
    }),
  ).toContain("(1 candidates)");

  const snapshot_id = "0b8f7c52-3f0e-4a53-9f1b-5a5a1d0c7e11";
  const report = {
    generated_at: at,
    dry_run: false,
    items: [],
    totals: { created: 0, updated: 0, unchanged: 0, rejected: 0 },
    snapshot_id,
  } as unknown as ImportReport;
  expect(
    renderBody(makeSnapshot(), { sourceText, report, applied: true }),
  ).toContain(snapshot_id);
});
