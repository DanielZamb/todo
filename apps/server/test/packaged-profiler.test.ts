import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CONTRACT_MAJOR_HEADER,
  RecordingCompare,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
} from "@todo/contract";
import {
  DiagnosticEvent,
  DiagnosticRunId,
  recordingBadRequestRefusals,
  recordingConflictRefusals,
  recordingLimits,
  recordingNotFoundRefusals,
  recordingRefusalRecovery,
  recordingUnavailableRefusals,
} from "@todo/profiler";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { caller } from "./fixtures/packaged-http.ts";
import { launchServer } from "./fixtures/packaged-process.ts";
import {
  badRequest,
  binary,
  forbidden,
  maxSeq,
  provision,
  rowsAfter,
  snapshotFixture,
  unauthorized,
} from "./fixtures/profile-lifecycle.ts";

const buildId = "deadbeef";
const contractId = "c".repeat(64);
const comparison = {
  fixture_hash: "1".repeat(64),
  script_hash: "2".repeat(64),
  environment_hash: "3".repeat(64),
  configuration: "release" as const,
  render_stage: "presented_frame" as const,
  concurrency: 4,
};

async function until<A>(
  check: () => Promise<A | null>,
  label: string,
  deadlineMs = 8_000,
): Promise<A> {
  const stopAt = Date.now() + deadlineMs;
  for (;;) {
    const value = await check();
    if (value !== null) return value;
    if (Date.now() >= stopAt) {
      throw new Error(`Timed out waiting for ${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

function rawLoopbackRequest(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
) {
  return new Promise<{
    status: number;
    json: unknown;
    headers: Record<string, string | string[] | undefined>;
  }>((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, method, path, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            json: text === "" ? null : JSON.parse(text),
            headers: res.headers,
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.end(body);
    else req.end();
  });
}

function makeUiInputEvent(
  runId: string,
  sequence: number,
  actionId: string,
  overrides: Record<string, unknown> = {},
) {
  return Schema.decodeUnknownSync(DiagnosticEvent)({
    schema_version: 1,
    run_id: runId,
    process_role: "cli",
    build_id: buildId,
    contract_id: contractId,
    category: { inventory_id: "C02", subtype: "list" },
    mode: "terminal",
    input_kind: "command",
    workload: "warm",
    sequence,
    monotonic_ms: sequence * 10,
    clock_unit: "ms",
    trace_id: randomUUID(),
    span_id: randomUUID(),
    action_id: actionId,
    name: "ui.input.observed",
    ...overrides,
  });
}

function makeUiResultEvent(
  runId: string,
  sequence: number,
  actionId: string,
  durationMs: number,
  overrides: Record<string, unknown> = {},
) {
  return Schema.decodeUnknownSync(DiagnosticEvent)({
    schema_version: 1,
    run_id: runId,
    process_role: "cli",
    build_id: buildId,
    contract_id: contractId,
    category: { inventory_id: "C02", subtype: "list" },
    mode: "terminal",
    input_kind: "command",
    workload: "warm",
    sequence,
    monotonic_ms: sequence * 10,
    clock_unit: "ms",
    trace_id: randomUUID(),
    span_id: randomUUID(),
    action_id: actionId,
    name: "ui.result.committed",
    duration_ms: durationMs,
    outcome: "completed",
    render_stage: "stdout_drain",
    correct: true,
    ...overrides,
  });
}

function makeActionStartedEvent(
  runId: string,
  sequence: number,
  actionId: string,
) {
  return Schema.decodeUnknownSync(DiagnosticEvent)({
    schema_version: 1,
    run_id: runId,
    process_role: "cli",
    build_id: buildId,
    contract_id: contractId,
    category: { inventory_id: "C02", subtype: "list" },
    mode: "terminal",
    input_kind: "command",
    workload: "warm",
    sequence,
    monotonic_ms: sequence * 10,
    clock_unit: "ms",
    trace_id: randomUUID(),
    span_id: randomUUID(),
    action_id: actionId,
    name: "ui.action.started",
  });
}

function makeBatch(
  batchId: string,
  runId: string,
  events: unknown[],
  extraRun: Record<string, unknown> = {},
) {
  return {
    schema_version: 1,
    batch_id: batchId,
    run: {
      run_id: runId,
      app: "cli",
      build_id: buildId,
      contract_id: contractId,
      comparison,
      ...extraRun,
    },
    events,
  };
}

describe.skipIf(!binary)(
  "packaged profiler HTTP routes",
  { timeout: 60_000 },
  () => {
    it("persists ingested runs, paginates runs and export, serves show and compare across restart, and honors dry_run", async () => {
      await snapshotFixture(async ({ http, owner, port, restart }) => {
        await http.write("POST", "/profiles/work/tasks", {
          title: "profiler warmup",
        });

        const serverBootRuns = await until(async () => {
          const response = await fetch(
            `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
            { headers: { authorization: `Bearer ${owner}` } },
          );
          if (response.status !== 200) return null;
          expect(response.headers.get("cache-control")).toBe("no-store");
          expect(response.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
          expect(response.headers.get("server-timing")).toContain(
            "todo-handler;dur=",
          );
          expect(response.headers.get("server-timing")).toContain(
            "todo-auth;dur=",
          );
          const list = Schema.decodeUnknownSync(RecordingRunList)(
            await response.json(),
          );
          return list.runs.some((item) => item.run.app === "server")
            ? list
            : null;
        }, "server profiler run");
        expect(serverBootRuns.runs.length).toBeGreaterThanOrEqual(1);

        const dryRunId = randomUUID();
        const dryAction = randomUUID();
        const dryResponse = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/ingest?dry_run=true`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${owner}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(
              makeBatch(randomUUID(), dryRunId, [
                makeUiInputEvent(dryRunId, 1, dryAction),
              ]),
            ),
          },
        );
        expect(dryResponse.status).toBe(200);
        expect(dryResponse.headers.get("cache-control")).toBe("no-store");
        expect(dryResponse.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
        expect(dryResponse.headers.get("server-timing")).toContain(
          "todo-handler;dur=",
        );
        expect(dryResponse.headers.get("server-timing")).toContain(
          "todo-auth;dur=",
        );
        const dryReceipt = Schema.decodeUnknownSync(RecordingReceipt)(
          await dryResponse.json(),
        );
        expect(dryReceipt).toMatchObject({
          accepted: true,
          durability: "validated",
          duplicate: false,
          dry_run: true,
          events: 1,
        });
        const dryMissing = await http.call(
          "GET",
          `/diagnostics/profiler/runs/${dryRunId}`,
          404,
        );
        expect(dryMissing.body).toMatchObject({
          _tag: "NotFound",
          message: recordingNotFoundRefusals.missing_run,
          exit_code: 3,
        });

        const beforeRun = Schema.decodeUnknownSync(DiagnosticRunId)(
          randomUUID(),
        );
        const beforeAction = randomUUID();
        const beforeBatch1 = randomUUID();
        const beforeBatch2 = randomUUID();
        const batch1Payload = makeBatch(beforeBatch1, beforeRun, [
          makeUiInputEvent(beforeRun, 1, beforeAction),
        ]);
        const ingest1 = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          200,
          { payload: batch1Payload },
        );
        const receipt1 = Schema.decodeUnknownSync(RecordingReceipt)(
          ingest1.body,
        );
        expect(receipt1).toMatchObject({
          accepted: true,
          durability: "stored",
          duplicate: false,
          dry_run: false,
          events: 1,
          admission: { incomplete: false, refused_batches: 0 },
        });

        const duplicateReply = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          200,
          { payload: batch1Payload },
        );
        expect(
          Schema.decodeUnknownSync(RecordingReceipt)(duplicateReply.body),
        ).toMatchObject({
          accepted: true,
          durability: "stored",
          duplicate: true,
          dry_run: false,
          events: 1,
          status: { loss: { duplicate_batches: 1 } },
        });

        const ingest2 = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          200,
          {
            payload: makeBatch(beforeBatch2, beforeRun, [
              makeUiResultEvent(beforeRun, 2, beforeAction, 12),
            ]),
          },
        );
        expect(
          Schema.decodeUnknownSync(RecordingReceipt)(ingest2.body),
        ).toMatchObject({
          accepted: true,
          durability: "stored",
          duplicate: false,
          events: 1,
        });

        const afterRun = Schema.decodeUnknownSync(DiagnosticRunId)(
          randomUUID(),
        );
        const afterAction = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(randomUUID(), afterRun, [
            makeUiInputEvent(afterRun, 1, afterAction),
            makeUiResultEvent(afterRun, 2, afterAction, 18),
          ]),
        });

        // A conflicting dry_run=true ingest refuses with 409 without mutating admission or drop counters.
        const dryConflict = await http.call(
          "POST",
          "/diagnostics/profiler/ingest?dry_run=true",
          409,
          {
            payload: makeBatch(randomUUID(), beforeRun, [
              makeUiInputEvent(beforeRun, 1, beforeAction, {
                monotonic_ms: 999,
              }),
            ]),
          },
        );
        expect(dryConflict.body).toMatchObject({
          _tag: "RecordingConflict",
          reason: "sequence_conflict",
          message: recordingConflictRefusals.sequence_conflict,
          recovery: recordingRefusalRecovery,
          exit_code: 4,
        });

        const list0 = Schema.decodeUnknownSync(RecordingRunList)(
          (await http.call("GET", "/diagnostics/profiler/runs", 200)).body,
        );
        expect(
          list0.runs.find((item) => item.run.run_id === beforeRun),
        ).toMatchObject({
          events: 2,
          batches: 2,
        });
        expect(
          list0.runs.find((item) => item.run.run_id === afterRun),
        ).toMatchObject({
          events: 2,
          batches: 1,
        });
        expect(list0.status.loss.dropped_batches).toBe(0);

        const listOffset = Schema.decodeUnknownSync(RecordingRunList)(
          (await http.call("GET", "/diagnostics/profiler/runs?cursor=1", 200))
            .body,
        );
        expect(listOffset.runs).toHaveLength(list0.runs.length - 1);

        const listPast = Schema.decodeUnknownSync(RecordingRunList)(
          (
            await http.call(
              "GET",
              `/diagnostics/profiler/runs?cursor=${list0.runs.length}`,
              200,
            )
          ).body,
        );
        expect(listPast.runs).toEqual([]);
        expect(listPast.next_cursor).toBeNull();

        const showRes = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/runs/${beforeRun}`,
          { headers: { authorization: `Bearer ${owner}` } },
        );
        expect(showRes.status).toBe(200);
        expect(showRes.headers.get("cache-control")).toBe("no-store");
        expect(showRes.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
        expect(showRes.headers.get("server-timing")).toContain(
          "todo-handler;dur=",
        );
        const shown = Schema.decodeUnknownSync(RecordingShow)(
          await showRes.json(),
        );
        expect(shown).toMatchObject({
          run: { run_id: beforeRun, admission: { incomplete: false } },
          omitted_groups: 0,
          clock_discontinuities: 0,
          sequence_gaps: 0,
          recovery_uncertain: false,
          unattributed_lost_starts: 0,
        });
        expect(shown.summary[0]).toMatchObject({
          completed_samples: 1,
          p50_ms: 12,
        });

        const export1Res = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/runs/${beforeRun}/export`,
          { headers: { authorization: `Bearer ${owner}` } },
        );
        expect(export1Res.status).toBe(200);
        expect(export1Res.headers.get("cache-control")).toBe("no-store");
        expect(export1Res.headers.get("server-timing")).toContain(
          "todo-handler;dur=",
        );
        const page1 = Schema.decodeUnknownSync(RecordingExport)(
          await export1Res.json(),
        );
        expect(page1.batches).toHaveLength(1);
        expect(page1.batches[0]).toMatchObject({
          batch_id: beforeBatch1,
          events: [{ sequence: 1 }],
        });
        expect(page1.next_cursor).toEqual(expect.any(Number));

        const page2 = Schema.decodeUnknownSync(RecordingExport)(
          (
            await http.call(
              "GET",
              `/diagnostics/profiler/runs/${beforeRun}/export?cursor=${page1.next_cursor}`,
              200,
            )
          ).body,
        );
        expect(page2.batches).toHaveLength(1);
        expect(page2.batches[0]).toMatchObject({
          batch_id: beforeBatch2,
          events: [{ sequence: 2 }],
        });
        expect(page2.next_cursor).toBeNull();

        const compareRes = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/compare?before=${beforeRun}&after=${afterRun}`,
          { headers: { authorization: `Bearer ${owner}` } },
        );
        expect(compareRes.status).toBe(200);
        expect(compareRes.headers.get("cache-control")).toBe("no-store");
        expect(compareRes.headers.get("server-timing")).toContain(
          "todo-handler;dur=",
        );
        const compared = Schema.decodeUnknownSync(RecordingCompare)(
          await compareRes.json(),
        );
        expect(compared.comparable).toBe(true);
        expect(compared.before.run.run_id).toBe(beforeRun);
        expect(compared.after.run.run_id).toBe(afterRun);
        expect(compared.before.summary[0]?.p50_ms).toBe(12);
        expect(compared.after.summary[0]?.p50_ms).toBe(18);

        const restarted = await restart();

        const afterRestartList = Schema.decodeUnknownSync(RecordingRunList)(
          (await restarted.http.call("GET", "/diagnostics/profiler/runs", 200))
            .body,
        );
        expect(afterRestartList.runs.map((item) => item.run.run_id)).toEqual(
          expect.arrayContaining([beforeRun, afterRun]),
        );

        const afterRestartShow = Schema.decodeUnknownSync(RecordingShow)(
          (
            await restarted.http.call(
              "GET",
              `/diagnostics/profiler/runs/${beforeRun}`,
              200,
            )
          ).body,
        );
        expect(afterRestartShow.recovery_uncertain).toBe(true);
        expect(afterRestartShow.summary[0]?.evidence).toBe("incomplete");
        expect(afterRestartShow.summary[0]?.p50_ms).toBe(12);

        const afterRestartPage1 = Schema.decodeUnknownSync(RecordingExport)(
          (
            await restarted.http.call(
              "GET",
              `/diagnostics/profiler/runs/${beforeRun}/export`,
              200,
            )
          ).body,
        );
        expect(afterRestartPage1.batches[0]?.batch_id).toBe(beforeBatch1);

        const afterRestartCompare = Schema.decodeUnknownSync(RecordingCompare)(
          (
            await restarted.http.call(
              "GET",
              `/diagnostics/profiler/compare?before=${beforeRun}&after=${afterRun}`,
              200,
            )
          ).body,
        );
        expect(afterRestartCompare.comparable).toBe(true);
        expect(afterRestartCompare.after.recovery_uncertain).toBe(true);
        expect(afterRestartCompare.after.summary[0]?.p50_ms).toBe(18);
      });
    });

    it("returns 409 for all four ingest conflicts, handles empty incomplete export vs past-end, enforces 413 body cap, and returns 400 and 404 refusals", async () => {
      await snapshotFixture(async ({ http, owner, port }) => {
        const conflictRun = randomUUID();
        const sharedBatch = randomUUID();
        const actionId = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(sharedBatch, conflictRun, [
            makeUiInputEvent(conflictRun, 1, randomUUID()),
          ]),
        });
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(randomUUID(), conflictRun, [
            makeActionStartedEvent(conflictRun, 2, actionId),
          ]),
        });

        const batchConflict = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          409,
          {
            payload: makeBatch(sharedBatch, conflictRun, [
              makeUiInputEvent(conflictRun, 3, randomUUID()),
            ]),
          },
        );
        expect(batchConflict.body).toMatchObject({
          _tag: "RecordingConflict",
          reason: "batch_conflict",
          message: recordingConflictRefusals.batch_conflict,
          recovery: recordingRefusalRecovery,
          exit_code: 4,
        });

        const sequenceConflict = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          409,
          {
            payload: makeBatch(randomUUID(), conflictRun, [
              makeUiInputEvent(conflictRun, 1, randomUUID(), {
                monotonic_ms: 999,
              }),
            ]),
          },
        );
        expect(sequenceConflict.body).toMatchObject({
          _tag: "RecordingConflict",
          reason: "sequence_conflict",
          message: recordingConflictRefusals.sequence_conflict,
          recovery: recordingRefusalRecovery,
          exit_code: 4,
        });

        const runConflict = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          409,
          {
            payload: makeBatch(
              randomUUID(),
              conflictRun,
              [
                makeUiInputEvent(conflictRun, 4, randomUUID(), {
                  build_id: "cafebabe",
                }),
              ],
              { build_id: "cafebabe" },
            ),
          },
        );
        expect(runConflict.body).toMatchObject({
          _tag: "RecordingConflict",
          reason: "run_conflict",
          message: recordingConflictRefusals.run_conflict,
          recovery: recordingRefusalRecovery,
          exit_code: 4,
        });

        const actionConflict = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          409,
          {
            payload: makeBatch(randomUUID(), conflictRun, [
              makeActionStartedEvent(conflictRun, 5, actionId),
            ]),
          },
        );
        expect(actionConflict.body).toMatchObject({
          _tag: "RecordingConflict",
          reason: "action_conflict",
          message: recordingConflictRefusals.action_conflict,
          recovery: recordingRefusalRecovery,
          exit_code: 4,
        });

        const conflictShown = Schema.decodeUnknownSync(RecordingShow)(
          (
            await http.call(
              "GET",
              `/diagnostics/profiler/runs/${conflictRun}`,
              200,
            )
          ).body,
        );
        expect(conflictShown.run.admission).toMatchObject({
          incomplete: true,
          refused_batches: 4,
        });

        // Complete baseline run for compare checks
        const baselineRun = randomUUID();
        const baseAction = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(randomUUID(), baselineRun, [
            makeUiInputEvent(baselineRun, 1, baseAction),
            makeUiResultEvent(baselineRun, 2, baseAction, 14),
          ]),
        });

        // Empty incomplete run: deterministic cursor=0 export vs empty past-end export
        const emptyIncompleteRun = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(randomUUID(), emptyIncompleteRun, [], {
            admission: {
              schema_version: 1,
              policy: "whole_batch",
              refused_batches: 1,
              unadmitted_events: 1,
              incomplete: true,
            },
          }),
        });
        const exportZeroA = Schema.decodeUnknownSync(RecordingExport)(
          (
            await http.call(
              "GET",
              `/diagnostics/profiler/runs/${emptyIncompleteRun}/export`,
              200,
            )
          ).body,
        );
        const exportZeroB = Schema.decodeUnknownSync(RecordingExport)(
          (
            await http.call(
              "GET",
              `/diagnostics/profiler/runs/${emptyIncompleteRun}/export`,
              200,
            )
          ).body,
        );
        expect(exportZeroA).toMatchObject({
          batches: [{ batch_id: emptyIncompleteRun, events: [] }],
          next_cursor: null,
        });
        expect(exportZeroB.batches).toEqual(exportZeroA.batches);

        const expiredCursor = await http.call(
          "GET",
          `/diagnostics/profiler/runs/${emptyIncompleteRun}/export?cursor=5`,
          400,
        );
        expect(expiredCursor.body).toMatchObject({
          _tag: "RecordingBadRequest",
          reason: "expired_cursor",
          message: recordingBadRequestRefusals.expired_cursor,
          exit_code: 2,
        });

        // > 128 KiB ingest body -> 413
        const oversized = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/ingest`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${owner}`,
              "content-type": "application/json",
            },
            body: "x".repeat(recordingLimits.batchBytes + 1),
          },
        );
        expect(oversized.status).toBe(413);

        // Anti-forgery & invalid batch -> 400
        const forgedServerRun = randomUUID();
        const forgedServer = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          400,
          {
            payload: makeBatch(
              randomUUID(),
              forgedServerRun,
              [
                {
                  ...makeUiInputEvent(forgedServerRun, 1, randomUUID()),
                  process_role: "server",
                },
              ],
              { app: "server" },
            ),
          },
        );
        expect(forgedServer.body).toEqual(badRequest("payload"));

        const forgedEngineRun = randomUUID();
        const forgedEngine = await http.call(
          "POST",
          "/diagnostics/profiler/ingest",
          400,
          {
            payload: makeBatch(randomUUID(), forgedEngineRun, [
              Schema.decodeUnknownSync(DiagnosticEvent)({
                schema_version: 1,
                run_id: forgedEngineRun,
                process_role: "cli",
                build_id: buildId,
                contract_id: contractId,
                category: { inventory_id: "unknown", subtype: "unknown" },
                mode: "terminal",
                input_kind: "command",
                workload: "cold",
                sequence: 1,
                monotonic_ms: 10,
                clock_unit: "ms",
                trace_id: randomUUID(),
                span_id: randomUUID(),
                name: "span.finished",
                stage: "engine_load",
                start_ms: 0,
                duration_ms: 5,
                outcome: "completed",
                metadata: {
                  version: "3.54.1",
                  sourceId: `2026-10-16 14:45:20 ${"e".repeat(64)}`,
                },
              }),
            ]),
          },
        );
        expect(forgedEngine.body).toMatchObject({
          _tag: "BadRequest",
          message: "Invalid recording batch",
          exit_code: 2,
        });

        const malformedJson = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/ingest`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${owner}`,
              "content-type": "application/json",
            },
            body: "{",
          },
        );
        expect(malformedJson.status).toBe(400);
        expect(await malformedJson.json()).toEqual(badRequest("payload"));

        await http.call(
          "GET",
          `/diagnostics/profiler/runs/${baselineRun}/export?cursor=-1`,
          400,
        );

        // Compare refusals -> 400
        const noCompareRun = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: {
            schema_version: 1,
            batch_id: randomUUID(),
            run: {
              run_id: noCompareRun,
              app: "cli",
              build_id: buildId,
              contract_id: contractId,
            },
            events: [makeUiInputEvent(noCompareRun, 1, randomUUID())],
          },
        });
        const macosRun = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(
            randomUUID(),
            macosRun,
            [
              makeUiInputEvent(macosRun, 1, randomUUID(), {
                process_role: "macos",
              }),
            ],
            { app: "macos" },
          ),
        });
        const otherFixtureRun = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(
            randomUUID(),
            otherFixtureRun,
            [makeUiInputEvent(otherFixtureRun, 1, randomUUID())],
            { comparison: { ...comparison, fixture_hash: "9".repeat(64) } },
          ),
        });

        for (const [before, after, reason] of [
          [conflictRun, baselineRun, "incomplete_run"],
          [noCompareRun, baselineRun, "missing_comparison"],
          [baselineRun, macosRun, "app_mismatch"],
          [baselineRun, otherFixtureRun, "fixture_mismatch"],
        ] as const) {
          const refused = await http.call(
            "GET",
            `/diagnostics/profiler/compare?before=${before}&after=${after}`,
            400,
          );
          expect(refused.body, reason).toMatchObject({
            _tag: "RecordingBadRequest",
            reason,
            message: recordingBadRequestRefusals[reason],
            exit_code: 2,
          });
        }

        // Unknown run UUID -> 404
        const missingRun = randomUUID();
        for (const path of [
          `/diagnostics/profiler/runs/${missingRun}`,
          `/diagnostics/profiler/runs/${missingRun}/export`,
          `/diagnostics/profiler/compare?before=${missingRun}&after=${baselineRun}`,
          `/diagnostics/profiler/compare?before=${baselineRun}&after=${missingRun}`,
        ]) {
          const reply = await http.call("GET", path, 404);
          expect(reply.body, path).toMatchObject({
            _tag: "NotFound",
            message: recordingNotFoundRefusals.missing_run,
            exit_code: 3,
          });
        }
      });
    });

    it("enforces Owner Session auth with audit and no Server-Timing on refusal, direct loopback and proxy 403, and 503 unavailability while GET /diagnostics stays 200", async () => {
      await snapshotFixture(async ({ http, database, owner, port }) => {
        const beforeSeq = maxSeq(database);
        const token = (await http.token("profiler-token", null, "read-write"))
          .credential;

        const tokenRes = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
          { headers: { authorization: `Bearer ${token}` } },
        );
        expect(tokenRes.status).toBe(403);
        expect(tokenRes.headers.get("server-timing")).toBeNull();
        expect(await tokenRes.json()).toEqual(forbidden("owner_required"));

        for (const proxyHeader of [
          "forwarded",
          "x-forwarded-for",
          "x-forwarded-host",
          "x-forwarded-proto",
        ]) {
          const proxied = await fetch(
            `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
            {
              headers: {
                authorization: `Bearer ${owner}`,
                [proxyHeader]: "127.0.0.1",
              },
            },
          );
          expect(proxied.status, proxyHeader).toBe(403);
          expect(await proxied.json()).toMatchObject({
            code: "forbidden_proxy",
          });
        }

        const initialAudits = rowsAfter(database, beforeSeq).filter(
          (row) => row.kind === "AuthAttemptRejected",
        );
        expect(initialAudits).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: "AuthAttemptRejected",
              detail: "owner_required",
            }),
          ]),
        );

        const midSeq = maxSeq(database);
        await http.call("DELETE", "/auth/session", 204);
        const revokedRes = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
          { headers: { authorization: `Bearer ${owner}` } },
        );
        expect(revokedRes.status).toBe(401);
        expect(revokedRes.headers.get("server-timing")).toBeNull();
        expect(await revokedRes.json()).toEqual(
          unauthorized("invalid_credential"),
        );

        const revokedAudits = rowsAfter(database, midSeq).filter(
          (row) => row.kind === "AuthAttemptRejected",
        );
        expect(revokedAudits).toEqual([
          expect.objectContaining({
            kind: "AuthAttemptRejected",
            detail: "invalid_credential",
          }),
        ]);

        const bogusRes = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
          { headers: { authorization: "Bearer ses_invalid" } },
        );
        expect(bogusRes.status).toBe(401);
        expect(bogusRes.headers.get("server-timing")).toBeNull();
        expect(await bogusRes.json()).toEqual(
          unauthorized("invalid_credential"),
        );

        const missingAuthRes = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
        );
        expect(missingAuthRes.status).toBe(401);
        expect(missingAuthRes.headers.get("server-timing")).toBeNull();
        expect(await missingAuthRes.json()).toEqual(
          unauthorized("invalid_credential"),
        );
      });

      const home = createScratchDirectory("todo-m68c-prof-");
      try {
        const recordingDir = join(home.path, ".todo", "diagnostic-recordings");
        mkdirSync(recordingDir, { recursive: true, mode: 0o700 });
        writeFileSync(join(recordingDir, "recordings.db"), "foreign database", {
          mode: 0o600,
        });

        const server = launchServer(binary, home.path, {
          TODO_ALLOWED_HOSTS: "alias.example",
        });
        try {
          const ready = await server.ready;
          const database = join(home.path, ".todo", "todo.db");
          const passphrase = "profiler-test-passphrase";
          expect(
            await provision(`${database}.sock`, {
              kind: "init",
              profile: "work",
              passphrase,
            }),
          ).toMatchObject({ kind: "initialized" });
          const client = caller(ready.port);
          const session = await client.login(passphrase);

          const healthAlias = await rawLoopbackRequest(
            ready.port,
            "GET",
            "/health",
            { host: "alias.example" },
          );
          expect(healthAlias.status).toBe(200);

          const aliasBlocked = await rawLoopbackRequest(
            ready.port,
            "GET",
            "/diagnostics/profiler/runs",
            {
              host: "alias.example",
              authorization: `Bearer ${session}`,
            },
          );
          expect(aliasBlocked.status).toBe(403);
          expect(aliasBlocked.json).toMatchObject({
            code: "forbidden_host",
          });

          const diagnosticsRes = await fetch(
            `http://127.0.0.1:${ready.port}/diagnostics`,
            { headers: { authorization: `Bearer ${session}` } },
          );
          expect(diagnosticsRes.status).toBe(200);

          const missingRun = randomUUID();
          const secondMissingRun = randomUUID();
          for (const req of [
            {
              method: "POST",
              path: "/diagnostics/profiler/ingest",
              body: JSON.stringify(
                makeBatch(randomUUID(), missingRun, [
                  makeUiInputEvent(missingRun, 1, randomUUID()),
                ]),
              ),
            },
            { method: "GET", path: "/diagnostics/profiler/runs" },
            {
              method: "GET",
              path: `/diagnostics/profiler/runs/${missingRun}`,
            },
            {
              method: "GET",
              path: `/diagnostics/profiler/runs/${missingRun}/export`,
            },
            {
              method: "GET",
              path: `/diagnostics/profiler/compare?before=${missingRun}&after=${secondMissingRun}`,
            },
          ]) {
            const reply = await fetch(
              `http://127.0.0.1:${ready.port}${req.path}`,
              {
                method: req.method,
                headers: {
                  authorization: `Bearer ${session}`,
                  ...(req.body !== undefined
                    ? { "content-type": "application/json" }
                    : {}),
                },
                ...(req.body !== undefined ? { body: req.body } : {}),
              },
            );
            expect(reply.status, req.path).toBe(503);
            expect(await reply.json()).toMatchObject({
              _tag: "ServiceUnavailable",
              reason: "unavailable",
              message: recordingUnavailableRefusals.unavailable,
              exit_code: 1,
            });
          }
        } finally {
          const ended = await server.stop();
          expect(ended.stderr).toContain("recording unavailable");
        }
      } finally {
        home.remove();
      }
    });
  },
);
