import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  cliServerRefusals,
  coverage,
  isAuditRead,
  isRefusalRowPath,
  type Refusal,
  refusalTracker,
  rowKeys,
  scopeOf,
  settle,
  stampFor,
  streamStamp,
} from "../src/oracle-refusal.ts";

type Json = Schema.Json;

/**
 * A refusal the server answered is stamped from what a step sent and what it got back; the rows an audit-reading step read are keyed by (actor class,
 * Profile); the rewrite must cover every stamp (owner decision 2026-11-22 12:30, amendments ii and iii). Labels, dedup and counts of rows play no part.
 */
const http = (
  status: number,
  body: Json | undefined,
  segments: string[] = [],
) =>
  stampFor(
    { id: "s" },
    { kind: "request", method: "GET", segments },
    body === undefined ? { status } : { status, body },
  );
const cli = (
  exit: number,
  code: string,
  message: string,
  argv: string[] = ["list", "--profile", "m63-a"],
  refusal?: "server" | "local",
) =>
  stampFor(
    { id: "c", ...(refusal && { refusal }) },
    { argv },
    { exitCode: exit, output: { kind: "json", value: { code, message } } },
  );

it("stamps an HTTP 401 as anonymous only for an invalid credential (a revoked one is a credential's) and a 403 as a credential's, under the Profile the path names", () => {
  const path = ["profiles", "m63-a", "tasks"];
  expect(
    http(401, { _tag: "Unauthorized", message: "invalid_credential" }, path),
  ).toEqual({
    step: "s",
    actor: "anonymous",
    profile: "m63-a",
  });
  for (const message of ["revoked", "expired", "profile_deleted"])
    expect(http(401, { _tag: "Unauthorized", message }, path), message).toEqual(
      {
        step: "s",
        actor: "unknown",
        profile: "m63-a",
      },
    );
  expect(http(401, undefined, path)).toEqual({
    step: "s",
    actor: "unknown",
    profile: "m63-a",
  });
  expect(
    http(403, { _tag: "Forbidden", message: "profile_scope" }, path),
  ).toEqual({
    step: "s",
    actor: "credential",
    profile: "m63-a",
  });
  expect(
    http(403, { _tag: "Forbidden", message: "owner_required" }, [
      "auth",
      "tokens",
    ]),
  ).toEqual({
    step: "s",
    actor: "credential",
    profile: "unknown",
  });
});

it("stamps a 404 only when the body says the Profile was not found, not a Task or an unrouted path", () => {
  const path = ["profiles", "m63-z", "tasks"];
  expect(
    http(404, { message: "Profile not found; choose a Profile from" }, path),
  ).toEqual({
    step: "s",
    actor: "credential",
    profile: "m63-z",
  });
  expect(
    http(
      404,
      {
        _tag: "NotFound",
        message: "Task not found in Profile m63-a (m63-a). Run",
      },
      path,
    ),
  ).toBeUndefined();
  expect(
    http(404, { _tag: "NotFound", message: "Task not found" }, path),
  ).toBeUndefined();
  expect(http(404, { message: "" }, path)).toBeUndefined();
  expect(http(404, undefined, path)).toBeUndefined();
});

it("does not stamp a success, a decode failure, a conflict or a server error", () => {
  const path = ["profiles", "m63-a", "tasks"];
  for (const status of [200, 204, 400, 409, 422, 500])
    expect(
      http(status, { message: "x" }, path),
      String(status),
    ).toBeUndefined();
});

