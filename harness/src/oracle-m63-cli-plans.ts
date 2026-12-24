import { type M63Plan, plan } from "./oracle-m63-plan.ts";

/** One planned CLI step: the argv with a null where an earlier step's id or number is bound, and how its output is read. */
export type M63CliPlan = {
  readonly id: string;
  readonly argv: readonly (string | null)[];
  readonly output: "json" | "bytes";
  /** The step's Markdown holds one fresh updated_at line, split off by the Driver. */
  readonly stamp?: true;
  /** The refusal's message names one Snapshot, whose id the step carries as `m63.snapshot`; the Driver masks it. */
  readonly snapshot?: true;
};

const cli = (
  id: string,
  head: readonly (string | null)[],
  options: {
    readonly cred?: string;
    readonly profile?: string;
    readonly after?: readonly string[];
    readonly output?: "json" | "bytes";
    readonly stamp?: true;
  } = {},
): M63CliPlan => {
  const {
    cred = "m63-owner",
    profile = "m63-a",
    after = [],
    output = "json",
    stamp,
  } = options;
  return {
    id,
    output,
    ...(stamp && { stamp }),
    argv: [
      ...head,
      "--profile",
      profile,
      "--credential-profile",
      cred,
      ...after,
      ...(output === "json" ? ["--format", "json"] : []),
    ],
  };
};

