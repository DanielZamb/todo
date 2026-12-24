// Generated with the step list of http-m65-delete. The plan table of its steps: each step planned exactly,
// with its literal path, headers, body and statuses pinned and the body fields it may not carry named.
import type { M63CliPlan } from "./oracle-m63-cli-plans.ts";
import { type M63Plan, pinned, plan, without } from "./oracle-m63-plan.ts";

export const m65DeletePlans: readonly M63Plan[] = [
  without(
    pinned(
      plan(
        "dl-create-b0",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-0" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-create-b1",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-1" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-create-b2",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-gone" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-create-a0",
        "request",
        "POST",
        ["profiles", "m63-a", "tasks"],
        "owner",
      ),
      { json: { title: "m65-a0" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-delete-b2",
        "request",
        "DELETE",
        ["profiles", "m63-b", "tasks", null],
        "owner",
      ),
      { query: { from_version: "1" } },
    ),
    ["json", "body"],
  ),
  plan("dl-files-before", "snapshot-files"),
  without(
    pinned(
      plan("dl-dry", "request", "DELETE", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  plan("dl-files-dry", "snapshot-files"),
  without(
    plan("dl-other-profiles-before", "request", "GET", ["profiles"], "other"),
    ["json", "body"],
  ),
  without(
    pinned(
      plan("dl-apply", "request", "DELETE", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: false } },
    ),
    ["body"],
  ),
  plan("dl-files-after", "snapshot-files"),
  without(plan("dl-other-after", "request", "GET", ["profiles"], "other"), [
    "json",
    "body",
  ]),
  without(
    plan("dl-writer-profiles", "request", "GET", ["profiles"], "writer"),
    ["json", "body"],
  ),
  without(
    plan("dl-unscoped-profiles", "request", "GET", ["profiles"], "unscoped"),
    ["json", "body"],
  ),
  without(plan("dl-owner-profiles", "request", "GET", ["profiles"], "owner"), [
    "json",
    "body",
  ]),
  without(
    pinned(
      plan("dl-again-apply", "probe", "DELETE", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: false }, statuses: [404] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan("dl-again-dry", "probe", "DELETE", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: true }, statuses: [404] },
    ),
    ["body"],
  ),
  plan("dl-rows-auth-before-restore", "auth-rejections"),
  without(
    pinned(
      plan(
        "dl-restore-dry",
        "request",
        "POST",
        ["snapshots", null, "restore"],
        "owner",
      ),
      { json: { dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-restore-apply",
        "request",
        "POST",
        ["snapshots", null, "restore"],
        "owner",
      ),
      { json: { dry_run: false } },
    ),
    ["body"],
  ),
  without(
    plan("dl-owner-profiles-restored", "request", "GET", ["profiles"], "owner"),
    ["json", "body"],
  ),
  without(plan("dl-other-restored", "request", "GET", ["profiles"], "other"), [
    "json",
    "body",
  ]),
  without(
    plan(
      "dl-owner-b0-restored",
      "request",
      "GET",
      ["profiles", "m63-b", "tasks", null],
      "owner",
    ),
    ["json", "body"],
  ),
  plan("dl-files-restored", "snapshot-files"),
  without(
    pinned(
      plan(
        "dl-delete-second",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: true, dry_run: false } },
    ),
    ["body"],
  ),
  plan("dl-files-second", "snapshot-files"),
  without(
    pinned(
      plan(
        "dl-last-with-tasks-dry",
        "probe",
        "DELETE",
        ["profiles", "m63-a"],
        "owner",
      ),
      { json: { with_tasks: true, dry_run: true }, statuses: [422] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-last-with-tasks-apply",
        "probe",
        "DELETE",
        ["profiles", "m63-a"],
        "owner",
      ),
      { json: { with_tasks: true, dry_run: false }, statuses: [422] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-last-without-tasks-dry",
        "probe",
        "DELETE",
        ["profiles", "m63-a"],
        "owner",
      ),
      { json: { with_tasks: false, dry_run: true }, statuses: [422] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-last-without-tasks-apply",
        "probe",
        "DELETE",
        ["profiles", "m63-a"],
        "owner",
      ),
      { json: { with_tasks: false, dry_run: false }, statuses: [422] },
    ),
    ["body"],
  ),
  plan("dl-files-end", "snapshot-files"),
  without(
    pinned(
      plan(
        "dl-gone-tasks",
        "probe",
        "GET",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { statuses: [404] },
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dl-gone-show",
        "probe",
        "GET",
        ["profiles", "m63-b", "tasks", null],
        "owner",
      ),
      { statuses: [404] },
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dl-gone-history",
        "probe",
        "GET",
        ["profiles", "m63-b", "tasks", null, "history"],
        "owner",
      ),
      { statuses: [404] },
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dl-gone-catalog",
        "probe",
        "GET",
        ["profiles", "m63-b", "catalog"],
        "owner",
      ),
      { statuses: [404] },
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dl-gone-projects",
        "probe",
        "GET",
        ["profiles", "m63-b", "projects"],
        "owner",
      ),
      { statuses: [404] },
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dl-gone-create",
        "probe",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "after" }, statuses: [404] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-gone-unscoped-tasks",
        "probe",
        "GET",
        ["profiles", "m63-b", "tasks"],
        "unscoped",
      ),
      { statuses: [404] },
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dl-matrix-batch-dry",
        "probe",
        "POST",
        ["profiles", "m63-b", "batch-edit"],
        "owner",
      ),
      {
        json: {
          items: [{ task_id: null, from_version: 1 }],
          changes: { title: "x" },
          dry_run: true,
        },
        statuses: [404],
      },
      ["/json/items/0/task_id"],
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-matrix-batch-apply",
        "probe",
        "POST",
        ["profiles", "m63-b", "batch-edit"],
        "owner",
      ),
      {
        json: {
          items: [{ task_id: null, from_version: 1 }],
          changes: { title: "x" },
          dry_run: false,
        },
        statuses: [404],
      },
      ["/json/items/0/task_id"],
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-matrix-import-empty-dry",
        "probe",
        "POST",
        ["profiles", "m63-b", "import"],
        "owner",
      ),
      { json: { items: [], dry_run: true }, statuses: [404] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-matrix-import-empty-apply",
        "probe",
        "POST",
        ["profiles", "m63-b", "import"],
        "owner",
      ),
      { json: { items: [], dry_run: false }, statuses: [404] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-matrix-import-new-dry",
        "probe",
        "POST",
        ["profiles", "m63-b", "import"],
        "owner",
      ),
      {
        json: {
          items: [{ external_id: "x1", title: "valid new" }],
          dry_run: true,
        },
        statuses: [404],
      },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dl-matrix-import-new-apply",
        "probe",
        "POST",
        ["profiles", "m63-b", "import"],
        "owner",
      ),
      {
        json: {
          items: [{ external_id: "x1", title: "valid new" }],
          dry_run: false,
        },
        statuses: [404],
      },
    ),
    ["body"],
  ),
  plan("dl-files-matrix", "snapshot-files"),
  without(plan("dl-profiles-end", "request", "GET", ["profiles"], "owner"), [
    "json",
    "body",
  ]),
  plan("dl-rows-auth", "auth-rejections"),
];

export const m65DeleteCliPlans: readonly M63CliPlan[] = [
  {
    id: "dl-init-b-again",
    argv: ["init", "--profile", "m63-b", "--format", "json"],
    output: "json",
  },
];
