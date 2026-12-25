import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CONTRACT_MAJOR_HEADER,
  CredentialInfo,
  RecordingCompare,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
} from "@todo/contract";
import {
  DiagnosticEvent,
  DiagnosticRunId,
  DiagnosticsSnapshot,
  diagnosticEncodedBytes,
  diagnosticsBudgetBytes,
  diagnosticsDetailBudgetBytes,
  diagnosticUnobserved,
  recordingBadRequestRefusals,
  recordingConflictRefusals,
  recordingLimits,
  recordingNotFoundRefusals,
  recordingRefusalRecovery,
  recordingSequenceGaps,
  recordingUnavailableRefusals,
  summarizeServerSpans,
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
  openStream,
  provision,
  rowsAfter,
  settle,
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

        const afterRestartCompare = await restarted.http.call(
          "GET",
          `/diagnostics/profiler/compare?before=${beforeRun}&after=${afterRun}`,
          400,
        );
        expect(afterRestartCompare.body).toMatchObject({
          _tag: "RecordingBadRequest",
          reason: "incomplete_run",
          message: recordingBadRequestRefusals.incomplete_run,
        });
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
        expect(await revokedRes.json()).toEqual(unauthorized("revoked"));

        const revokedAudits = rowsAfter(database, midSeq).filter(
          (row) => row.kind === "AuthAttemptRejected",
        );
        expect(revokedAudits).toEqual([
          expect.objectContaining({
            kind: "AuthAttemptRejected",
            detail: "revoked",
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

        const open = launchServer(binary, home.path, {
          TODO_ALLOWED_HOSTS: "alias.example",
        });
        try {
          const { port } = await open.ready;
          const health = await rawLoopbackRequest(port, "GET", "/health", {
            host: "alias.example",
          });
          expect(health.status).toBe(200);
          for (const host of ["alias.example", "localhost", "127.0.0.1"]) {
            const off = await rawLoopbackRequest(
              port,
              "GET",
              "/diagnostics/profiler/runs",
              { host },
            );
            expect(off.status, host).toBe(403);
            expect(off.json).toMatchObject({
              _tag: "Forbidden",
              code: "profiler_disabled",
            });
          }
        } finally {
          await open.stop();
        }

        const server = launchServer(binary, home.path);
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

    async function exportAllRunEvents(
      port: number,
      owner: string,
      runId: string,
      targetEvents?: number,
    ): Promise<DiagnosticEvent[]> {
      const events: DiagnosticEvent[] = [];
      let cursor = 0;
      for (;;) {
        const res = await fetch(
          `http://127.0.0.1:${port}/diagnostics/profiler/runs/${runId}/export?cursor=${cursor}`,
          { headers: { authorization: `Bearer ${owner}` } },
        );
        expect(res.status).toBe(200);
        const page = Schema.decodeUnknownSync(RecordingExport)(
          await res.json(),
        );
        for (const batch of page.batches) events.push(...batch.events);
        if (
          page.next_cursor === null ||
          (targetEvents !== undefined && events.length >= targetEvents)
        ) {
          return events;
        }
        cursor = page.next_cursor;
      }
    }

    it("serves GET /auth/session (credentials.whoami) on packaged binary with no-store, Bearer identities, and 401 on revoked or invalid credentials", async () => {
      await snapshotFixture(async ({ http, owner, port }) => {
        const ownerRes = await fetch(`http://127.0.0.1:${port}/auth/session`, {
          headers: { authorization: `Bearer ${owner}` },
        });
        expect(ownerRes.status).toBe(200);
        expect(ownerRes.headers.get("cache-control")).toBe("no-store");
        expect(ownerRes.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
        expect(ownerRes.headers.get("server-timing")).toContain(
          "todo-handler;dur=",
        );
        const ownerJson = (await ownerRes.json()) as Record<string, unknown>;
        expect(ownerJson).not.toHaveProperty("credential");
        expect(ownerJson).not.toHaveProperty("secret_hash");
        expect(
          Schema.decodeUnknownSync(CredentialInfo)(ownerJson),
        ).toMatchObject({
          kind: "session",
          name: null,
          profile: null,
          scope: "read-write",
          revoked_at: null,
        });

        const issued = await http.token("whoami-packaged", "work", "read-only");
        const tokenRes = await fetch(`http://127.0.0.1:${port}/auth/session`, {
          headers: { authorization: `Bearer ${issued.credential}` },
        });
        expect(tokenRes.status).toBe(200);
        expect(tokenRes.headers.get("cache-control")).toBe("no-store");
        expect(tokenRes.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
        expect(tokenRes.headers.get("server-timing")).toBeNull();
        expect(
          Schema.decodeUnknownSync(CredentialInfo)(await tokenRes.json()),
        ).toMatchObject({
          kind: "token",
          name: "whoami-packaged",
          profile: "work",
          scope: "read-only",
          revoked_at: null,
        });

        await http.call("DELETE", "/auth/tokens/whoami-packaged", 204);
        const revokedTokenRes = await fetch(
          `http://127.0.0.1:${port}/auth/session`,
          { headers: { authorization: `Bearer ${issued.credential}` } },
        );
        expect(revokedTokenRes.status).toBe(401);
        expect(revokedTokenRes.headers.get("server-timing")).toBeNull();
        expect(await revokedTokenRes.json()).toEqual(unauthorized("revoked"));

        const bogusRes = await fetch(`http://127.0.0.1:${port}/auth/session`, {
          headers: { authorization: "Bearer ses_invalid" },
        });
        expect(bogusRes.status).toBe(401);
        expect(bogusRes.headers.get("server-timing")).toBeNull();
        expect(await bogusRes.json()).toEqual(
          unauthorized("invalid_credential"),
        );

        const missingRes = await fetch(`http://127.0.0.1:${port}/auth/session`);
        expect(missingRes.status).toBe(401);
        expect(missingRes.headers.get("server-timing")).toBeNull();

        await http.call("DELETE", "/auth/session", 204);
        const revokedOwnerRes = await fetch(
          `http://127.0.0.1:${port}/auth/session`,
          { headers: { authorization: `Bearer ${owner}` } },
        );
        expect(revokedOwnerRes.status).toBe(401);
        expect(revokedOwnerRes.headers.get("server-timing")).toBeNull();
        expect(await revokedOwnerRes.json()).toEqual(unauthorized("revoked"));
      });
    });

    it("proves M6-8d X-Todo-Request echo, entry first-use spans, SSE stream.delivery handoff, zero cross-role gaps, and TODO_DIAGNOSTICS_RECORDING=0 on packaged binary", async () => {
      await snapshotFixture(async ({ http, owner, port }) => {
        const traceId = randomUUID();
        const requestId = randomUUID();
        const actionId = randomUUID();

        const firstList = await fetch(
          `http://127.0.0.1:${port}/profiles/work/tasks`,
          {
            headers: {
              authorization: `Bearer ${owner}`,
              "x-todo-trace": traceId,
              "x-todo-request": requestId,
              "x-todo-action": actionId,
            },
          },
        );
        expect(firstList.status).toBe(200);
        expect(firstList.headers.get("x-todo-request")).toBe(requestId);
        expect(firstList.headers.get("server-timing")).toContain(
          "todo-handler;dur=",
        );

        await http.call("GET", "/profiles/work/tasks", 200);

        const streamPromise = openStream(
          port,
          "/profiles/work/patches",
          owner,
          {
            ms: 2_500,
          },
        );
        await settle(200);
        await http.write("POST", "/profiles/work/tasks", {
          title: "m68d-sse-handoff",
        });
        const stream = await streamPromise;
        expect(stream.status).toBe(200);
        expect(stream.frames.some((frame) => frame.event === "patch")).toBe(
          true,
        );

        const observed = await until(async () => {
          const runsRes = await fetch(
            `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
            { headers: { authorization: `Bearer ${owner}` } },
          );
          if (runsRes.status !== 200) return null;
          const runList = Schema.decodeUnknownSync(RecordingRunList)(
            await runsRes.json(),
          );
          const serverRun = runList.runs.find(
            (item) => item.run.app === "server",
          );
          if (!serverRun) return null;
          const events = await exportAllRunEvents(
            port,
            owner,
            serverRun.run.run_id,
            serverRun.events,
          );
          const hasFirstUseTrue = events.some(
            (event) =>
              event.name === "span.finished" &&
              event.process_role === "server" &&
              event.stage === "entry" &&
              event.request_id === requestId &&
              event.metadata !== undefined &&
              event.metadata.operation === "tasks.list" &&
              event.metadata.first_use === true,
          );
          const hasFirstUseFalse = events.some(
            (event) =>
              event.name === "span.finished" &&
              event.process_role === "server" &&
              event.stage === "entry" &&
              event.metadata !== undefined &&
              event.metadata.operation === "tasks.list" &&
              event.metadata.first_use === false,
          );
          const hasCommitSeen = events.some(
            (event) =>
              event.name === "stream.delivery" && event.stage === "commit_seen",
          );
          const hasHandoff = events.some(
            (event) =>
              event.name === "stream.delivery" &&
              event.stage === "transport_handoff" &&
              event.bytes !== null &&
              event.bytes > 0,
          );
          if (
            !hasFirstUseTrue ||
            !hasFirstUseFalse ||
            !hasCommitSeen ||
            !hasHandoff
          )
            return null;
          return events;
        }, "M6-8d server run spans and stream.delivery events");

        expect(recordingSequenceGaps(observed)).toBe(0);
      });

      const home = createScratchDirectory("todo-m68d-off-");
      try {
        const server = launchServer(binary, home.path, {
          TODO_DIAGNOSTICS_RECORDING: "0",
        });
        try {
          const ready = await server.ready;
          const database = join(home.path, ".todo", "todo.db");
          const passphrase = "kill-switch-test-passphrase";
          expect(
            await provision(`${database}.sock`, {
              kind: "init",
              profile: "work",
              passphrase,
            }),
          ).toMatchObject({ kind: "initialized" });
          const client = caller(ready.port);
          const session = await client.login(passphrase);

          expect(
            existsSync(
              join(
                home.path,
                ".todo",
                "diagnostic-recordings",
                "recordings.db",
              ),
            ),
          ).toBe(false);

          const diagRes = await fetch(
            `http://127.0.0.1:${ready.port}/diagnostics`,
            { headers: { authorization: `Bearer ${session}` } },
          );
          expect(diagRes.status).toBe(200);
          const diag = Schema.decodeUnknownSync(DiagnosticsSnapshot)(
            await diagRes.json(),
          );
          expect(diag.profiler).toBeUndefined();
          expect(
            diag.errors.some((item) => item.route === "Recording storage"),
          ).toBe(false);

          const runsRes = await fetch(
            `http://127.0.0.1:${ready.port}/diagnostics/profiler/runs`,
            { headers: { authorization: `Bearer ${session}` } },
          );
          expect(runsRes.status).toBe(503);
          expect(await runsRes.json()).toMatchObject({
            _tag: "ServiceUnavailable",
            reason: "unavailable",
            message: recordingUnavailableRefusals.unavailable,
          });
        } finally {
          const ended = await server.stop();
          expect(ended.stderr).not.toContain("recording unavailable");
        }
      } finally {
        home.remove();
      }
    });

    it("proves M6-8e GET /diagnostics?detail=true budgets, per-operation server summary, compare integrity, and server run persistence across restart", async () => {
      await snapshotFixture(async ({ http, owner, port, restart }) => {
        await http.call("GET", "/profiles", 200);
        await http.call("GET", "/profiles/work/tasks", 200);
        await http.write("POST", "/profiles/work/tasks", {
          title: "m68e-objective-proof",
        });

        const detailSnap = await until(async () => {
          const detailRes = await fetch(
            `http://127.0.0.1:${port}/diagnostics?detail=true`,
            { headers: { authorization: `Bearer ${owner}` } },
          );
          if (detailRes.status !== 200) return null;
          const decoded = Schema.decodeUnknownSync(DiagnosticsSnapshot)(
            await detailRes.json(),
          );
          if (
            !decoded.profiler?.detail ||
            decoded.profiler.detail.recent.length === 0
          )
            return null;
          return decoded;
        }, "M6-8e diagnostics detail snapshot");

        expect(detailSnap.profiler?.budget_bytes).toBe(
          diagnosticsDetailBudgetBytes,
        );
        expect(diagnosticEncodedBytes(detailSnap)).toBeLessThanOrEqual(
          diagnosticsDetailBudgetBytes,
        );
        expect(detailSnap.profiler?.unobserved).toEqual([
          ...diagnosticUnobserved,
        ]);

        const baseRes = await fetch(`http://127.0.0.1:${port}/diagnostics`, {
          headers: { authorization: `Bearer ${owner}` },
        });
        expect(baseRes.status).toBe(200);
        const baseSnap = Schema.decodeUnknownSync(DiagnosticsSnapshot)(
          await baseRes.json(),
        );
        expect(baseSnap.profiler?.budget_bytes).toBe(diagnosticsBudgetBytes);
        expect(baseSnap.profiler?.detail).toBeUndefined();
        expect(diagnosticEncodedBytes(baseSnap)).toBeLessThanOrEqual(
          diagnosticsBudgetBytes,
        );

        const firstServerRunId = detailSnap.profiler?.run_id;
        expect(firstServerRunId).toBeDefined();
        if (!firstServerRunId) return;

        const serverSummary = await until(async () => {
          const runsRes = await fetch(
            `http://127.0.0.1:${port}/diagnostics/profiler/runs`,
            { headers: { authorization: `Bearer ${owner}` } },
          );
          if (runsRes.status !== 200) return null;
          const runList = Schema.decodeUnknownSync(RecordingRunList)(
            await runsRes.json(),
          );
          const serverRun = runList.runs.find(
            (item) => item.run.run_id === firstServerRunId,
          );
          if (!serverRun || serverRun.events === 0) return null;
          const serverEvents = await exportAllRunEvents(
            port,
            owner,
            firstServerRunId,
            serverRun.events,
          );
          const summary = summarizeServerSpans(serverEvents, {
            app: "server",
          });
          return summary.routes.some(
            (row) =>
              row.operation === "tasks.write" && row.by_outcome.completed >= 1,
          )
            ? summary
            : null;
        }, "M6-8e server run summary");
        expect(serverSummary.sequence_gaps).toBe(0);
        expect(serverSummary.clock_discontinuities).toBe(0);
        expect(serverSummary.loss_incomplete).toBe(false);
        expect(serverSummary.phases.length).toBeGreaterThan(0);

        const cleanRun = Schema.decodeUnknownSync(DiagnosticRunId)(
          randomUUID(),
        );
        const gapRun = Schema.decodeUnknownSync(DiagnosticRunId)(randomUUID());
        const cleanAction = randomUUID();
        const gapAction = randomUUID();
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(randomUUID(), cleanRun, [
            makeUiInputEvent(cleanRun, 1, cleanAction),
            makeUiResultEvent(cleanRun, 2, cleanAction, 14),
          ]),
        });
        await http.call("POST", "/diagnostics/profiler/ingest", 200, {
          payload: makeBatch(randomUUID(), gapRun, [
            makeUiInputEvent(gapRun, 1, gapAction),
            makeUiResultEvent(gapRun, 3, gapAction, 19),
          ]),
        });

        const incompleteCompare = await http.call(
          "GET",
          `/diagnostics/profiler/compare?before=${cleanRun}&after=${gapRun}`,
          400,
        );
        expect(incompleteCompare.body).toMatchObject({
          _tag: "RecordingBadRequest",
          reason: "incomplete_run",
          message: recordingBadRequestRefusals.incomplete_run,
        });

        const restarted = await restart();
        const afterSnap = await until(async () => {
          const reply = await restarted.http.call("GET", "/diagnostics", 200);
          const decoded = Schema.decodeUnknownSync(DiagnosticsSnapshot)(
            reply.body,
          );
          return decoded.profiler ? decoded : null;
        }, "M6-8e diagnostics after restart");
        expect(afterSnap.profiler?.run_id).toBeDefined();
        expect(afterSnap.profiler?.run_id).not.toBe(firstServerRunId);

        const afterRuns = Schema.decodeUnknownSync(RecordingRunList)(
          (await restarted.http.call("GET", "/diagnostics/profiler/runs", 200))
            .body,
        );
        expect(
          afterRuns.runs.some((item) => item.run.run_id === firstServerRunId),
        ).toBe(true);
      });
    });
  },
);