/** Every CLI step of cli-rm-force and cli-m63-transfer, in plan order. */
export const m63CliPlans: readonly M63CliPlan[] = [
  cli("copy-source-cli", ["copy", null, "--to", "m63-b"]),
  cli("force-no-credential", ["rm", null, "--force"], {
    cred: "m63-missing",
    after: ["--expected-version", "3"],
  }),
  cli("force-missing-profile", ["rm", null, "--force"], {
    profile: "missing-profile",
    after: ["--expected-version", "3"],
  }),
  cli("force-read-only", ["rm", null, "--force"], {
    cred: "m63-reader",
    after: ["--expected-version", "3"],
  }),
  cli("force-missing-task", ["rm", "m63-absent-task", "--force"], {
    after: ["--expected-version", "1"],
  }),
  cli("force-live-stale", ["rm", null, "--force"], {
    after: ["--expected-version", "1"],
  }),
  cli("force-live-stale-md", ["rm", null, "--force"], {
    after: ["--expected-version", "1"],
    output: "bytes",
  }),
  cli("force-live-current", ["rm", null, "--force"], {
    after: ["--expected-version", "3"],
  }),
  cli("force-live-dry-run", ["rm", null, "--force", "--dry-run"], {
    after: ["--expected-version", "3"],
  }),
  cli("force-no-version", ["rm", null, "--force"]),
  cli("force-deleted-stale", ["rm", null, "--force"], {
    after: ["--expected-version", "1"],
  }),
  cli("force-owner-preview", ["rm", null, "--force", "--dry-run"], {
    after: ["--expected-version", "4"],
  }),
  cli("force-owner-preview-md", ["rm", null, "--force", "--dry-run"], {
    after: ["--expected-version", "4"],
    output: "bytes",
  }),
  cli("force-writer-preview", ["rm", null, "--force", "--dry-run"], {
    cred: "m63-writer",
    after: ["--expected-version", "4"],
  }),
  cli("force-unscoped-preview", ["rm", null, "--force", "--dry-run"], {
    cred: "m63-unscoped",
    after: ["--expected-version", "4"],
  }),
  cli("force-writer-apply", ["rm", null, "--force"], {
    cred: "m63-writer",
    after: ["--expected-version", "4"],
  }),
  cli("revert-purged", ["revert", null, "--expected-version", "4"]),
  cli("force-already-purged", ["rm", null, "--force"], {
    after: ["--expected-version", "4"],
  }),
  cli("force-small-stale", ["rm", null, "--force"], {
    after: ["--expected-version", "1"],
  }),
  cli("force-small-no-version", ["rm", null, "--force"]),
  cli("force-small-apply", ["rm", null, "--force"], {
    after: ["--expected-version", "2"],
  }),
  cli("add-cli-rm", ["add", "m63-cli-made-rm"]),
  cli("force-cli-live", ["rm", null, "--force", "--expected-version", "1"]),
  cli("force-foreign-token", ["rm", null, "--force"], {
    cred: "m63-other",
    after: ["--expected-version", "3"],
  }),
  cli("move-mover", ["move", null, "--to", "m63-b"]),
  cli("revert-move", ["revert", null, "--expected-version", "2"]),
  cli("copy-related", ["copy", null, "--to", "m63-b"]),
  cli("move-md", ["move", null, "--to", "m63-b"], { output: "bytes" }),
  cli("move-same-profile", ["move", null, "--to", "m63-a"]),
  cli("copy-same-profile", ["copy", null, "--to", "m63-a"]),
  cli("move-missing-destination", ["move", null, "--to", "nowhere"]),
  cli("move-missing-task", ["move", "m63-absent-task", "--to", "m63-b"]),
  cli("move-stale", ["move", null, "--to", "m63-b"], {
    after: ["--expected-version", "1"],
  }),
  cli("copy-stale-md", ["copy", null, "--to", "m63-b"], {
    after: ["--expected-version", "1"],
    output: "bytes",
  }),
  cli("copy-stale", ["copy", null, "--to", "m63-b"], {
    after: ["--expected-version", "1"],
  }),
  cli("move-no-to", ["move", null]),
  cli("move-nothing-selected", ["move", "--to", "m63-b"]),
  cli("move-bad-status", ["move", "--status", "later", "--to", "m63-b"]),
  cli("move-by-filter", ["move", "--tag", "m63-shared", "--to", "m63-b"]),
  cli("show-moved-transfer", ["show", null], { profile: "m63-b" }),
  cli("copy-by-project", ["copy", "--project", "m63-proj-a", "--to", "m63-b"]),
  cli("show-copy-project", ["show", null], { profile: "m63-b" }),
  cli("copy-by-tag", ["copy", "--tag", "m63-tag-a", "--to", "m63-b"]),
  cli("copy-by-tag-case", ["copy", "--tag", " M63-Tag-A ", "--to", "m63-b"]),
  cli("copy-by-priority", ["copy", "--priority", "P1", "--to", "m63-b"]),
  cli("move-by-project", ["move", "--project", "m63-proj-ab", "--to", "m63-b"]),
  cli("move-by-tag-case", ["move", "--tag", " M63-TAG-B ", "--to", "m63-b"]),
  cli("move-by-priority", ["move", "--priority", "P4", "--to", "m63-b"]),
  cli("move-by-tag", ["move", "--tag", "m63-tag-a", "--to", "m63-b"]),
  cli("copy-explicit", [
    "copy",
    null,
    "--to",
    "m63-b",
    "--expected-version",
    "1",
  ]),
  cli("move-explicit", [
    "move",
    null,
    "--to",
    "m63-b",
    "--expected-version",
    "1",
  ]),
  cli("create-v2m", ["add", "m63-v2-move"]),
  cli("edit-v2m", [
    "edit",
    null,
    "--title",
    "m63-v2-move-edited",
    "--expected-version",
    "1",
  ]),
  cli("move-v2", ["move", null, "--to", "m63-b", "--expected-version", "2"]),
  cli("create-v2c", ["add", "m63-v2-copy"]),
  cli("edit-v2c", [
    "edit",
    null,
    "--title",
    "m63-v2-copy-edited",
    "--expected-version",
    "1",
  ]),
  cli("copy-v2", ["copy", null, "--to", "m63-b", "--expected-version", "2"]),
  cli("revert-v2", ["revert", null, "--expected-version", "2"]),
  cli("revert-no-version", ["revert", "1"]),
  cli("show-deleted", ["show", null]),
  cli("revert-restore", ["revert", null, "--expected-version", "2"]),
  cli("show-restored", ["show", null]),
  cli("revert-restore-md", ["revert", null, "--expected-version", "2"], {
    output: "bytes",
    stamp: true,
  }),
  cli("revert-stale", ["revert", null, "--expected-version", "1"]),
  cli("revert-unknown-seq", ["revert", "99999", "--expected-version", "1"]),
  cli("revert-bad-version", ["revert", "1", "--expected-version", "0"]),
  cli("revert-bad-seq", ["revert", "0", "--expected-version", "1"]),
  cli("move-mixed", ["move", null, "m63-absent-task", "--to", "m63-b"]),
  cli("copy-ext-first", ["copy", null, "--to", "m63-b"]),
  cli("show-copy-ext", ["show", null], { profile: "m63-b" }),
  cli("copy-ext-second", ["copy", null, "--to", "m63-b"]),
  cli("move-collision", ["move", null, "--to", "m63-b"]),
  cli("move-collision-md", ["move", null, "--to", "m63-b"], {
    output: "bytes",
  }),
  cli("copy-collision", ["copy", null, "--to", "m63-b"]),
  cli("edit-att", [
    "edit",
    null,
    "--title",
    "m63-att-edited",
    "--expected-version",
    "2",
  ]),
  cli("revert-att-stale", ["revert", null, "--expected-version", "1"]),
  cli("revert-att", ["revert", null, "--expected-version", "3"]),
  cli("revert-att-again-md", ["revert", null, "--expected-version", "4"], {
    output: "bytes",
  }),
  cli("move-stale-att", [
    "move",
    null,
    "--to",
    "m63-b",
    "--expected-version",
    "1",
  ]),
  cli("move-unscoped", ["move", null, "--to", "m63-b"], {
    cred: "m63-unscoped",
  }),
  cli("copy-series", ["copy", null, "--to", "m63-b"]),
  cli("move-series", ["move", null, "--to", "m63-b"]),
  cli("edit-http-made", [
    "edit",
    null,
    "--title",
    "m63-http-made-edited",
    "--expected-version",
    "1",
  ]),
  cli("add-cli", ["add", "m63-cli-made"]),
  cli("move-stale-cli", [
    "move",
    null,
    "--to",
    "m63-b",
    "--expected-version",
    "99",
  ]),
  cli("copy-stale-cli", [
    "copy",
    null,
    "--to",
    "m63-b",
    "--expected-version",
    "99",
  ]),
  cli("revert-stale-cli", ["revert", null, "--expected-version", "99"]),
  cli("add-v2rc", ["add", "m63-v2-cli-revert"]),
  cli("edit-v2rc", [
    "edit",
    null,
    "--title",
    "m63-v2-cli-revert-edited",
    "--expected-version",
    "1",
  ]),
  cli("revert-v2c", ["revert", null, "--expected-version", "2"]),
  cli("move-read-only", ["move", null, "--to", "m63-b"], {
    cred: "m63-reader",
  }),
  cli("move-writer", ["move", null, "--to", "m63-b"], { cred: "m63-writer" }),
  cli("copy-other", ["copy", null, "--to", "m63-b"], { cred: "m63-other" }),
  cli("revert-reader", ["revert", null, "--expected-version", "1"], {
    cred: "m63-reader",
  }),
];

