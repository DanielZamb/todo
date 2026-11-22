// Generated with the step list of http-m65-delete-rules. The plan table of its steps: each step planned exactly,
// with its literal path, headers, body and statuses pinned and the body fields it may not carry named.
import type { M63CliPlan } from "./oracle-m63-cli-plans.ts";
import { type M63Plan, pinned, plan, without } from "./oracle-m63-plan.ts";

export const m65DeleteRulesPlans: readonly M63Plan[] = [
  without(
    pinned(
      plan(
        "dr-create-a0",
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
        "dr-create-b0",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-b0" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-create-b1",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-b1" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-create-b2",
        "request",
        "POST",
        ["profiles", "m63-b", "tasks"],
        "owner",
      ),
      { json: { title: "m65-b2" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-delete-b2",
        "request",
        "DELETE",
        ["profiles", "m63-b", "tasks", null],
        "owner",
      ),
      { query: { from_version: "1" } },
    ),
    ["json", "body"],
  ),
  plan("dr-window", "auth-window"),
  without(
    pinned(plan("dr-auth-none", "request", "DELETE", ["profiles", "m63-b"]), {
      json: { with_tasks: true, dry_run: true },
    }),
    ["body"],
  ),
  without(
    pinned(
      plan("dr-auth-malformed", "request", "DELETE", ["profiles", "m63-b"]),
      {
        headers: { authorization: "Bearer not-a-credential" },
        json: { with_tasks: true, dry_run: true },
      },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan("dr-auth-session-shaped", "request", "DELETE", [
        "profiles",
        "m63-b",
      ]),
      {
        headers: {
          authorization:
            "Bearer ses_0000000000000000000000000000000000000000000000000000000000000000",
        },
        json: { with_tasks: true, dry_run: true },
      },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-auth-owner",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-auth-writer",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "writer",
      ),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-auth-reader",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "reader",
      ),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-auth-other",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "other",
      ),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-auth-unscoped",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "unscoped",
      ),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-auth-unscoped-read",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "unscoped-read",
      ),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    plan(
      "dr-revoke-reader",
      "request",
      "DELETE",
      ["auth", "tokens", "m63-reader"],
      "owner",
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dr-auth-revoked",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "reader",
      ),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  plan("dr-rows-auth", "auth-rejections"),
  without(
    plan(
      "dr-body-missing",
      "request",
      "DELETE",
      ["profiles", "m63-b"],
      "owner",
    ),
    ["json", "body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-empty-object",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: {} },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-only-with-tasks",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-only-dry-run",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-string-booleans",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: "true", dry_run: "false" } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-numbers",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: 1, dry_run: 0 } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-null-fields",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: null, dry_run: null } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-null-body",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: null },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-array-body",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: [] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-extra-field",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: true, dry_run: true, extra: 1 } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-invalid-json",
        "request",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { headers: { "content-type": "application/json" }, body: "{not json" },
    ),
    ["json"],
  ),
  without(
    pinned(
      plan("dr-body-bad-no-bearer", "request", "DELETE", ["profiles", "m63-b"]),
      { json: {} },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-body-text-plain",
        "probe",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      {
        headers: { "content-type": "text/plain" },
        body: '{"with_tasks":true,"dry_run":true}',
        statuses: [415],
      },
    ),
    ["json"],
  ),
  without(
    pinned(
      plan(
        "dr-query-unknown",
        "probe",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      {
        query: { force: "1" },
        json: { with_tasks: true, dry_run: true },
        statuses: [400],
      },
    ),
    ["body"],
  ),
  without(
    pinned(plan("dr-path-none", "probe", "DELETE", undefined, "owner"), {
      path: "/profiles/",
      json: { with_tasks: true, dry_run: true },
      statuses: [404],
    }),
    ["body"],
  ),
  without(
    pinned(plan("dr-path-space", "probe", "DELETE", undefined, "owner"), {
      path: "/profiles/m63%20b",
      json: { with_tasks: true, dry_run: true },
      statuses: [404],
    }),
    ["body"],
  ),
  without(
    pinned(
      plan("dr-path-encoded-slash", "probe", "DELETE", undefined, "owner"),
      {
        path: "/profiles/a%2Fb",
        json: { with_tasks: true, dry_run: true },
        statuses: [404],
      },
    ),
    ["body"],
  ),
  without(
    pinned(plan("dr-path-long", "probe", "DELETE", undefined, "owner"), {
      path: "/profiles/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      json: { with_tasks: true, dry_run: true },
      statuses: [404],
    }),
    ["body"],
  ),
  without(
    plan("dr-method-get", "probe", "GET", ["profiles", "m63-b"], "owner"),
    ["json", "body"],
  ),
  without(
    pinned(
      plan("dr-method-post", "probe", "POST", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan("dr-method-put", "probe", "PUT", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan("dr-method-patch", "probe", "PATCH", ["profiles", "m63-b"], "owner"),
      { json: { with_tasks: true, dry_run: true } },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-missing-dry",
        "probe",
        "DELETE",
        ["profiles", "never-present"],
        "owner",
      ),
      { json: { with_tasks: true, dry_run: true }, statuses: [404] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-missing-apply",
        "probe",
        "DELETE",
        ["profiles", "never-present"],
        "owner",
      ),
      { json: { with_tasks: true, dry_run: false }, statuses: [404] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-notempty-b-dry",
        "probe",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: false, dry_run: true }, statuses: [422] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-notempty-b-apply",
        "probe",
        "DELETE",
        ["profiles", "m63-b"],
        "owner",
      ),
      { json: { with_tasks: false, dry_run: false }, statuses: [422] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-notempty-a-dry",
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
        "dr-notempty-a-apply",
        "probe",
        "DELETE",
        ["profiles", "m63-a"],
        "owner",
      ),
      { json: { with_tasks: false, dry_run: false }, statuses: [422] },
    ),
    ["body"],
  ),
  without(
    pinned(
      plan(
        "dr-empty-d-dry",
        "request",
        "DELETE",
        ["profiles", "m63-d"],
        "owner",
      ),
      { json: { with_tasks: false, dry_run: true } },
    ),
    ["body"],
  ),
  plan("dr-files", "snapshot-files"),
];

export const m65DeleteRulesCliPlans: readonly M63CliPlan[] = [
  {
    id: "dr-init-d",
    argv: ["init", "--profile", "m63-d", "--format", "json"],
    output: "json",
  },
];
