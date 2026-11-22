import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { witnessSpecProblem } from "../ledger/witness-specs.ts";
import {
  dailySeqPaths,
  purgeJournalFilesPath,
  snapshotFaultPaths,
  snapshotFaultStep,
} from "../ledger/witness-specs-snapshots.ts";
import { m63CliDriver, snapshotToken } from "../src/m63-driver.ts";
import { m63Accepts, m63Capture, m63Normalization } from "../src/oracle-m63.ts";
import {
  isM63Scenario,
  m63CliPlan,
  m63Plan,
  m63SnapshotCliPlans,
  m63SnapshotHttpPlans,
  matchesM63Step,
} from "../src/oracle-m63-steps.ts";
import type { ScenarioStep } from "../src/scenario.ts";
import { JsonPointer } from "../src/scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
const signal = new AbortController().signal;
const bind = (inputPath: string, step = "earlier", path = "/body/id") => ({
  inputPath: pointer(inputPath),
  step,
  path: pointer(path),
});

function cliStep(name: string, change: Partial<ScenarioStep> = {}) {
  const plan = m63CliPlan(name);
  if (!plan) throw new Error(name);
  const masked = plan.snapshot === true;
  return {
    id: name,
    surface: "cli",
    input: {
      argv: plan.argv,
      output: plan.output,
      ...(masked && { m63: { snapshot: null } }),
    },
    expect: [],
    bindings: [
      bind("/argv/1"),
      ...(masked ? [bind("/m63/snapshot", "snap-create-existing")] : []),
    ],
    ...change,
  } as unknown as ScenarioStep;
}

function httpStep(name: string, change: Record<string, unknown> = {}) {
  const planned = m63Plan(name);
  if (!planned) throw new Error(name);
  return {
    id: name,
    surface: "http",
    input: {
      kind: planned.kind,
      ...(planned.method && { method: planned.method }),
      ...(planned.segments && { segments: planned.segments }),
      ...(planned.bearer && { bearer: planned.bearer }),
      ...(planned.mode && { mode: planned.mode }),
      ...change,
    },
    expect: [],
  } as unknown as ScenarioStep;
}

it("plans the 15 HTTP and 6 CLI steps of cli-rm-force-snapshots, each once, apart from the other Scenarios", () => {
  expect(m63SnapshotHttpPlans).toHaveLength(15);
  expect(m63SnapshotCliPlans).toHaveLength(6);
  const ids = [...m63SnapshotHttpPlans, ...m63SnapshotCliPlans].map(
    ({ id }) => id,
  );
  expect(new Set(ids).size).toBe(21);
  expect(ids.every((id) => id.startsWith("snap-"))).toBe(true);
  expect(isM63Scenario("cli-rm-force-snapshots")).toBe(true);
  for (const plan of m63SnapshotCliPlans) {
    expect(matchesM63Step(cliStep(plan.id))).toBe(true);
    expect(plan.argv.slice(-2)).toEqual(["--format", "json"]);
    expect(plan.argv.slice(0, 3)).toEqual(["rm", null, "--force"]);
  }
  for (const plan of m63SnapshotHttpPlans)
    expect(matchesM63Step(httpStep(plan.id, { segments: plan.segments }))).toBe(
      true,
    );
  expect(m63SnapshotCliPlans.filter((plan) => plan.snapshot)).toEqual([
    expect.objectContaining({ id: snapshotFaultStep }),
  ]);
});

