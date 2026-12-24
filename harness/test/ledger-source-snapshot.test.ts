import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  type Capability,
  candidate15Pin,
  loadInventory,
} from "../ledger/inventory.ts";
import { deriveSnapshot, type Read } from "../ledger/source-audit.ts";
import {
  auditAgainstSnapshot,
  derivationCommand,
  inRanges,
  lineRanges,
  parseSnapshot,
  SnapshotError,
  serializeSnapshot,
  snapshotFile,
} from "../ledger/source-snapshot.ts";

const row = (
  id: string,
  candidate: string,
  source = "apps/cli/src/main.ts:2",
): Capability => ({
  id,
  surface: "cli",
  source,
  scenario: "x",
  policy: "parity",
  ruling: "",
  candidate,
  expect: "",
});

/** A small snapshot with one fact in each audited section it names, and the anchor lines of one file. */
const base = {
  pin: candidate15Pin,
  derivation: derivationCommand,
  inputs: ["apps/cli/src/main.ts", "packages/api/openapi.json"],
  facts: [
    { id: "cli.command.list", value: "list" },
    { id: "cli.error.not_found", value: "not_found | exit 3" },
    {
      id: "http.operation.reads.lookup",
      value: "reads.lookup GET /tasks/lookup",
    },
  ],
  anchors: { "apps/cli/src/main.ts": "1-3,5" },
};
const text = serializeSnapshot(base);
const snapshot = parseSnapshot(text);
const rows = [
  row("cli.command.list", "list | the list command"),
  row("cli.error.not_found", "not_found | exit 3; the Task is not there"),
  row("http.operation.reads.lookup", "reads.lookup GET /tasks/lookup | x"),
];

/** The audit of the committed snapshot against the Ledger: this is the hook that every `pnpm check` and gate runs. */
it("the Ledger agrees with the committed snapshot of candidate 15's source facts", () => {
  const committed = parseSnapshot(readFileSync(snapshotFile, "utf8"));
  const report = auditAgainstSnapshot(committed, loadInventory());
  expect({
    missing: report.audit.missing,
    extra: report.audit.extra,
    altered: report.audit.altered,
    duplicates: report.audit.duplicates,
    duplicateIds: report.duplicateIds,
    badAnchors: report.badAnchors,
    missingAnchorPaths: report.missingAnchorPaths,
  }).toEqual({
    missing: [],
    extra: [],
    altered: [],
    duplicates: { expected: [], actual: [] },
    duplicateIds: [],
    badAnchors: [],
    missingAnchorPaths: [],
  });
  expect(report.clean).toBe(true);
});

it("states what the committed snapshot is of", () => {
  const committed = parseSnapshot(readFileSync(snapshotFile, "utf8"));
  expect(committed.pin).toBe("d9a9ef9a8f7f1c49ba309025d33016471389669f");
  expect(committed.derivation).toBe(
    "bun harness/ledger/source-audit.ts --regenerate <candidate-15-repo>",
  );
  expect(committed.facts).toHaveLength(1366);
  expect(committed.sha256).toMatch(/^[0-9a-f]{64}$/u);
  for (const path of [
    "packages/api/openapi.json",
    "apps/cli/test/fixtures/cli-flag-contract.json",
    "apps/server/src/main.ts",
    "packages/domain/src/events.ts",
    "packages/domain/src/store/snapshots.ts",
  ])
    expect(committed.inputs).toContain(path);
  // No machine path anywhere in it.
  expect(readFileSync(snapshotFile, "utf8")).not.toMatch(
    /\/Users\/|\/home\/|\/private\//u,
  );
});

it("reads the non-empty lines of a file as ranges, and finds a line in them", () => {
  expect(lineRanges("a\n\nb\nc")).toBe("1,3-4");
  expect(lineRanges("a\n  \t\nb\n\n\nc\nd\ne\n")).toBe("1,3,6-8");
  expect(lineRanges("")).toBe("");
  expect(lineRanges("\n\n")).toBe("");
  expect(lineRanges("x")).toBe("1");
  const ranges = "1,3-4,10-12";
  expect(
    [1, 2, 3, 4, 5, 9, 10, 12, 13, 0].map((line) => inRanges(ranges, line)),
  ).toEqual([true, false, true, true, false, false, true, true, false, false]);
  expect(inRanges("", 1)).toBe(false);
});

