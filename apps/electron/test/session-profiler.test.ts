import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import {
  type IncomingRecordingBatch,
  type RecordedRun,
  type RecordingCompare,
  type RecordingExport,
  type RecordingReceipt,
  type RecordingRunList,
  type RecordingShow,
  type RecordingStatus,
  recordingRefusalRecovery,
} from "@todo/profiler";
import {
  frame,
  full,
  openFeed,
  refuse,
  unauthorized,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { desktopHttpPipe } from "../desktop/http-pipe.ts";
import { connectDesktop } from "../src/session/connection.ts";
import { createDesktopSession } from "../src/session/session.ts";
import { createAdminScopeStore } from "../src/session/session-diagnostics.ts";
import {
  createProfilerBridge,
  type ProfilerRunId,
} from "../src/session/session-profiler.ts";
import type { View } from "../src/session/session-types.ts";
import { removals } from "./auth-rule-removals.ts";
import { at, source } from "./auth-session-cases.ts";
import { taskRuleRemovals } from "./task-rule-removals.ts";

const runA = "00000000-0000-4000-8000-000000000001" as ProfilerRunId;
const runB = "00000000-0000-4000-8000-000000000002" as ProfilerRunId;
const batchA = "00000000-0000-4000-8000-000000000010" as ProfilerRunId;
const sourceId = `2026-11-24 12:00:00 ${"a".repeat(64)}`;

const sampleStatus: RecordingStatus = {
  bytes: 2048,
  queued_bytes: 0,
  batches: 2,
  loss: {
    dropped_batches: 0,
    dropped_events: 0,
    expired_events: 0,
    capacity_events: 0,
    storage_failures: 0,
    duplicate_batches: 0,
    admission_bytes: 512,
  },
  admission_bytes: 512,
};

function sampleRecordedRun(id: ProfilerRunId): RecordedRun {
  return {
    run_id: id,
    build_id: "dev" as never,
    contract_id: "unknown" as never,
    app: "electron",
    engine: { version: "3.54.1", sourceId } as never,
    admission: {
      schema_version: 1,
      policy: "whole_batch",
      refused_batches: 0,
      unadmitted_events: 0,
      incomplete: false,
    },
  };
}

function sampleRunList(): RecordingRunList {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    runs: [
      {
        run: sampleRecordedRun(runA),
        events: 4,
        bytes: 1024,
        batches: 1,
      },
    ],
    next_cursor: 1,
    status: sampleStatus,
  };
}

function sampleShow(id: ProfilerRunId = runA): RecordingShow {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    run: sampleRecordedRun(id),
    summary: [],
    omitted_groups: 0,
    clock_discontinuities: 0,
    sequence_gaps: 0,
    recovery_uncertain: false,
    unattributed_lost_starts: 0,
    status: sampleStatus,
  };
}

function sampleExport(): RecordingExport {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    batches: [
      {
        schema_version: 1,
        batch_id: batchA,
        events: [],
        run: {
          ...sampleRecordedRun(runA),
          admission: {
            schema_version: 1,
            policy: "whole_batch",
            refused_batches: 0,
            unadmitted_events: 0,
            incomplete: true,
          },
        },
      },
    ],
    next_cursor: 1,
    status: sampleStatus,
  };
}

function sampleCompare(): RecordingCompare {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    before: sampleShow(runA),
    after: sampleShow(runB),
    comparable: true,
  };
}

function sampleReceipt(dryRun: boolean): RecordingReceipt {
  return {
    generated_at: "2026-11-24T12:00:00.000Z" as never,
    accepted: true,
    durability: dryRun ? "validated" : "stored",
    duplicate: false,
    dry_run: dryRun,
    events: 0,
    admission: {
      schema_version: 1,
      policy: "whole_batch",
      refused_batches: 0,
      unadmitted_events: 0,
      incomplete: true,
    },
    status: sampleStatus,
  };
}

function sampleIncomingBatch(): IncomingRecordingBatch {
  return {
    schema_version: 1,
    batch_id: batchA,
    events: [],
    run: {
      run_id: runA,
      build_id: "dev" as never,
      contract_id: "unknown" as never,
      app: "electron",
      admission: {
        schema_version: 1,
        policy: "whole_batch",
        refused_batches: 0,
        unadmitted_events: 0,
        incomplete: true,
      },
    },
  };
}

function profilerResponse(payload: unknown) {
  return Response.json(payload, {
    headers: {
      "X-Todo-Contract-Major": "1",
      "Cache-Control": "no-store",
    },
  });
}