it("refuses a Snapshot step that is not exactly its plan", () => {
  expect(matchesM63Step(cliStep("snap-force-fault"))).toBe(true);
  // The masked step must carry its Snapshot id binding, and only that one under m63.
  expect(
    matchesM63Step(
      cliStep("snap-force-fault", { bindings: [bind("/argv/1")] }),
    ),
  ).toBe(false);
  expect(
    matchesM63Step(
      cliStep("snap-force-fault", {
        bindings: [bind("/argv/1"), bind("/m63", "x")],
      }),
    ),
  ).toBe(false);
  expect(
    matchesM63Step(
      cliStep("snap-force-fault", {
        bindings: [
          bind("/argv/1"),
          bind("/m63/snapshot", "x"),
          bind("/m63/other", "y"),
        ],
      }),
    ),
  ).toBe(false);
  // A step that is not masked carries no m63 metadata.
  const apply = cliStep("snap-force-apply");
  expect(
    matchesM63Step({
      ...apply,
      input: { ...(apply.input as object), m63: { snapshot: null } },
    } as never),
  ).toBe(false);
  // The fixed words stay fixed: the Version, the credential, the force flag.
  const fault = cliStep("snap-force-fault");
  const argv = (fault.input as { argv: (string | null)[] }).argv;
  for (const [index, word] of [
    [8, "3"],
    [6, "m63-owner"],
    [2, "--dry-run"],
  ] as const)
    expect(
      matchesM63Step({
        ...fault,
        input: {
          ...(fault.input as object),
          argv: argv.map((each, at) => (at === index ? word : each)),
        },
      } as never),
    ).toBe(false);
  // An HTTP step with another method, route or mode is another step.
  expect(
    matchesM63Step(httpStep("snap-create-existing", { method: "PUT" })),
  ).toBe(false);
  expect(
    matchesM63Step(
      httpStep("snap-create-existing", { segments: ["snapshots", "x"] }),
    ),
  ).toBe(false);
  expect(
    matchesM63Step(httpStep("snap-corrupt-older", { mode: "restore" })),
  ).toBe(false);
  expect(
    matchesM63Step(httpStep("snap-restore-older", { mode: "corrupt" })),
  ).toBe(false);
});

it("normalizes a Snapshot's own digest, size and copy path, and ties its id and instant", () => {
  const made = httpStep("snap-create-existing", {
    segments: ["snapshots"],
  });
  expect(m63Normalization(made, "/body/sha256")?.kind).toBe("digest");
  expect(m63Normalization(made, "/body/size")?.kind).toBe("bytes");
  expect(m63Normalization(made, "/body/path")?.kind).toBe("copy");
  expect(m63Normalization(made, "/body/schema_version")?.kind).toBe("schema");
  expect(m63Normalization(made, "/body/id")?.kind).toBe("uuid");
  expect(m63Normalization(made, "/body/created_at")?.kind).toBe("instant");
  for (const kept of [
    "/body/reason",
    "/body/seq",
    "/body/task_counts/0/schema_version",
    "/body/task_counts/0/count",
    "/body/task_counts/0/profile",
    "/body/task_counts/0/size",
    "/body/task_counts/0/path",
    "/body/nested/sha256",
    "/body/sha256/0",
    "/status",
  ])
    expect(m63Normalization(made, kept)).toBeUndefined();
  expect(m63Capture(made, "/body/sha256")?.kind).toBe("digest");
  // Only a step of the Snapshot route reads those keys as the build's own.
  const history = httpStep("snap-history-before", {
    segments: ["profiles", "m63-a", "tasks", null, "history"],
  });
  for (const path of ["/body/sha256", "/body/size", "/body/path"])
    expect(m63Normalization(history, path)).toBeUndefined();
  // The files step: each Snapshot's id and instant, and nothing else.
  const files = httpStep("snap-files-existing");
  expect(m63Normalization(files, "/snapshots/0/id")?.kind).toBe("uuid");
  expect(m63Normalization(files, "/snapshots/12/created_at")?.kind).toBe(
    "instant",
  );
  expect(m63Normalization(files, "/snapshots/3/schema_version")?.kind).toBe(
    "schema",
  );
  for (const kept of [
    "/files",
    "/snapshots/0/rows",
    "/snapshots/0/reason",
    "/snapshots/0/seq",
    "/snapshots/0/checksumMatches",
    "/snapshots/0/sizeMatches",
    "/snapshots/0/pathMatches",
    "/snapshots/x/id",
    "/snapshots/01/id",
    "/snapshots/0/id/0",
  ])
    expect(m63Normalization(files, kept)).toBeUndefined();
  const manifest = httpStep("snap-corrupt-older");
  expect(m63Normalization(manifest, "/changed")).toBeUndefined();
  expect(m63Normalization(manifest, "/mode")).toBeUndefined();
});