it("stamps the CLI's refusals that the server answered, from the allowlist, and nothing the CLI said by itself", () => {
  expect(cli(3, "auth_required", "invalid or expired session")).toEqual({
    step: "c",
    actor: "unknown",
    profile: "m63-a",
  });
  expect(
    cli(
      3,
      "auth_required",
      "invalid or expired session; run todo login --profile m63-a",
    ),
  ).toEqual({
    step: "c",
    actor: "unknown",
    profile: "m63-a",
  });
  expect(
    cli(
      3,
      "auth_required",
      "invalid or expired session; run todo login --profile m63-a --credential-profile ops",
    ),
  ).toEqual({
    step: "c",
    actor: "unknown",
    profile: "m63-a",
  });
  expect(
    cli(3, "auth_required", "run todo login --profile default"),
  ).toBeUndefined();
  expect(
    cli(
      3,
      "not_found",
      "Profile not found; run todo init --profile <name>",
      ["show", "x", "--profile", "m63-b"],
      "server",
    ),
  ).toEqual({ step: "c", actor: "credential", profile: "m63-b" });
  // The destination's Profile is not the --profile of the command, so it stays unknown.
  expect(
    cli(
      3,
      "not_found",
      "target Profile not found; run todo init --profile <name>",
      ["move", "x", "--to", "d", "--profile", "m63-a"],
      "server",
    ),
  ).toEqual({ step: "c", actor: "credential", profile: "unknown" });
  // Local checks and outcomes: never stamped.
  expect(
    cli(2, "invalid_args", "--to must name another Profile"),
  ).toBeUndefined();
  expect(
    cli(
      2,
      "invalid_args",
      "The Todo server refused the request. Check todo --help.",
    ),
  ).toBeUndefined();
  expect(cli(1, "runtime_error", "The Todo command failed.")).toBeUndefined();
  expect(cli(4, "occ_conflict", "stale Version")).toBeUndefined();
  expect(cli(3, "auth_required", "no stored credential")).toBeUndefined();
  expect(cli(2, "auth_required", "invalid or expired session")).toBeUndefined();
  expect(cli(0, "ok", "fine")).toBeUndefined();
  // The same exit and message under another code is another answer.
  expect(cli(3, "runtime_error", "invalid or expired session")).toBeUndefined();
  expect(
    cli(
      3,
      "invalid_args",
      "Profile not found; run todo init --profile <name>",
      ["show", "x"],
      "server",
    ),
  ).toBeUndefined();
});

it("stamps the ambiguous CLI message only when the step says `server`: `local` and a missing annotation write nothing", () => {
  const message = "Profile not found; run todo init --profile <name>";
  const argv = ["show", "x", "--profile", "m63-a"];
  expect(cli(3, "not_found", message, argv, "server")).toBeDefined();
  expect(cli(3, "not_found", message, argv, "local")).toBeUndefined();
  expect(cli(3, "not_found", message, argv)).toBeUndefined();
  expect(
    cli(
      3,
      "not_found",
      "target Profile not found; run todo init --profile <name>",
      argv,
      "local",
    ),
  ).toBeUndefined();
  expect(
    cliServerRefusals.map(({ needsAnnotation }) => needsAnnotation),
  ).toEqual([false, true, true]);
});

it("stamps nothing from an output it cannot read", () => {
  expect(stampFor({ id: "x" }, null, null)).toBeUndefined();
  expect(stampFor({ id: "x" }, {}, "text")).toBeUndefined();
  expect(stampFor({ id: "x" }, {}, { exitCode: 3 })).toBeUndefined();
  expect(
    stampFor({ id: "x" }, {}, { exitCode: 3, output: { value: "plain" } }),
  ).toBeUndefined();
});

it("keys the rows an audit read returned by actor class and Profile, taking the Profile from the step's filter when it has one", () => {
  const rows = {
    rows: [
      { actor: "anonymous", profile: "m63-a" },
      { actor: "credential-1", profile: "m63-b" },
      { actor: "credential-2" },
    ],
  };
  expect(rowKeys({ kind: "auth-rejections" }, rows)).toEqual([
    { actor: "anonymous", profile: "m63-a" },
    { actor: "credential", profile: "m63-b" },
    { actor: "credential", profile: null },
  ]);
  // A Profile filter leaves the column out of the rows and names it; the `unnamed` filter keeps `profile: null`, a row under none.
  expect(
    rowKeys(
      { kind: "auth-rejections", profile: "m63-c" },
      { rows: [{ actor: "credential-1" }] },
    ),
  ).toEqual([{ actor: "credential", profile: "m63-c" }]);
  expect(
    rowKeys(
      { kind: "auth-rejections", unnamed: true },
      { rows: [{ actor: "anonymous", profile: null }] },
    ),
  ).toEqual([{ actor: "anonymous", profile: null }]);
  expect(rowKeys({ kind: "auth-rejections" }, { rows: "none" })).toEqual([]);
  expect(rowKeys({}, null)).toEqual([]);
});