it("writes a snapshot with its sha256 and reads the same one back", () => {
  expect(text.split("\n").slice(0, 7)).toEqual([
    "# Candidate 15 source facts, derived at the pinned commit. Do not edit: regenerate.",
    "# pin\td9a9ef9a8f7f1c49ba309025d33016471389669f",
    "# derivation\tbun harness/ledger/source-audit.ts --regenerate <candidate-15-repo>",
    "# input\tapps/cli/src/main.ts",
    "# input\tpackages/api/openapi.json",
    expect.stringMatching(/^# sha256\t[0-9a-f]{64}$/u),
    "fact\tcli.command.list\tlist",
  ]);
  expect(text.endsWith("anchor\tapps/cli/src/main.ts\t1-3,5\n")).toBe(true);
  expect(snapshot).toEqual({ ...base, sha256: snapshot.sha256 });
  expect(serializeSnapshot(snapshot)).toBe(text);
});

it("refuses a snapshot that was edited, or is of another pin, or documents another derivation", () => {
  const refused = (changed: string, message: RegExp) => {
    expect(() => parseSnapshot(changed)).toThrow(SnapshotError);
    expect(() => parseSnapshot(changed)).toThrow(message);
  };
  // A fact's value, an id, an input, an anchor range, a header line removed or added: each changes the hash.
  refused(
    text.replace(
      "fact\tcli.command.list\tlist",
      "fact\tcli.command.list\tlists",
    ),
    /sha256 does not match/u,
  );
  refused(
    text.replace("cli.error.not_found", "cli.error.gone"),
    /sha256 does not match/u,
  );
  refused(
    text.replace("# input\tapps/cli/src/main.ts\n", ""),
    /sha256 does not match/u,
  );
  refused(text.replace("1-3,5", "1-5"), /sha256 does not match/u);
  refused(
    text.replace(/fact\tcli\.command\.list\tlist\n/u, ""),
    /sha256 does not match/u,
  );
  refused(`${text}fact\tcli.command.x\tx\n`, /sha256 does not match/u);
  // The sha256 line itself changed.
  refused(
    text.replace(/# sha256\t[0-9a-f]{64}/u, `# sha256\t${"0".repeat(64)}`),
    /sha256 does not match/u,
  );
  // A snapshot of another commit or another command, hashed as it should be, is still refused.
  const other = (change: Partial<typeof base>) =>
    serializeSnapshot({ ...base, ...change });
  refused(
    other({ pin: "0".repeat(40) }),
    /not of the pinned candidate 15 commit/u,
  );
  refused(
    other({ derivation: "bun run something-else" }),
    /derivation command is not the one/u,
  );
  // Shape: a missing sha256, two of them, a malformed line, an anchor twice.
  refused(
    text.replace(/# sha256\t[0-9a-f]{64}\n/u, ""),
    /needs a pin, a derivation and a sha256/u,
  );
  refused(text.replace("fact\t", "# sha256\tx\nfact\t"), /Two sha256 lines/u);
  refused(
    text.replace("fact\tcli.command.list\tlist", "fact\tcli.command.list"),
    /Malformed snapshot line/u,
  );
  refused(`${text}anchor\tapps/cli/src/main.ts\t1\n`, /appears twice/u);
  // A fact that holds a tab or a newline cannot be written at all.
  expect(() =>
    serializeSnapshot({
      ...base,
      facts: [{ id: "cli.command.x", value: "a\tb" }],
    }),
  ).toThrow(/without tabs/u);
});

it("finds what a Ledger changes against the snapshot, each in its own finding", () => {
  const audit = (changed: readonly Capability[]) =>
    auditAgainstSnapshot(snapshot, changed);
  const clean = audit(rows);
  expect(clean.clean).toBe(true);
  // A row in an audited section that the snapshot does not hold: extra.
  expect(
    audit([...rows, row("cli.error.invented", "invented | exit 2")]).audit
      .extra,
  ).toEqual(["cli.error.invented"]);
  // A row outside the audited sections is not a fact.
  expect(audit([...rows, row("cli.message.invented", "a message")]).clean).toBe(
    true,
  );
  expect(audit([...rows, row("cli.rm-force.invented", "x")]).clean).toBe(true);
  // A fact the snapshot holds that the Ledger lacks: missing. One whose value differs: altered.
  expect(audit(rows.slice(1)).audit.missing).toEqual(["cli.command.list"]);
  expect(
    audit([row("cli.command.list", "lists | x"), ...rows.slice(1)]).audit
      .altered,
  ).toEqual([{ id: "cli.command.list", expected: "list", actual: "lists" }]);
  // A cli.error row's fact is what stands before its first semicolon.
  expect(
    audit([
      ...rows.slice(0, 1),
      row("cli.error.not_found", "not_found | exit 4; x"),
      rows[2] as Capability,
    ]).audit.altered,
  ).toEqual([
    {
      id: "cli.error.not_found",
      expected: "not_found | exit 3",
      actual: "not_found | exit 4",
    },
  ]);
  // The same id twice.
  expect(
    audit([...rows, row("cli.command.list", "list | again")]).duplicateIds,
  ).toEqual(["cli.command.list"]);
  // An anchor whose line is empty, outside the ranges: bad. A path the snapshot does not hold: its own finding.
  expect(
    audit([
      ...rows.slice(0, 2),
      row(
        "http.operation.reads.lookup",
        "reads.lookup GET /tasks/lookup | x",
        "apps/cli/src/main.ts:4",
      ),
    ]).badAnchors,
  ).toEqual([
    { id: "http.operation.reads.lookup", source: "apps/cli/src/main.ts:4" },
  ]);
  const unseen = audit([
    ...rows.slice(0, 2),
    row(
      "http.operation.reads.lookup",
      "reads.lookup GET /tasks/lookup | x",
      "apps/cli/src/new.ts:1",
    ),
  ]);
  expect(unseen.missingAnchorPaths).toEqual([
    { id: "http.operation.reads.lookup", source: "apps/cli/src/new.ts:1" },
  ]);
  expect([unseen.badAnchors, unseen.clean]).toEqual([[], false]);
  // Line 5 is the last range; line 6 is not in it.
  expect(
    audit([
      ...rows.slice(0, 2),
      row(
        "http.operation.reads.lookup",
        "reads.lookup GET /tasks/lookup | x",
        "apps/cli/src/main.ts:5",
      ),
    ]).clean,
  ).toBe(true);
  expect(
    audit([
      ...rows.slice(0, 2),
      row(
        "http.operation.reads.lookup",
        "reads.lookup GET /tasks/lookup | x",
        "apps/cli/src/main.ts:6",
      ),
    ]).clean,
  ).toBe(false);
});

// A candidate 15 in memory: just enough of each file the derivation reads.
const computed = [
  "update_failed",
  "search_too_broad",
  "server_required",
  "server_command_unsupported",
  "write_outcome_unknown",
  "server_unverified",
  "forbidden",
  "runtime",
  "last_profile",
  "profile_not_empty",
  "task_deleted",
  "title_required",
  "invalid_attachment",
  "external_id_conflict",
  "validation",
  "profile_mismatch",
  "task_purged",
  "invalid_revert",
];
const document = {
  paths: {
    "/tasks/lookup": {
      get: {
        operationId: "reads.lookup",
        responses: { "200": { description: "x" } },
      },
    },
    "/profiles/{profile}/events": {
      get: {
        operationId: "changes.stream",
        responses: {
          "200": {
            content: {
              "text/event-stream": {
                "x-effect-stream": {
                  failureEvent: "effect/http-api/stream/failure",
                },
                schema: {
                  anyOf: [
                    { properties: { event: { enum: ["ready"] } } },
                    { properties: { event: { enum: ["operation"] } } },
                  ],
                },
              },
            },
          },
        },
      },
    },
  },
};
const files: Record<string, string> = {
  "packages/api/openapi.json": JSON.stringify(document),
  "apps/cli/test/fixtures/cli-flag-contract.json": JSON.stringify({
    commands: {
      todo: { flags: ["--help"] },
      list: { flags: ["--format", "-h"] },
    },
  }),
  "apps/server/src/main.ts": [
    'if (command !== undefined && !["migrate", "init"].includes(command)) {}',
    'if (command === "--version" && process.argv.length === 3) { process.stdout.write("v"); return; }',
    'throw new Error("Usage: todo-server serve")',
    "Layer.launch(x)",
  ].join("\n"),
  "packages/domain/src/events.ts":
    'kind: Schema.Literal("TaskCreated")\nkind: Schema.Literal("TaskAttemptRejected")\nkind: Schema.Literal("ProfileDeleted")',
  "packages/domain/src/store/snapshots.ts":
    'throw new SnapshotError("invalid_snapshot")\nnew SnapshotError("not_found")',
  "packages/domain/src/dependencies.ts": 'code: Schema.Literal("cycle")',
};
const fixture: Read = (path) =>
  files[path] ??
  [
    `${computed.map((code) => JSON.stringify(code)).join(" ")}`,
    'new CommandError(2, "bad_input"',
    "",
    "second line",
    "",
    "fourth line",
  ].join("\n");
const fixtureRows = [
  row("cli.command.list", "list | x", "apps/cli/src/main.ts:2"),
  row("http.operation.reads.lookup", "x | y", "packages/api/openapi.json:1"),
];

it("derives the facts and the anchors from an in-memory candidate with the code the audit and --regenerate run", () => {
  const derived = deriveSnapshot(fixture, fixtureRows);
  expect(derived.pin).toBe(candidate15Pin);
  expect(derived.derivation).toBe(derivationCommand);
  const facts = Object.fromEntries(
    derived.facts.map(({ id, value }) => [id, value]),
  );
  expect(facts).toMatchObject({
    "http.operation.reads.lookup": "reads.lookup GET /tasks/lookup",
    "http.operation.changes.stream":
      "changes.stream GET /profiles/{profile}/events",
    "cli.command.todo": "todo",
    "cli.command.list": "list",
    "cli.flag.list.format": "list --format",
    "cli.flag.list.short-h": "list -h",
    "cli.server.serve": "todo-server",
    "cli.server.version": "todo-server --version",
    "cli.server.migrate": "todo-server migrate",
    "cli.server.init": "todo-server init",
    "cli.server.usage": "Usage: todo-server serve",
    "sse.frame.ready": "ready",
    "sse.frame.operation": "operation",
    "sse.frame.effect-stream-failure": "effect/http-api/stream/failure",
    "sse.event.taskcreated": "TaskCreated",
    "cli.error.bad_input": "bad_input | exit 2",
    "cli.error.invalid_snapshot": "invalid_snapshot | exit 2",
    "cli.error.not_found": "not_found | exit 3",
    "cli.error.cycle": "cycle | exit 2",
    "cli.error.update_failed": "update_failed | exit 2",
    "cli.error.server_required": "server_required | exit 1",
    "cli.error.forbidden": "forbidden | exit 3",
  });
  // The internal events are not facts; the others are.
  expect(Object.keys(facts)).not.toContain("sse.event.taskattemptrejected");
  expect(facts["sse.event.profiledeleted"]).toBe("ProfileDeleted");
  // Every file the facts were read from is named, and the anchors are the ranges of the paths the rows name.
  expect(derived.inputs).toContain("packages/api/openapi.json");
  expect(derived.inputs).toContain("apps/server/src/main.ts");
  expect(derived.anchors).toEqual({
    "apps/cli/src/main.ts": "1-2,4,6",
    "packages/api/openapi.json": "1",
  });
  // What is derived, written and read back is the same snapshot, and the Ledger rows it was derived for agree with it.
  const written = serializeSnapshot(derived);
  expect(serializeSnapshot(parseSnapshot(written))).toBe(written);
  expect(parseSnapshot(written).facts).toEqual(derived.facts);
});

it("derives the same snapshot every time, whatever order the rows come in", () => {
  const once = serializeSnapshot(deriveSnapshot(fixture, fixtureRows));
  expect(
    serializeSnapshot(deriveSnapshot(fixture, [...fixtureRows].reverse())),
  ).toBe(once);
  expect(serializeSnapshot(deriveSnapshot(fixture, fixtureRows))).toBe(once);
});

it("refuses a derivation whose source lacks a code the audit names", () => {
  const without: Read = (path) =>
    path === "packages/domain/src/commands.ts" ? "nothing here" : fixture(path);
  expect(() => deriveSnapshot(without, fixtureRows)).toThrow(
    /Missing source code update_failed/u,
  );
});

const audit = (...args: string[]) =>
  spawnSync("bun", ["ledger/source-audit.ts", ...args], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
    timeout: 60_000,
  });

it("checks the snapshot with no repository: exit 0 and the pin and hash it holds", () => {
  const run = audit("--check");
  expect(run.status).toBe(0);
  const report = JSON.parse(run.stdout) as {
    pin: string;
    sha256: string;
    badAnchors: unknown[];
  };
  expect(report.pin).toBe(candidate15Pin);
  expect(report.sha256).toBe(
    parseSnapshot(readFileSync(snapshotFile, "utf8")).sha256,
  );
  expect(report.badAnchors).toEqual([]);
});

it("exits 2, never 0, when --verify or --regenerate has no candidate repository or no pinned commit", () => {
  for (const mode of ["--verify", "--regenerate"]) {
    const missing = audit(mode, "/nonexistent-candidate-15-repository");
    expect(missing.status, mode).toBe(2);
    expect(missing.stderr).toMatch(/no pinned candidate 15 commit/u);
    // The snapshot is untouched by a refused run.
    expect(
      parseSnapshot(readFileSync(snapshotFile, "utf8")).facts,
    ).toHaveLength(1366);
  }
  // The harness's own directory is a repository without the pinned commit.
  expect(
    audit("--verify", new URL("..", import.meta.url).pathname).status,
  ).toBe(2);
});