it("accepts a digest of 64 hexadecimal digits, a positive size and the path of a Snapshot's own copy, and nothing else", () => {
  const hex = "0123456789abcdef".repeat(4);
  expect(m63Accepts("digest", hex)).toBe(true);
  for (const bad of [
    hex.slice(1),
    `${hex}0`,
    hex.toUpperCase(),
    7,
    null,
    `${hex.slice(0, 63)}g`,
  ])
    expect(m63Accepts("digest", bad)).toBe(false);
  for (const good of [1, 172032, Number.MAX_SAFE_INTEGER])
    expect(m63Accepts("bytes", good)).toBe(true);
  for (const bad of [
    0,
    -1,
    1.5,
    "1",
    null,
    Number.NaN,
    Number.MAX_SAFE_INTEGER + 1,
  ])
    expect(m63Accepts("bytes", bad)).toBe(false);
  for (const good of [1, 7, 9, 172032])
    expect(m63Accepts("schema", good)).toBe(true);
  for (const bad of [0, -1, 1.5, "7", null, Number.NaN])
    expect(m63Accepts("schema", bad)).toBe(false);
  const id = "221793d0-410b-4b41-8f53-716d2820a1ba";
  expect(m63Accepts("copy", `/private/var/x/snapshots/${id}.sqlite`)).toBe(
    true,
  );
  for (const bad of [
    `snapshots/${id}.sqlite`,
    `/private/var/x/snapshots/${id}.json`,
    `/private/var/x/snapshots/${id}`,
    `/private/var/x/snapshots/../snapshots/${id}.sqlite`,
    `/private/var/x/snapshots/not-an-id.sqlite`,
    `/private/var/x/${id}.sqlite`,
    7,
  ])
    expect(m63Accepts("copy", bad)).toBe(false);
});

const refusal = (message: string) => ({
  exitCode: 2,
  signal: null,
  output: {
    kind: "json",
    value: { code: "invalid_snapshot", message, exit_code: 2 },
    stderr: { encoding: "utf8", data: "" },
  },
});
const id = "e0176557-eef8-47f2-a6a9-0a5b39583aff";

it("puts a token where a refusal names the Snapshot the step carries, and nowhere else", async () => {
  const run = (observed: unknown, input: Record<string, unknown>) =>
    m63CliDriver(async () => observed as never)({
      session: {} as never,
      signal,
      input: { argv: ["rm", "x"], output: "json", ...input } as never,
    });
  const named = await run(
    refusal(`Snapshot ${id} checksum mismatch; Purge stopped`),
    { m63: { snapshot: id } },
  );
  expect(named).toEqual(
    refusal(`Snapshot ${snapshotToken} checksum mismatch; Purge stopped`),
  );
  expect(snapshotToken).toBe("<snapshot>");
  // Another Snapshot's id stays: the token proves this one is the one named.
  const other = "11111111-2222-4333-8444-555555555555";
  expect(
    await run(refusal(`Snapshot ${other} checksum mismatch; Purge stopped`), {
      m63: { snapshot: id },
    }),
  ).toEqual(refusal(`Snapshot ${other} checksum mismatch; Purge stopped`));
  // A message that names nothing is returned as it is.
  expect(
    await run(refusal("The Todo command failed."), { m63: { snapshot: id } }),
  ).toEqual(refusal("The Todo command failed."));
  // Every occurrence is replaced.
  expect(
    await run(refusal(`${id} and ${id}`), { m63: { snapshot: id } }),
  ).toEqual(refusal(`${snapshotToken} and ${snapshotToken}`));
  for (const bad of [
    { m63: { snapshot: "not-a-uuid" } },
    { m63: { snapshot: id, extra: 1 } },
    { m63: { snapshot: null } },
    { m63: { other: id } },
    { m63: { stamp: "updated_at", snapshot: id } },
  ])
    await expect(run(refusal("x"), bad)).rejects.toThrow();
  // The step must be a JSON refusal with a message.
  await expect(
    run({ exitCode: 2, output: { kind: "bytes" } }, { m63: { snapshot: id } }),
  ).rejects.toThrow("JSON refusal");
  await expect(
    run(
      { exitCode: 2, output: { kind: "json", value: { code: "x" } } },
      { m63: { snapshot: id } },
    ),
  ).rejects.toThrow("JSON refusal");
});

