import { expect, it } from "@effect/vitest";
import {
  DiagnosticJobOperation,
  DiagnosticRouteOperation,
  decodeDiagnosticEvent,
  decodeSpanSample,
} from "../src/index.ts";

const route = DiagnosticRouteOperation.literals;
const job = DiagnosticJobOperation.literals;

const span = (metadata: unknown) => ({
  stage: "job",
  start_ms: 5,
  duration_ms: 1,
  outcome: "failed",
  metadata,
});
const decodes = (metadata: unknown) =>
  decodeSpanSample(span(metadata))._tag === "Some";

const started = (operation: string) => ({
  schema_version: 1,
  run_id: "11111111-1111-4111-8111-111111111111",
  trace_id: "22222222-2222-4222-8222-222222222222",
  span_id: "33333333-3333-4333-8333-333333333333",
  action_id: "44444444-4444-4444-8444-444444444444",
  request_id: "55555555-5555-4555-8555-555555555555",
  process_role: "electron.renderer",
  build_id: "8cafdfc73ce7b04fddbab2391eee4a692f5e02e8",
  contract_id: "unknown",
  category: { inventory_id: "I07", subtype: "task.selection.pointer" },
  mode: "compact",
  input_kind: "pointer",
  workload: "warm",
  sequence: 1,
  monotonic_ms: 8,
  clock_unit: "ms",
  name: "request.started",
  method: "GET",
  operation,
});

it("names the three background jobs apart from the HTTP routes", () => {
  expect(job).toEqual(["snapshots", "credentials", "reminders"]);
  // `credentials` and `reminders` were never HTTP route operations: only the
  // jobs record Spans under those words.
  expect(route).not.toContain("credentials");
  expect(route).not.toContain("reminders");
});

it("keeps snapshots in both lists, the one word they share", () => {
  expect(job.filter((operation) => route.includes(operation as never))).toEqual(
    ["snapshots"],
  );
  expect(route).toContain("snapshots");
});

it("accepts every route and every job operation as Span metadata, with the wire strings unchanged", () => {
  for (const operation of [...route, ...job])
    expect(decodes({ operation }), operation).toBe(true);
  expect(decodes({ operation: "not-an-operation" })).toBe(false);
  expect(decodes({ operation: "jobs" })).toBe(false);
});

it("keeps request.started to the route operations, so a job word is not a request", () => {
  for (const operation of [
    "tasks.list",
    "snapshots",
    "health",
    "profiler.ingest",
    "profiler.runs",
    "profiler.show",
    "profiler.export",
    "profiler.compare",
  ]) {
    expect(route).toContain(operation);
    expect(decodeDiagnosticEvent(started(operation)).kind, operation).toBe(
      "known",
    );
  }
  for (const operation of ["credentials", "reminders", "jobs"])
    expect(decodeDiagnosticEvent(started(operation)).kind, operation).toBe(
      "unknown",
    );
});

it("records a failed pass as an error kind, with storage among them and no free text", () => {
  for (const error of [
    "storage",
    "validation",
    "aborted",
    "internal",
    "unknown",
  ])
    expect(decodes({ operation: "credentials", error }), error).toBe(true);
  expect(
    decodes({
      operation: "credentials",
      error: "SQLITE_BUSY: database locked",
    }),
  ).toBe(false);
});