const stamp = (actor: Refusal["actor"], profile: string): Refusal => ({
  step: "s",
  actor,
  profile,
});

it("covers a refusal when a row has its actor class and its Profile, and says which are missing when none does", () => {
  const rows = [{ actor: "credential" as const, profile: "m63-a" }];
  expect(coverage([stamp("credential", "m63-a")], rows)).toEqual({
    covered: true,
    missing: [],
  });
  expect(coverage([stamp("credential", "m63-b")], rows)).toEqual({
    covered: false,
    missing: [stamp("credential", "m63-b")],
  });
  expect(coverage([stamp("anonymous", "m63-a")], rows).covered).toBe(false);
  expect(coverage([stamp("credential", "m63-a")], []).covered).toBe(false);
  expect(coverage([], []).covered).toBe(true);
});

it("covers a refusal by a row under no Profile (the refused name was no Profile's id), by an unknown actor or Profile, and by one row for several refusals", () => {
  expect(
    coverage(
      [stamp("credential", "m63-z")],
      [{ actor: "credential", profile: null }],
    ).covered,
  ).toBe(true);
  expect(
    coverage(
      [stamp("unknown", "m63-a")],
      [{ actor: "anonymous", profile: "m63-a" }],
    ).covered,
  ).toBe(true);
  expect(
    coverage(
      [stamp("credential", "unknown")],
      [{ actor: "credential", profile: "m63-q" }],
    ).covered,
  ).toBe(true);
  // Dedup: three identical refusals in one minute leave one row, and that row covers all three.
  expect(
    coverage(
      [
        stamp("credential", "m63-a"),
        stamp("credential", "m63-a"),
        stamp("credential", "m63-a"),
      ],
      [{ actor: "credential", profile: "m63-a" }],
    ).covered,
  ).toBe(true);
});

it("takes the rows of another Profile or another actor class as no record of this refusal", () => {
  const rows = [
    { actor: "credential" as const, profile: "m63-b" },
    { actor: "anonymous" as const, profile: "m63-c" },
  ];
  expect(coverage([stamp("credential", "m63-a")], rows).covered).toBe(false);
  expect(coverage([stamp("anonymous", "m63-b")], rows).covered).toBe(false);
});

it("treats the rows and the count of an audit read as the build's own, and nothing else in its output", () => {
  for (const path of ["/rows", "/rows/0", "/rows/12/action", "/operations"])
    expect(isRefusalRowPath(path), path).toBe(true);
  for (const path of ["", "/status", "/rowsX", "/body/rows/0", "/covered"])
    expect(isRefusalRowPath(path), path).toBe(false);
});

const rowOf = (actor: "anonymous" | "credential", profile: string | null) => ({
  actor,
  profile,
});

it("reads the scope of an audit read from its input", () => {
  expect(
    scopeOf({
      kind: "auth-rejections",
      profile: "m63-a",
      bare: true,
      since: 3,
    }),
  ).toEqual({ profile: "m63-a" });
  expect(scopeOf({ kind: "auth-rejections", unnamed: true })).toEqual({
    unnamed: true,
  });
  expect(scopeOf({ kind: "auth-rejections" })).toEqual({});
  expect(scopeOf(null)).toEqual({});
});

