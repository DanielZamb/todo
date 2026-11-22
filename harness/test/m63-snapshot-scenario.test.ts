import { expect, it } from "@effect/vitest";
import {
  dailySeqPaths,
  purgeJournalFilesPath,
} from "../ledger/witness-specs-snapshots.ts";
import {
  m63CliPlan,
  m63Plan,
  matchesM63Step,
} from "../src/oracle-m63-steps.ts";
import { oracleRules } from "../src/oracle-rules.ts";
import {
  isCaptureEquality,
  registeredCapture,
  registeredNormalization,
} from "../src/oracle-volatility.ts";
import { loadScenario, type ScenarioStep } from "../src/scenario.ts";

const scenario = await loadScenario(
  new URL("../scenarios/cli-rm-force-snapshots.json", import.meta.url),
);

const find = (name: string) => {
  const found = scenario.steps.find(({ id }) => id === name);
  if (!found) throw new Error(name);
  return found;
};
const value = (name: string, path: string) => {
  const found = find(name).expect.find(
    (entry) => entry.path === path && "value" in entry,
  );
  return found && "value" in found ? found.value : undefined;
};
const sum = (count: (s: ScenarioStep) => number) =>
  scenario.steps.reduce((n, each) => n + count(each), 0);

it("plans the 21 steps exactly, and every rule it uses is registered", () => {
  expect(scenario.id).toBe("cli-rm-force-snapshots");
  expect(scenario.steps.map(({ id }) => id)).toEqual([
    "snap-create-task",
    "snap-create-existing",
    "snap-delete",
    "snap-history-before",
    "snap-preview-owner",
    "snap-preview-writer",
    "snap-preview-unscoped",
    "snap-history-previews",
    "snap-files-existing",
    "snap-create-newer",
    "snap-files-newer",
    "snap-corrupt-older",
    "snap-force-fault",
    "snap-files-fault",
    "snap-history-fault",
    "snap-restore-older",
    "snap-force-apply",
    "snap-files-purged",
    "snap-history-purged",
    "snap-force-again",
    "snap-show-purged",
  ]);
  for (const each of scenario.steps) {
    expect(
      each.surface === "cli"
        ? m63CliPlan(each.id) !== undefined
        : m63Plan(each.id) !== undefined,
    ).toBe(true);
    expect(matchesM63Step(each)).toBe(true);
    for (const path of each.capture ?? [])
      expect(registeredCapture(scenario.id, each, path)).toBeDefined();
    for (const { path, from } of each.equalsCapture ?? [])
      expect(isCaptureEquality(scenario.id, each, path, from)).toBe(true);
  }
  for (const { step: name, path } of scenario.normalize)
    expect(
      registeredNormalization(find(name), path, scenario.id),
    ).toBeDefined();
  expect(oracleRules(scenario).witnesses).toHaveLength(20);
});

it("states what each rule covers", () => {
  expect({
    captures: sum((s) => (s.capture ?? []).length),
    ties: sum((s) => (s.equalsCapture ?? []).length),
    normalizations: scenario.normalize.length,
    expectations: sum((s) => s.expect.length),
  }).toEqual({ captures: 10, ties: 3, normalizations: 30, expectations: 555 });
  // What each normalization is, by the kind of value it reads.
  const kinds: Record<string, number> = {};
  for (const { step: name, path } of scenario.normalize) {
    const type = registeredNormalization(
      find(name),
      path,
      scenario.id,
    )?.valueType;
    kinds[type ?? "none"] = (kinds[type ?? "none"] ?? 0) + 1;
  }
  expect(kinds).toEqual({
    "positive integer schema version": 14,
    "positive integer byte count": 2,
    "SHA-256 digest, 64 lowercase hexadecimal digits": 2,
    "absolute path of a Snapshot copy, <id>.sqlite": 2,
    "RFC 3339 UTC instant": 8,
    UUID: 1,
    "32 lowercase hexadecimal digits": 1,
  });
  const texts = scenario.steps.flatMap((each) =>
    each.expect.flatMap((entry) =>
      "bytes" in entry ? [`${each.id}${entry.path}`] : [],
    ),
  );
  expect(texts).toEqual([
    "snap-force-again/output/value/message",
    "snap-force-again/output/value/details/recovery",
    "snap-show-purged/body/message",
    "snap-show-purged/body/details/recovery",
  ]);
});