/** The requests of the CLI Scenarios that the transfer plans do not already name. */
export const m63CliHttpPlans: readonly M63Plan[] = [
  plan(
    "show-copy",
    "request",
    "GET",
    ["profiles", "m63-b", "tasks", null],
    "owner",
  ),
  plan(
    "history-purged-cli",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
  ),
  plan(
    "show-source-purged-cli",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null],
    "reader",
  ),
  plan(
    "delete-purged",
    "request",
    "DELETE",
    ["profiles", "m63-a", "tasks", null],
    "owner",
  ),
  plan(
    "create-small",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "delete-small",
    "request",
    "DELETE",
    ["profiles", "m63-a", "tasks", null],
    "owner",
  ),
  plan(
    "history-small",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "reader",
  ),
  plan(
    "show-small-purged",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null],
    "owner",
  ),
  plan(
    "history-mover-source",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
  ),
  plan("files-after-move", "m63-files"),
  plan(
    "create-sel-p1",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-sel-p2",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-sel-p3",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-sel-p4",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-sel-p5",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-expl",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-v2r",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "edit-v2r",
    "request",
    "PATCH",
    ["profiles", "m63-a", "tasks", null],
    "owner",
  ),
  plan(
    "history-v2r",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
  ),
  plan("create-x", "request", "POST", ["profiles", "m63-a", "tasks"], "owner"),
  plan(
    "delete-x",
    "request",
    "DELETE",
    ["profiles", "m63-a", "tasks", null],
    "owner",
  ),
  plan(
    "history-x",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
  ),
  plan("create-xm", "request", "POST", ["profiles", "m63-a", "tasks"], "owner"),
  plan(
    "delete-xm",
    "request",
    "DELETE",
    ["profiles", "m63-a", "tasks", null],
    "owner",
  ),
  plan(
    "history-xm",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
  ),
  plan(
    "create-mixed",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-ext",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "history-copy-ext",
    "request",
    "GET",
    ["profiles", "m63-b", "tasks", null, "history"],
    "owner",
  ),
  plan(
    "create-dest-ext",
    "request",
    "POST",
    ["profiles", "m63-b", "tasks"],
    "owner",
  ),
  plan(
    "create-src-ext",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-att",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "attach-att",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks", null, "attachments"],
    "owner",
  ),
  plan(
    "history-att",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
  ),
  plan(
    "create-utask",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "create-series",
    "request",
    "POST",
    ["profiles", "m63-a", "series"],
    "owner",
  ),
  plan(
    "create-series-2",
    "request",
    "POST",
    ["profiles", "m63-a", "series"],
    "owner",
  ),
  plan(
    "create-http-made",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan(
    "history-cli",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
  ),
  plan(
    "history-v2rc",
    "request",
    "GET",
    ["profiles", "m63-a", "tasks", null, "history"],
    "owner",
  ),
  plan(
    "create-wtask",
    "request",
    "POST",
    ["profiles", "m63-a", "tasks"],
    "owner",
  ),
  plan("force-rows-auth", "auth-rejections"),
  plan("cli-transfer-rows-auth", "auth-rejections"),
];