it("settles a stamp with a row as covered, and one without as missing only when the read could have shown it", () => {
  const a = stamp("credential", "m63-a");
  const b = stamp("credential", "m63-b");
  // Unfiltered read: both are judged.
  expect(settle([a, b], [rowOf("credential", "m63-a")], {})).toEqual({
    missing: [b],
    pending: [],
  });
  // A read filtered to m63-a judges a, not b: b waits for a read that can see it.
  expect(settle([a, b], [], { profile: "m63-a" })).toEqual({
    missing: [a],
    pending: [b],
  });
  expect(
    settle([a, b], [rowOf("credential", "m63-a")], { profile: "m63-a" }),
  ).toEqual({ missing: [], pending: [b] });
  // The rows under none: no stamp is judged there (a present Profile's refusal and an absent one's cannot be told apart), but a row covers.
  expect(settle([a], [], { unnamed: true })).toEqual({
    missing: [],
    pending: [a],
  });
  expect(settle([a], [rowOf("credential", null)], { unnamed: true })).toEqual({
    missing: [],
    pending: [],
  });
  // A stamp with an unknown Profile is judged only by an unfiltered read.
  const unknown = stamp("credential", "unknown");
  expect(settle([unknown], [], { profile: "m63-a" })).toEqual({
    missing: [],
    pending: [unknown],
  });
  expect(settle([unknown], [], {})).toEqual({
    missing: [unknown],
    pending: [],
  });
  expect(settle([], [], {})).toEqual({ missing: [], pending: [] });
});

it("settles against every row seen in the run, so a repeat deduped into an earlier row stays covered", () => {
  // Read 1 saw the row; read 2 starts after it (a `since`) and sees none; the repeat's stamp is covered by what read 1 saw.
  const earlier = [rowOf("credential", "m63-a")];
  expect(
    settle([stamp("credential", "m63-a")], [...earlier], { profile: "m63-a" }),
  ).toEqual({
    missing: [],
    pending: [],
  });
});

const request = (profile: string) => ({
  kind: "request",
  method: "GET",
  segments: ["profiles", profile, "tasks"],
});
const read = (
  rows: { actor: string; profile?: string }[],
  filter: Record<string, string | true> = {},
) => ({
  input: { kind: "auth-rejections", ...filter },
  observed: { rows },
});

it("knows an audit read by its input kind, and no other step", () => {
  expect(isAuditRead({ kind: "auth-rejections", profile: "m63-a" })).toBe(true);
  for (const input of [{ kind: "rejections" }, { kind: "request" }, {}, null])
    expect(isAuditRead(input), JSON.stringify(input)).toBe(false);
});

it("tracks a run: stamps wait for a read that can judge them, and each read reports what it found no row for", () => {
  const run = refusalTracker();
  run.observe({ id: "refuse-a" }, request("m63-a"), {
    status: 403,
    body: { message: "profile_scope" },
  });
  run.observe({ id: "refuse-b" }, request("m63-b"), {
    status: 403,
    body: { message: "profile_scope" },
  });
  run.observe({ id: "fine" }, request("m63-a"), { status: 200, body: {} });
  // A read of m63-a's rows: a has its row; b is not for this read to judge and stays pending.
  const first = read([{ actor: "credential-1" }], { profile: "m63-a" });
  run.observe({ id: "rows-a" }, first.input, first.observed);
  expect(run.reads()).toEqual([{ step: "rows-a", missing: [] }]);
  expect(run.unjudged().map(({ step }) => step)).toEqual(["refuse-b"]);
  // An unfiltered read with no row for b judges it.
  const second = read([{ actor: "credential-1", profile: "m63-a" }]);
  run.observe({ id: "rows-all" }, second.input, second.observed);
  expect(
    run
      .reads()
      .map(({ step, missing }) => [step, missing.map((each) => each.step)]),
  ).toEqual([
    ["rows-a", []],
    ["rows-all", ["refuse-b"]],
  ]);
  expect(run.unjudged()).toEqual([]);
});

