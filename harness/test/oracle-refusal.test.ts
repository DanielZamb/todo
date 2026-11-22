import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  cliServerRefusals,
  coverage,
  isRefusalRowPath,
  type Refusal,
  rowKeys,
  scopeOf,
  settle,
  stampFor,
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
