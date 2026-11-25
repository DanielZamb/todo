import { describe, expect, it } from "@effect/vitest";
import {
  M71_OFFER8_BATCHES,
  M71_OFFER8_ROWS,
} from "../src/m71-offer8-catalog.ts";
import {
  type BatchSideRun,
  compareBatchPair,
  normalizePairStep,
  normalizePairValue,
} from "../src/m71-offer8-model.ts";
import {
  verifyHistoryEventVersions,
  verifySseRawTaskVersions,
} from "../src/m71-offer8-verifiers.ts";

describe("M7-1 Offer 8 parity catalog and normalizers (port-free)", () => {
  it("covers all 67 unique Bucket C rows across 6 compact batches", () => {
    expect(M71_OFFER8_BATCHES).toHaveLength(6);
    expect(M71_OFFER8_BATCHES.map((b) => b.rows.length)).toEqual([
      3, 21, 2, 8, 25, 8,
    ]);
    expect(M71_OFFER8_ROWS).toHaveLength(67);
    expect(new Set(M71_OFFER8_ROWS).size).toBe(67);
  });

  it("normalizes live Task versions, volatile timestamps, and deterministic per-side UUID bindings while preserving raw History versions", () => {
    const cId = "11111111-1111-4111-8111-111111111111";
    const rId = "22222222-2222-4222-8222-222222222222";

    const candLive = normalizePairStep({
      id: "create-task",
      method: "POST",
      path: `/profiles/work/tasks/${cId}`,
      status: 200,
      body: {
        id: cId,
        title: "Demo",
        entity_version: 1,
        row_version: 2,
        created_at: "2026-11-24T01:00:00Z",
        deleted_at: null,
      },
    });

    const rewLive = normalizePairStep({
      id: "create-task",
      method: "POST",
      path: `/profiles/work/tasks/${rId}`,
      status: 200,
      body: {
        id: rId,
        title: "Demo",
        version: 2,
        operation_position: { generation: "initial", seq: 4 },
        created_at: "2026-11-24T02:00:00Z",
        deleted_at: null,
      },
    });

    expect(candLive).toEqual(rewLive);

    const rawHistory = normalizePairValue(
      {
        event: {
          kind: "TaskEdited",
          before: { id: cId, title: "Old", entity_version: 1, row_version: 1 },
          after: { id: cId, title: "New", entity_version: 1, row_version: 2 },
        },
      },
      { preserveRawTaskVersion: true },
    );
    expect(rawHistory).toEqual({
      event: {
        kind: "TaskEdited",
        before: {
          id: "<uuid-1>",
          title: "Old",
          entity_version: 1,
          row_version: 1,
        },
        after: {
          id: "<uuid-1>",
          title: "New",
          entity_version: 1,
          row_version: 2,
        },
      },
    });
  });

  it("verifies all 10 raw History event snapshot locations and SSE version progression", () => {
    const snap = (v: number) => ({
      id: "t1",
      entity_version: 1,
      row_version: v,
    });
    const historyCheck = verifyHistoryEventVersions([
      {
        event: {
          kind: "TaskCreated",
          task: snap(1),
          next_occurrences: [snap(1)],
        },
      },
      {
        event: {
          kind: "TaskEdited",
          before: snap(1),
          after: snap(2),
        },
      },
      {
        event: {
          kind: "TaskReverted",
          tasks: [{ before: snap(2), after: snap(3) }],
          replay: { tasks: [{ before: snap(1), after: snap(2) }] },
        },
      },
      {
        event: {
          kind: "TaskAttemptRejected",
          details: {
            witness: {
              details: {
                blockers: [snap(2)],
                done_dependents: [snap(3)],
              },
            },
          },
        },
      },
    ]);
    expect(historyCheck.ok).toBe(true);
    expect(historyCheck.pathsVerified).toHaveLength(10);

    const badHistory = verifyHistoryEventVersions([
      { event: { task: { id: "t1", entity_version: 2, row_version: 1 } } },
    ]);
    expect(badHistory.ok).toBe(false);

    const sseOk = verifySseRawTaskVersions(
      [
        {
          event: "operation",
          data: { event: { kind: "TaskCreated", task: snap(1) } },
        },
        {
          event: "operation",
          data: {
            event: {
              kind: "TaskEdited",
              before: snap(1),
              after: snap(2),
            },
          },
        },
        {
          event: "operation",
          data: {
            event: {
              kind: "TaskEdited",
              task_id: "t1",
              before: snap(2),
              after: snap(3),
            },
          },
        },
      ],
      "t1",
    );
    expect(sseOk).toEqual({ ok: true, failures: [] });
  });

  it("compares candidate vs rewrite runs and catches status, body, SSE, CLI, and invariant drifts", () => {
    const baseRun = (side: "candidate" | "rewrite"): BatchSideRun => ({
      batchId: "batch1-system-auth-openapi",
      side,
      steps: [
        {
          id: "health",
          method: "GET",
          path: "/health",
          status: 200,
          body: {
            service: "todo-server",
            build: side === "candidate" ? "d9a9ef9a" : "f5461cb6",
            contract: side === "candidate" ? "aaa" : "bbb",
            ...(side === "rewrite" ? { contract_major: 1 } : {}),
          },
        },
      ],
      sse: [
        {
          id: "stream-1",
          status: 200,
          headers: { "content-type": "text/event-stream" },
          frames: [{ event: "ready", data: { generation: "initial", seq: 1 } }],
          ended: true,
        },
      ],
      cli: [
        {
          id: "version",
          argv: ["--version"],
          exitCode: 0,
          stdout: "todo-server ok",
          stderr: "",
        },
      ],
      invariants: [
        { id: "health-matches-version", passed: true, detail: "ok" },
      ],
    });

    const match = compareBatchPair(baseRun("candidate"), baseRun("rewrite"));
    expect(match.matched).toBe(true);
    expect(match.differences).toEqual([]);

    const baseRewrite = baseRun("rewrite");
    const badStep: BatchSideRun = {
      ...baseRewrite,
      steps: baseRewrite.steps.map((step) => ({ ...step, status: 500 })),
    };
    expect(compareBatchPair(baseRun("candidate"), badStep).matched).toBe(false);

    const badInvariant: BatchSideRun = {
      ...baseRun("rewrite"),
      invariants: [{ id: "bad", passed: false, detail: "failed check" }],
    };
    expect(
      compareBatchPair(baseRun("candidate"), badInvariant).differences,
    ).toEqual([
      expect.objectContaining({ area: "invariant", id: "rewrite:bad" }),
    ]);
  });

  it("sorts renamed row_version as version, binds 32-hex ids/actors, masks lockout until and volatile query params", () => {
    const mkSide = (
      side: "candidate" | "rewrite",
      hexId: string,
      actorHex: string,
      untilIso: string,
      fp: string,
      stamp: string,
      seq: number,
    ): BatchSideRun => ({
      batchId: "batch2-reads-and-tasks-edges",
      side,
      steps: [
        {
          id: "live-key-order",
          method: "DELETE",
          path: `/profiles/work/tasks?dependency_fingerprint=${fp}&known_stamp=${stamp}&known_seq=${seq}`,
          status: 200,
          body: {
            id: "11111111-1111-4111-8111-111111111111",
            title: "Task",
            ...(side === "candidate"
              ? { entity_version: 1, row_version: 2 }
              : { version: 2 }),
            z_tail: true,
          },
        },
        {
          id: "auth-and-lock",
          method: "POST",
          path: "/auth/sessions",
          status: 429,
          body: {
            id: hexId,
            actor: actorHex,
            digest64: "a".repeat(64),
            message: `Sign-in is locked until ${untilIso}. Wait.`,
          },
        },
      ],
      sse: [],
      cli: [],
      invariants: [],
    });

    const res = compareBatchPair(
      mkSide(
        "candidate",
        "8423af3b5ae53d111bec1461da01b72c",
        "525c20c1d845bc572917896bb1bc92a1",
        "2026-11-25T07:53:37.647Z",
        "fp_aaa",
        "st_aaa",
        24,
      ),
      mkSide(
        "rewrite",
        "70ce54e845ad019161ad60a6bf5103bd",
        "1590a1cf96b5e30209f386f312550a5c",
        "2026-11-25T07:53:40.742Z",
        "fp_bbb",
        "st_bbb",
        25,
      ),
    );
    expect(res.matched).toBe(true);
    expect(res.differences).toEqual([]);
  });
});