it("shows what each listing of the Snapshot folder holds, on both builds, step by step", () => {
  const listing = (name: string, count: number) =>
    Array.from({ length: count }, (_, at) => [
      value(name, `/snapshots/${at}/reason`),
      value(name, `/snapshots/${at}/rows`),
      value(name, `/snapshots/${at}/checksumMatches`),
      value(name, `/snapshots/${at}/seq`),
    ]);
  // The existing copy holds the Task, the daily one (taken before the Task) does not.
  expect(value("snap-files-existing", "/files")).toBe(4);
  expect(listing("snap-files-existing", 2)).toEqual([
    ["m63-existing", 1, true, 7],
    ["daily", 0, true, undefined],
  ]);
  expect(value("snap-files-newer", "/files")).toBe(6);
  expect(listing("snap-files-newer", 3)).toEqual([
    ["m63-newer", 1, true, 8],
    ["m63-existing", 1, true, 7],
    ["daily", 0, true, undefined],
  ]);
  // The fault: the newest copy was redacted first, the older one (its manifest
  // damaged) still holds the Task; the failed pre-purge copy is gone.
  expect(value("snap-files-fault", "/files")).toBe(6);
  expect(listing("snap-files-fault", 3)).toEqual([
    ["m63-newer", 0, true, 8],
    ["m63-existing", 1, false, 7],
    ["daily", 0, true, undefined],
  ]);
  // After the apply: no copy holds the Task, every manifest is true again, and a
  // pre-purge copy stands at the Delete's position. The entry count carries no expectation: its witness holds both
  // builds' literals, 8 and 9, since the rewrite also keeps snapshots/purged.json after a Purge.
  expect(
    find("snap-files-purged").expect.some(({ path }) => path === "/files"),
  ).toBe(false);
  expect(listing("snap-files-purged", 4)).toEqual([
    ["pre-purge", 0, true, 8],
    ["m63-newer", 0, true, 8],
    ["m63-existing", 0, true, 7],
    ["daily", 0, true, undefined],
  ]);
  expect(value("snap-delete", "/body/operation_position/seq")).toBe(8);
  // Every copy's size and path are the manifest's own, in every listing.
  for (const [name, count] of [
    ["snap-files-existing", 2],
    ["snap-files-newer", 3],
    ["snap-files-fault", 3],
    ["snap-files-purged", 4],
  ] as const)
    for (const field of ["sizeMatches", "pathMatches"])
      for (let at = 0; at < count; at++)
        expect(value(name, `/snapshots/${at}/${field}`)).toBe(true);
});

it("runs the Purge arms as candidate 15 does, and expects the fault as candidate 15 words it", () => {
  for (const name of [
    "snap-preview-owner",
    "snap-preview-writer",
    "snap-preview-unscoped",
  ]) {
    expect(value(name, "/exitCode")).toBe(0);
    expect(value(name, "/output/value/status")).toBe("would_purge");
    expect(value(name, "/output/value/dry_run")).toBe(true);
  }
  expect(value("snap-force-apply", "/exitCode")).toBe(0);
  expect(value("snap-force-apply", "/output/value/status")).toBe("deleted");
  expect(value("snap-force-again", "/exitCode")).toBe(3);
  expect(value("snap-force-again", "/output/value/code")).toBe("not_found");
  expect(value("snap-show-purged", "/status")).toBe(404);
  expect(value("snap-corrupt-older", "/mode")).toBe("corrupt");
  expect(value("snap-restore-older", "/mode")).toBe("restore");
  // P2 fc31e89c: the fault is parity, as candidate 15 prints it (its archived stock run, row 15): exit 2, `invalid_snapshot`,
  // the message that names the Snapshot, `exit_code` 2 and its meaning. No witness stands on these paths any more, so each
  // is an expectation; the message carries the Driver's token for the one Snapshot the step's `m63.snapshot` binding names.
  expect(find("snap-force-fault").expect.map(({ path }) => path)).toEqual([
    "/exitCode",
    "/signal",
    "/output/kind",
    "/output/value/code",
    "/output/value/message",
    "/output/value/exit_code",
    "/output/value/exit_meaning",
    "/output/stderr/encoding",
    "/output/stderr/data",
  ]);
  expect(value("snap-force-fault", "/exitCode")).toBe(2);
  expect(value("snap-force-fault", "/output/value/code")).toBe(
    "invalid_snapshot",
  );
  expect(value("snap-force-fault", "/output/value/message")).toBe(
    "Snapshot <snapshot> checksum mismatch; Purge stopped",
  );
  expect(value("snap-force-fault", "/output/value/exit_code")).toBe(2);
  expect(value("snap-force-fault", "/output/value/exit_meaning")).toBe(
    "validation or usage",
  );
  // The mask binds the Snapshot id the refusal must name.
  expect(find("snap-force-fault").bindings).toEqual([
    { inputPath: "/argv/1", step: "snap-create-task", path: "/body/id" },
    {
      inputPath: "/m63/snapshot",
      step: "snap-create-existing",
      path: "/body/id",
    },
  ]);
});

