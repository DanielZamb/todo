import { expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import { prepareArgv } from "../src/argv.ts";
import { renderFailure } from "../src/failure-output.ts";
import { listInput } from "../src/list-input.ts";
import { CliFailure, ErrorResponse } from "../src/output.ts";
import { manualPage } from "../src/reference.ts";
import { guides } from "../src/reference-guides.ts";

type RawListOptions = Parameters<typeof listInput>[0];

function makeListOptions(over: Partial<RawListOptions> = {}): RawListOptions {
  return {
    ready: false,
    blocked: false,
    order: Option.none(),
    status: Option.none(),
    project: Option.none(),
    tag: [],
    priority: Option.none(),
    today: false,
    overdue: false,
    inbox: false,
    due: Option.none(),
    scheduled: Option.none(),
    attachment: Option.none(),
    text: Option.none(),
    filter: Option.none(),
    prefix: Option.none(),
    energy: Option.none(),
    estimate: Option.none(),
    ...over,
  };
}

function captureCliFailure(fn: () => void): CliFailure {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CliFailure);
    return error as CliFailure;
  }
  throw new Error("Expected CliFailure to be thrown");
}

it("accepts todo list --status all with zero status predicates and echoes status: 'all' in filters", () => {
  const bare = listInput(makeListOptions());
  expect(bare.query.filter).toEqual({ kind: "And", predicates: [] });
  expect(bare.reported).toEqual({});

  const explicitAll = listInput(
    makeListOptions({ status: Option.some("all") }),
  );
  expect(explicitAll.query).toEqual(bare.query);
  expect(explicitAll.reported).toEqual({ status: "all" });

  const combined = listInput(
    makeListOptions({
      status: Option.some("all"),
      project: Option.some("Work"),
      priority: Option.some("P1"),
      text: Option.some("renewal"),
      ready: true,
    }),
  );
  expect(combined.reported).toEqual({
    ready: "true",
    project: "Work",
    priority: "P1",
    text: "renewal",
    status: "all",
  });
  expect(
    combined.query.filter?.predicates.some(
      (predicate) =>
        "status" in predicate || JSON.stringify(predicate).includes("Status"),
    ),
  ).toBe(false);
});

it("keeps explicit status values working and rejects invalid --status values naming all", () => {
  const openOnly = listInput(makeListOptions({ status: Option.some("open") }));
  expect(openOnly.reported).toEqual({ status: "open" });
  expect(openOnly.query.filter?.predicates.length).toBeGreaterThan(0);

  for (const bad of ["bogus", "ALL", " all "]) {
    const failure = captureCliFailure(() =>
      listInput(makeListOptions({ status: Option.some(bad) })),
    );
    expect(failure.exitCode).toBe(2);
    expect(failure.code).toBe("invalid_args");
    expect(failure.message).toBe(
      "--status must be all, open, done, cancelled, snoozed or closed",
    );
  }
});

it("hints on todo list --all and --no-all with exit 2 invalid_args in md, table, and json", () => {
  for (const argv of [
    ["list", "--all"],
    ["list", "--all", "--text", "M4-"],
    ["list", "--text", "harness", "--all"],
    ["list", "--all", "--profile", "work", "--format", "json"],
    ["list", "--all=true"],
    ["list", "--no-all"],
    ["--all", "list"],
  ]) {
    const prepared = prepareArgv(argv);
    const failure = captureCliFailure(() => prepared.validate());
    expect(failure.exitCode).toBe(2);
    expect(failure.code).toBe("invalid_args");
    expect(failure.message).toContain("todo list");
    expect(failure.message).toContain("--status all");
    expect(failure.message).toContain("already returns all statuses");

    const decoded = Schema.decodeUnknownSync(ErrorResponse)(
      JSON.parse(renderFailure(failure, "json")),
    );
    expect(decoded.exit_code).toBe(2);
    expect(decoded.code).toBe("invalid_args");
    expect(decoded.message).toBe(failure.message);
    expect(renderFailure(failure, "md")).toContain(failure.message);
    expect(renderFailure(failure, "table")).toContain(failure.message);
  }
});

it("does not trigger the --all hint across --, value payloads, --help, or non-list commands", () => {
  for (const argv of [
    ["list", "--", "--all"],
    ["list", "--text=--all"],
    ["list", "--all", "--help"],
    ["list", "--help", "--all"],
    ["add", "--all"],
  ]) {
    expect(() => prepareArgv(argv).validate()).not.toThrow();
  }

  const missingValue = captureCliFailure(() =>
    prepareArgv(["list", "--text", "--all"]).validate(),
  );
  expect(missingValue.exitCode).toBe(2);
  expect(missingValue.message).toContain("--text requires a value");
});

it("documents --status all and default all in todo list --help and todo man list", () => {
  expect(guides.list.flags).toContain(
    "--status all|open|closed|done|cancelled|snoozed (default all)",
  );
  expect(manualPage("list")).toContain(
    "--status all|open|closed|done|cancelled|snoozed (default all)",
  );
});