it("does not stamp an audit read itself, takes a row read earlier as cover for a repeat, and reports nothing for a run with no refusal", () => {
  const run = refusalTracker();
  const first = read([{ actor: "credential-1", profile: "m63-a" }]);
  run.observe({ id: "rows-0" }, first.input, first.observed);
  // The refusal came after the row (a repeat the server deduped into it): the next read has none after `since` and still covers it.
  run.observe({ id: "repeat" }, request("m63-a"), {
    status: 403,
    body: { message: "profile_scope" },
  });
  const second = read([], { profile: "m63-a" });
  run.observe({ id: "rows-1" }, second.input, second.observed);
  expect(run.reads()).toEqual([
    { step: "rows-0", missing: [] },
    { step: "rows-1", missing: [] },
  ]);
  expect(run.unjudged()).toEqual([]);
  expect(refusalTracker().reads()).toEqual([]);
  expect(refusalTracker().unjudged()).toEqual([]);
});

it("stamps a CLI refusal and a refused HTTP request alike in one run", () => {
  const run = refusalTracker();
  run.observe(
    { id: "cli", refusal: "server" },
    { argv: ["show", "x", "--profile", "m63-a"] },
    {
      exitCode: 3,
      output: {
        kind: "json",
        value: {
          code: "not_found",
          message: "Profile not found; run todo init --profile <name>",
        },
      },
    },
  );
  run.observe(
    { id: "local", refusal: "local" },
    { argv: ["show", "x", "--profile", "m63-a"] },
    {
      exitCode: 3,
      output: {
        kind: "json",
        value: {
          code: "not_found",
          message: "Profile not found; run todo init --profile <name>",
        },
      },
    },
  );
  expect(run.unjudged().map(({ step }) => step)).toEqual(["cli"]);
  const rows = read([], { profile: "m63-a" });
  run.observe({ id: "rows" }, rows.input, rows.observed);
  expect(run.reads()[0]?.missing.map(({ step }) => step)).toEqual(["cli"]);
});

it("names the one case where cover from every row seen is weaker: an identical earlier refusal masks a missing later row, and never the other way", () => {
  const run = refusalTracker();
  const first = read([{ actor: "credential-1", profile: "m63-a" }]);
  run.observe({ id: "rows-0" }, first.input, first.observed);
  // The same actor and Profile refuse again, and the build wrote no row for it: the earlier row covers it, so no failure is reported here.
  run.observe({ id: "again" }, request("m63-a"), {
    status: 403,
    body: { message: "profile_scope" },
  });
  const second = read([{ actor: "credential-1", profile: "m63-a" }]);
  run.observe({ id: "rows-1" }, second.input, second.observed);
  expect(run.reads()[1]).toEqual({ step: "rows-1", missing: [] });
  // The other way: a refusal under a Profile no row of the run names is still missing.
  run.observe({ id: "other" }, request("m63-b"), {
    status: 403,
    body: { message: "profile_scope" },
  });
  const third = read([{ actor: "credential-1", profile: "m63-a" }]);
  run.observe({ id: "rows-2" }, third.input, third.observed);
  expect(run.reads()[2]?.missing.map(({ step }) => step)).toEqual(["other"]);
});

const failure = (error: Json, event = "effect/http-api/stream/failure") => ({
  kind: "frame",
  frame: { event, data: [{ _tag: "Fail", error }] },
});