it("witnesses the temporary Snapshot refusal on the one step and its five paths, with fixed literals", () => {
  const fault = cliStep(snapshotFaultStep);
  // The five paths, each with candidate 15's value and the rewrite's, as literals of their own.
  expect(snapshotFaultPaths).toEqual([
    ["/exitCode", 2, 1],
    ["/output/value/code", "invalid_snapshot", "runtime_error"],
    [
      "/output/value/message",
      "Snapshot <snapshot> checksum mismatch; Purge stopped",
      "The Todo command failed.",
    ],
    ["/output/value/exit_code", 2, 1],
    ["/output/value/exit_meaning", "validation or usage", "runtime failure"],
  ]);
  const row = "cli.error.rm-force.snapshot-checksum";
  const witness = (
    path: string,
    candidate: unknown,
    rewrite: unknown,
    step = fault,
  ) =>
    witnessSpecProblem(step, {
      row,
      ruling: "x",
      step: step.id,
      path: pointer(path),
      candidate: { kind: "value", value: candidate },
      rewrite: { kind: "value", value: rewrite },
    } as never);
  for (const [path, candidate, rewrite] of snapshotFaultPaths)
    expect(witness(path, candidate, rewrite)).toBeUndefined();
  // Not another value, another path, another direction, another step.
  expect(witness("/exitCode", 2, 3)).toBeDefined();
  expect(witness("/exitCode", 1, 2)).toBeDefined();
  expect(
    witness("/output/value/message", "x", "The Todo command failed."),
  ).toBeDefined();
  expect(witness("/output/value/details", 2, 1)).toBeDefined();
  expect(witness("/output/stderr/data", "", "e")).toBeDefined();
  expect(witness("/exitCode", 2, 1, cliStep("snap-force-apply"))).toBeDefined();
  expect(witness("/exitCode", 2, 1, cliStep("snap-force-again"))).toBeDefined();
});

it("names the Task that retires the temporary row, in full", () => {
  const source = readFileSync(
    new URL("../ledger/witness-specs-snapshots.ts", import.meta.url),
    "utf8",
  );
  expect(source).toContain("TEMPORARY");
  expect(source).toContain(
    "PLATFORM P2\n * fc31e89c-a6a5-4f5b-ba48-2d11447f73b9",
  );
});