it("witnesses the daily position on four steps and the Purge journal on one, with fixed literals, and no difference at the Snapshot refusal", () => {
  const rows = new Map<string, number>();
  for (const { row, step, path, candidate, rewrite } of scenario.differences ??
    []) {
    rows.set(row, (rows.get(row) ?? 0) + 1);
    if (row === "http.snapshots.daily-after-init") {
      expect(dailySeqPaths.some(([at, p]) => at === step && p === path)).toBe(
        true,
      );
      expect(candidate).toEqual({ kind: "value", value: 0 });
      expect(rewrite).toEqual({ kind: "value", value: 1 });
    }
    // P1 7fd79a4f: the rewrite also writes snapshots/purged.json at Purge, so the one listing after it counts one entry more.
    if (row === "http.snapshots.purged-journal-at-purge") {
      expect([step, path]).toEqual([...purgeJournalFilesPath]);
      expect(candidate).toEqual({ kind: "value", value: 8 });
      expect(rewrite).toEqual({ kind: "value", value: 9 });
    }
  }
  // P2 fc31e89c retired the temporary row: nothing is witnessed at the Snapshot refusal.
  expect(
    (scenario.differences ?? []).some(
      ({ step }) => step === "snap-force-fault",
    ),
  ).toBe(false);
  expect(Object.fromEntries(rows)).toEqual({
    "http.snapshots.daily-after-init": 4,
    "http.snapshots.purged-journal-at-purge": 1,
    "http.header.contract-major": 9,
    "http.task-version.tasks-create.200.body": 3,
    "http.task-version.tasks-delete.200.body": 3,
  });
});

it("binds every listed Snapshot to the reply that made it, by its own id", () => {
  const bound = (name: string, field: "id" | "created_at") => {
    const at = (index: number) => {
      const found = find(name).expect.find(
        (entry) =>
          entry.path === `/snapshots/${index}/${field}` && "value" in entry,
      );
      const source =
        found && "bindings" in found ? found.bindings?.[0] : undefined;
      return source ? [source.step, source.path] : null;
    };
    return [0, 1, 2, 3].map(at);
  };
  const made = (step: string, field: string) => [step, `/body/${field}`];
  const daily = (field: string) => [
    "snap-files-existing",
    `/snapshots/1/${field}`,
  ];
  for (const field of ["id", "created_at"] as const) {
    expect(bound("snap-files-existing", field)).toEqual([
      made("snap-create-existing", field),
      null,
      null,
      null,
    ]);
    for (const name of ["snap-files-newer", "snap-files-fault"])
      expect(bound(name, field)).toEqual([
        made("snap-create-newer", field),
        made("snap-create-existing", field),
        daily(field),
        null,
      ]);
    // The pre-purge copy is new in this listing: its id and instant are normalized, not bound.
    expect(bound("snap-files-purged", field)).toEqual([
      null,
      made("snap-create-newer", field),
      made("snap-create-existing", field),
      daily(field),
    ]);
  }
  // The daily copy first appears in the first listing, where it is captured for the later ones.
  expect(find("snap-files-existing").capture).toEqual([
    "/snapshots/1/id",
    "/snapshots/1/created_at",
  ]);
  expect(
    scenario.normalize
      .filter(({ step }) => step === "snap-files-purged")
      .map(({ path }) => path)
      .filter((path) => /\/snapshots\/0\/(id|created_at)$/u.test(path)),
  ).toEqual(["/snapshots/0/id", "/snapshots/0/created_at"]);
});