it("stamps the failure a stream ended with under the Profile it was opened on, with the classes of a request's refusal", () => {
  const stamped = (error: Json, profile: string | undefined = "m63-b") =>
    streamStamp({ id: "f" }, profile, failure(error));
  expect(stamped({ _tag: "Unauthorized", message: "revoked" })).toEqual({
    step: "f",
    actor: "unknown",
    profile: "m63-b",
  });
  expect(
    stamped({ _tag: "Unauthorized", message: "invalid_credential" }),
  ).toEqual({ step: "f", actor: "anonymous", profile: "m63-b" });
  expect(stamped({ _tag: "Forbidden", message: "profile_scope" })).toEqual({
    step: "f",
    actor: "credential",
    profile: "m63-b",
  });
  expect(
    stamped({
      code: "not_found",
      message: "Profile not found; choose a Profile from GET /profiles",
    }),
  ).toEqual({
    step: "f",
    actor: "credential",
    profile: "m63-b",
  });
  // A stream no `open` named leaves the Profile open.
  expect(
    streamStamp(
      { id: "f" },
      undefined,
      failure({ _tag: "Unauthorized", message: "revoked" }),
    ),
  ).toEqual({ step: "f", actor: "unknown", profile: "unknown" });
  // Not a refusal: an operation frame, a clean end, a failure of another kind, a Task-level not found, no error.
  expect(
    streamStamp({ id: "f" }, "m63-b", {
      kind: "frame",
      frame: { event: "operation", data: { seq: 1 } },
    }),
  ).toBeUndefined();
  expect(streamStamp({ id: "f" }, "m63-b", { kind: "end" })).toBeUndefined();
  expect(stamped({ _tag: "InvalidTaskInput", message: "bad" })).toBeUndefined();
  expect(
    stamped({ _tag: "NotFound", message: "Task not found" }),
  ).toBeUndefined();
  expect(
    streamStamp({ id: "f" }, "m63-b", {
      kind: "frame",
      frame: { event: "effect/http-api/stream/failure", data: [] },
    }),
  ).toBeUndefined();
});

it("tracks a stream's refusals under the Profile its `open` named, and judges them like any other", () => {
  const run = refusalTracker();
  run.observe(
    { id: "open" },
    {
      kind: "open",
      stream: "other",
      segments: ["profiles", "m63-b", "events"],
      bearer: "other",
    },
    { kind: "stream", status: 200 },
  );
  run.observe(
    { id: "open-two" },
    {
      kind: "open",
      stream: "owner",
      segments: ["profiles", "m63-a", "events"],
      bearer: "owner",
    },
    { kind: "stream", status: 200 },
  );
  run.observe(
    { id: "cut" },
    { kind: "read", stream: "other" },
    failure({ _tag: "Unauthorized", message: "revoked" }),
  );
  run.observe(
    { id: "cut-owner" },
    { kind: "read", stream: "owner" },
    failure({ _tag: "Unauthorized", message: "revoked" }),
  );
  run.observe(
    { id: "elsewhere-open" },
    { kind: "open", stream: "elsewhere", segments: ["feeds", "m63-q"] },
    { kind: "stream", status: 200 },
  );
  run.observe(
    { id: "elsewhere" },
    { kind: "read", stream: "elsewhere" },
    failure({ _tag: "Unauthorized", message: "revoked" }),
  );
  run.observe(
    { id: "unopened" },
    { kind: "read", stream: "never" },
    failure({ _tag: "Unauthorized", message: "revoked" }),
  );
  expect(run.unjudged().map(({ step, profile }) => [step, profile])).toEqual([
    ["cut", "m63-b"],
    ["cut-owner", "m63-a"],
    ["elsewhere", "unknown"],
    ["unopened", "unknown"],
  ]);
  const rows = read([{ actor: "credential-1" }], { profile: "m63-b" });
  run.observe({ id: "rows" }, rows.input, rows.observed);
  expect(run.reads()).toEqual([{ step: "rows", missing: [] }]);
  // The row covers the stamp of a stream no `open` named too: its class and Profile are both open, so any row of the run covers it.
  expect(run.unjudged().map(({ step }) => step)).toEqual(["cut-owner"]);
  const none = read([], { profile: "m63-a" });
  run.observe({ id: "rows-a" }, none.input, none.observed);
  expect(run.reads()[1]?.missing.map(({ step }) => step)).toEqual([
    "cut-owner",
  ]);
});