it("witnesses only the daily Snapshot's position, at its place in each of its twelve listings", () => {
  const row = "http.snapshots.daily-after-init";
  expect(dailySeqPaths).toEqual([
    ["snap-files-existing", "/snapshots/1/seq"],
    ["snap-files-newer", "/snapshots/2/seq"],
    ["snap-files-fault", "/snapshots/2/seq"],
    ["snap-files-purged", "/snapshots/3/seq"],
    ["dr-files", "/snapshots/0/seq"],
    ["dl-files-before", "/snapshots/0/seq"],
    ["dl-files-dry", "/snapshots/0/seq"],
    ["dl-files-after", "/snapshots/1/seq"],
    ["dl-files-restored", "/snapshots/2/seq"],
    ["dl-files-second", "/snapshots/3/seq"],
    ["dl-files-end", "/snapshots/3/seq"],
    ["dl-files-matrix", "/snapshots/3/seq"],
  ]);
  const witness = (
    name: string,
    path: string,
    candidate: unknown,
    rewrite: unknown,
  ) =>
    witnessSpecProblem(httpStep(name), {
      row,
      ruling: "x",
      step: name,
      path: pointer(path),
      candidate: { kind: "value", value: candidate },
      rewrite: { kind: "value", value: rewrite },
    } as never);
  for (const [name, path] of dailySeqPaths)
    expect(witness(name, path, 0, 1)).toBeUndefined();
  // Not another literal, direction, listing position, step, or field.
  expect(
    witness("snap-files-existing", "/snapshots/1/seq", 1, 0),
  ).toBeDefined();
  expect(
    witness("snap-files-existing", "/snapshots/1/seq", 0, 2),
  ).toBeDefined();
  expect(
    witness("snap-files-existing", "/snapshots/0/seq", 0, 1),
  ).toBeDefined();
  expect(
    witness("snap-files-existing", "/snapshots/2/seq", 0, 1),
  ).toBeDefined();
  expect(witness("snap-files-newer", "/snapshots/1/seq", 0, 1)).toBeDefined();
  expect(witness("snap-files-purged", "/snapshots/2/seq", 0, 1)).toBeDefined();
  expect(
    witness("snap-files-existing", "/snapshots/1/rows", 0, 1),
  ).toBeDefined();
  expect(
    witness("snap-history-before", "/snapshots/1/seq", 0, 1),
  ).toBeDefined();
});

it("witnesses the Purge journal only on the one listing after the Purge, at 8 and 9", () => {
  const row = "http.snapshots.purged-journal-at-purge";
  expect(purgeJournalFilesPath).toEqual(["snap-files-purged", "/files"]);
  const witness = (
    name: string,
    path: string,
    candidate: unknown,
    rewrite: unknown,
  ) =>
    witnessSpecProblem(httpStep(name), {
      row,
      ruling: "x",
      step: name,
      path: pointer(path),
      candidate: { kind: "value", value: candidate },
      rewrite: { kind: "value", value: rewrite },
    } as never);
  expect(witness("snap-files-purged", "/files", 8, 9)).toBeUndefined();
  // Not another literal, direction, step or field: the earlier listings keep their own counts.
  expect(witness("snap-files-purged", "/files", 9, 8)).toBeDefined();
  expect(witness("snap-files-purged", "/files", 8, 10)).toBeDefined();
  expect(witness("snap-files-purged", "/files", 7, 9)).toBeDefined();
  expect(witness("snap-files-fault", "/files", 8, 9)).toBeDefined();
  expect(witness("snap-files-newer", "/files", 8, 9)).toBeDefined();
  expect(witness("snap-files-purged", "/snapshots/0/seq", 8, 9)).toBeDefined();
  expect(witness("snap-history-purged", "/files", 8, 9)).toBeDefined();
});

it("names, in the Ledger row of the daily Snapshot, each listing its witness stands at, with its index, and no other", () => {
  const rows = readFileSync(
    new URL("../ledger/data/contract-rulings.tsv", import.meta.url),
    "utf8",
  ).split("\n");
  const cells = rows
    .find((line) => line.startsWith("http.snapshots.daily-after-init\t"))
    ?.split("\t");
  expect(cells).toHaveLength(8);
  const proof = cells?.[7] ?? "";
  expect(proof).toContain("each of 12 listings");
  expect(dailySeqPaths).toHaveLength(12);
  for (const [step, path] of dailySeqPaths) {
    const index = /^\/snapshots\/(\d+)\/seq$/u.exec(path)?.[1];
    expect(index).toBeDefined();
    expect(proof).toContain(`${step} at index ${index}`);
  }
  // No listing the witnesses do not stand at is named, so the text and the paths cannot drift apart.
  expect((proof.match(/ at index \d+/gu) ?? []).length).toBe(12);
  for (const scenario of [
    "cli-rm-force-snapshots",
    "http-m65-delete-rules",
    "http-m65-delete",
  ])
    expect(proof).toContain(scenario);
});