it("keeps session.ts untouched with 17 markers and all new profiler UI/session files under 600 lines and token rules", () => {
  const sessionUrl = new URL("../src/session/session.ts", import.meta.url);
  const sessionText = readFileSync(sessionUrl, "utf8");
  const sessionLines =
    sessionText.split("\n").length - (sessionText.endsWith("\n") ? 1 : 0);
  assert.ok(sessionLines < 600, `session.ts line count ${sessionLines}`);
  const target = "apps/electron/src/session/session.ts";
  const all = [...removals, ...taskRuleRemovals].filter(
    (entry) => entry.source === target,
  );
  assert.equal(all.length, 17);
  for (const entry of all) {
    assert.equal(
      [...sessionText.matchAll(new RegExp(entry.marker, "gu"))].length,
      1,
      entry.name,
    );
  }

  const css = readFileSync(
    new URL("../src/shell/diagnostics-recordings.css", import.meta.url),
    "utf8",
  );
  assert.equal(css.includes("--warning"), false);
  assert.equal(css.includes("--tint-warning"), false);

  for (const rel of [
    "../src/session/session-profiler.ts",
    "../src/session/session-bridges.ts",
    "../src/shell/diagnostics-interactions.ts",
    "../src/shell/diagnostics-format.ts",
    "../src/shell/diagnostics-view.tsx",
    "../src/shell/workspace-settings.tsx",
    "../src/shell/diagnostics-recordings-state.ts",
    "../src/shell/diagnostics-recordings-panels.tsx",
    "../src/shell/diagnostics-recordings-pane.tsx",
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    const count = src.split("\n").length - (src.endsWith("\n") ? 1 : 0);
    assert.ok(count < 600, `${rel} expected < 600 lines, got ${count}`);
    if (rel.includes("/shell/")) {
      assert.doesNotMatch(
        src,
        /role=["'](?:dialog|tablist|tab|tabpanel|switch)["']/u,
      );
    }
  }
});

it("wires all 5 api.profiler HTTP routes over createClient WithHeaders and maps refusals accurately", async () => {
  const seen: Array<{ method: string; path: string; auth: string | null }> = [];
  let mode:
    | "ok"
    | "forbidden_owner"
    | "forbidden_proxy"
    | "not_found"
    | "conflict_admission"
    | "bad_request"
    | "too_large"
    | "unavailable_503"
    | "offline"
    | "unauthorized" = "ok";

  const endpoint = {
    origin: "http://127.0.0.1:52401",
    pin: "profiler-wire",
    databaseIdentity: "same",
  };
  let saved: string | null = "tok_owner";
  const pipe = desktopHttpPipe(
    () => endpoint,
    async (url, init) => {
      if (url.pathname === "/profiles") {
        return Response.json(
          [{ ...work, name: "Work", open_task_count: 1, inbox_task_count: 0 }],
          { headers: { "X-Todo-Contract-Major": "1" } },
        );
      }
      if (url.pathname.endsWith("/patches")) {
        return openFeed(
          frame(
            full({
              profile: work,
              cursor: "p-work",
              generation: "G",
              seq: 1,
              tasks: [],
            }),
          ),
        ).respond();
      }
      const auth = new Headers(init.headers).get("authorization");
      seen.push({
        method: init.method ?? "GET",
        path: `${url.pathname}${url.search}`,
        auth,
      });
      if (mode === "offline") throw new Error("server down");
      if (mode === "unauthorized") return unauthorized();
      if (mode === "forbidden_owner") {
        return refuse(403, {
          _tag: "Forbidden",
          message: "Owner session required",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        })();
      }
      if (mode === "forbidden_proxy") {
        return refuse(403, {
          _tag: "Forbidden",
          message:
            "Direct loopback connection required (proxy headers rejected)",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        })();
      }
      if (mode === "not_found") {
        return refuse(404, {
          _tag: "NotFound",
          message: "Recording unavailable: the run is missing or expired.",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        })();
      }
      if (mode === "conflict_admission") {
        return refuse(409, {
          _tag: "RecordingConflict",
          reason: "admission_batch_conflict",
          message: "Recording batch conflicts.",
          exit_code: 4,
          exit_meaning: "Conflict",
        })();
      }
      if (mode === "bad_request") {
        return refuse(400, {
          _tag: "RecordingBadRequest",
          reason: "app_mismatch",
          message: "Recording comparison refused: app differs.",
          exit_code: 2,
          exit_meaning: "validation or usage",
        })();
      }
      if (mode === "too_large") {
        return new Response("Payload too large", {
          status: 413,
          headers: { "X-Todo-Contract-Major": "1" },
        });
      }
      if (mode === "unavailable_503") {
        return refuse(503, {
          _tag: "ServiceUnavailable",
          reason: "queue_full",
          message: "Recording worker request capacity reached; retry later.",
          exit_code: 1,
          exit_meaning: "runtime failure",
        })();
      }

      if (url.pathname === "/diagnostics/profiler/ingest") {
        const dryRun = url.searchParams.get("dry_run") === "true";
        return profilerResponse(sampleReceipt(dryRun));
      }
      if (url.pathname === "/diagnostics/profiler/runs") {
        return profilerResponse(sampleRunList());
      }
      if (url.pathname === `/diagnostics/profiler/runs/${runA}`) {
        return profilerResponse(sampleShow(runA));
      }
      if (url.pathname === `/diagnostics/profiler/runs/${runA}/export`) {
        return profilerResponse(sampleExport());
      }
      if (url.pathname === "/diagnostics/profiler/compare") {
        return profilerResponse(sampleCompare());
      }
      throw new Error(`Unexpected path ${url.pathname}`);
    },
  );
  const bridge = {
    endpoint: async () => endpoint,
    credential: {
      read: async () => saved,
      store: async (value: string) => {
        saved = value;
      },
      clear: async () => {
        saved = null;
      },
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: (req: unknown) => pipe.open(req),
      read: (ex: unknown) => pipe.read(ex),
      cancel: async (ex: unknown) => pipe.cancel(ex),
    },
  };

  const model = createDesktopSession(bridge as never);
  try {
    await model.restore();
    await at(model, "p-work");
    void source;

    const list = await model.listProfilerRuns({ cursor: 0 });
    assert.equal(list.kind, "ok");
    if (list.kind === "ok") assert.equal(list.value.runs[0]?.run.run_id, runA);

    const show = await model.showProfilerRun(runA);
    assert.equal(show.kind, "ok");
    if (show.kind === "ok") assert.equal(show.value.run.run_id, runA);

    const exp = await model.exportProfilerRun(runA, { cursor: 0 });
    assert.equal(exp.kind, "ok");
    if (exp.kind === "ok") assert.equal(exp.value.batches[0]?.batch_id, batchA);

    const cmp = await model.compareProfilerRuns(runA, runB);
    assert.equal(cmp.kind, "ok");
    if (cmp.kind === "ok") assert.equal(cmp.value.comparable, true);

    const dry = await model.ingestProfilerBatch(sampleIncomingBatch(), {
      dryRun: true,
    });
    assert.equal(dry.kind, "ok");
    if (dry.kind === "ok") assert.equal(dry.value.dry_run, true);

    const live = await model.ingestProfilerBatch(sampleIncomingBatch());
    assert.equal(live.kind, "ok");
    if (live.kind === "ok") assert.equal(live.value.dry_run, false);

    assert.deepEqual(
      seen.map((s) => `${s.method} ${s.path}`),
      [
        "GET /diagnostics/profiler/runs?cursor=0",
        `GET /diagnostics/profiler/runs/${runA}`,
        `GET /diagnostics/profiler/runs/${runA}/export?cursor=0`,
        `GET /diagnostics/profiler/compare?before=${runA}&after=${runB}`,
        "POST /diagnostics/profiler/ingest?dry_run=true",
        "POST /diagnostics/profiler/ingest",
      ],
    );
    assert.ok(seen.every((s) => s.auth === "Bearer tok_owner"));

    mode = "forbidden_owner";
    assert.deepEqual(await model.listProfilerRuns(), {
      kind: "forbidden",
      reason: "owner_required",
      message: "Owner session required",
    });

    mode = "forbidden_proxy";
    assert.deepEqual(await model.listProfilerRuns(), {
      kind: "forbidden",
      reason: "direct_loopback_required",
      message: "Direct loopback connection required (proxy headers rejected)",
    });

    mode = "not_found";
    assert.deepEqual(await model.showProfilerRun(runA), {
      kind: "not_found",
      message: "Recording unavailable: the run is missing or expired.",
    });

    mode = "conflict_admission";
    assert.deepEqual(await model.ingestProfilerBatch(sampleIncomingBatch()), {
      kind: "conflict",
      reason: "admission_batch_conflict",
      message: "Recording batch conflicts.",
      recovery: recordingRefusalRecovery,
    });

    mode = "bad_request";
    assert.deepEqual(await model.compareProfilerRuns(runA, runB), {
      kind: "bad_request",
      reason: "app_mismatch",
      message: "Recording comparison refused: app differs.",
    });

    mode = "too_large";
    assert.deepEqual(await model.ingestProfilerBatch(sampleIncomingBatch()), {
      kind: "payload_too_large",
      message: "Recording batch exceeds the 128 KiB payload limit.",
    });

    mode = "unavailable_503";
    assert.deepEqual(await model.listProfilerRuns(), {
      kind: "service_unavailable",
      reason: "queue_full",
      message: "Recording worker request capacity reached; retry later.",
    });

    mode = "offline";
    const offline = await model.listProfilerRuns();
    assert.equal(offline.kind, "unavailable");

    mode = "unauthorized";
    const expired = await model.listProfilerRuns();
    assert.equal(expired.kind, "unauthorized");
    assert.equal(model.getView().kind, "signedOut");
  } finally {
    model.close();
  }
});

it("enforces AdminScopeState fences across all mutations and drops late 401 on stale scope", async () => {
  const endpointA = {
    origin: "http://127.0.0.1:52410",
    pin: "a",
    databaseIdentity: "same",
  };
  const endpointB = {
    origin: "http://127.0.0.1:52411",
    pin: "b",
    databaseIdentity: "same",
  };
  let nextReply: () => Promise<Response> = async () =>
    profilerResponse(sampleRunList());
  const makePipe = (ep: typeof endpointA) =>
    desktopHttpPipe(
      () => ep,
      async () => nextReply(),
    );
  const pipeA = makePipe(endpointA);
  const pipeB = makePipe(endpointB);
  const makeBridge = (
    ep: typeof endpointA,
    pipe: ReturnType<typeof makePipe>,
  ) => ({
    endpoint: async () => ep,
    credential: {
      read: async () => null,
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      open: (req: unknown) => pipe.open(req),
      read: (ex: unknown) => pipe.read(ex),
      cancel: async (ex: unknown) => pipe.cancel(ex),
    },
  });

  const connA = connectDesktop(
    makeBridge(endpointA, pipeA) as never,
    endpointA,
  );
  const connB = connectDesktop(
    makeBridge(endpointB, pipeB) as never,
    endpointB,
  );
  try {
    const adminScope = createAdminScopeStore();
    const choosingView: View = { kind: "choosing", profiles: [] };
    let state: {
      view: View;
      connection: typeof connA | undefined;
      credential: string | undefined;
      accessVersion: number;
    } = {
      view: choosingView,
      connection: connA,
      credential: "ses_a",
      accessVersion: 1,
    };
    let rejectedCount = 0;
    const bridgeApi = createProfilerBridge({
      getState: () => state,
      adminScope,
      onCredentialRejected: () => {
        rejectedCount++;
      },
    });

    const cases: Array<{ name: string; mutate: () => void }> = [
      {
        name: "accessVersion",
        mutate: () => {
          state = { ...state, accessVersion: 2 };
        },
      },
      {
        name: "connection",
        mutate: () => {
          state = { ...state, connection: connB };
        },
      },
      {
        name: "credential",
        mutate: () => {
          state = { ...state, credential: "ses_b" };
        },
      },
      {
        name: "signingOut",
        mutate: () => {
          state = {
            ...state,
            view: { kind: "choosing", profiles: [], signingOut: true },
          };
        },
      },
      {
        name: "signedOutView",
        mutate: () => {
          state = { ...state, view: { kind: "signedOut" } };
        },
      },
      {
        name: "adminScope.clear",
        mutate: () => {
          adminScope.clear();
        },
      },
    ];

    for (const c of cases) {
      adminScope.clear();
      state = {
        view: choosingView,
        connection: connA,
        credential: "ses_a",
        accessVersion: 1,
      };
      const hold = Promise.withResolvers<Response>();
      const entered = Promise.withResolvers<void>();
      nextReply = () => {
        entered.resolve();
        return hold.promise;
      };
      const pending = bridgeApi.listProfilerRuns();
      await entered.promise;
      c.mutate();
      hold.resolve(unauthorized());
      assert.deepEqual(await pending, { kind: "stale" }, c.name);
      assert.equal(rejectedCount, 0, `${c.name} must not reject credential`);
    }

    const ac = new AbortController();
    ac.abort();
    assert.deepEqual(await bridgeApi.listProfilerRuns({ signal: ac.signal }), {
      kind: "stale",
    });

    state = {
      view: { kind: "signedOut" },
      connection: connA,
      credential: "ses_a",
      accessVersion: 1,
    };
    const signedOutRes = await bridgeApi.listProfilerRuns();
    assert.equal(signedOutRes.kind, "unavailable");
  } finally {
    connA.close();
    connB.close();
  }
});
