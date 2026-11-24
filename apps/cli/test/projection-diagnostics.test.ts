import { diagnosticBuckets, diagnosticOutcomeOrder } from "@todo/profiler";
import { expect, it } from "vitest";
import { DiagnosticsResponse } from "../src/diagnostics-shape.ts";
import { printJson } from "../src/output.ts";
import {
  ProfilerCompareResponse,
  ProfilerExportResponse,
  ProfilerIngestResponse,
  ProfilerRunsResponse,
  ProfilerShowResponse,
} from "../src/profiler-shape.ts";
import { extra, withExtras } from "./extras.ts";

const runA = "11111111-1111-4111-8111-111111111111";
const runB = "22222222-2222-4222-8222-222222222222";
const instant = "2030-01-01T00:00:00Z";

const admission = {
  schema_version: 1 as const,
  policy: "whole_batch" as const,
  refused_batches: 0,
  unadmitted_events: 0,
  incomplete: false,
};

const loss = {
  dropped_batches: 0,
  dropped_events: 0,
  expired_events: 0,
  capacity_events: 0,
  storage_failures: 0,
  duplicate_batches: 0,
  admission_bytes: 0,
};

const status = {
  bytes: 128,
  queued_bytes: 0,
  batches: 1,
  loss,
  admission_bytes: 0,
};

const recordedRun = {
  run_id: runA as never,
  app: "cli" as const,
  build_id: "deadbeef",
  contract_id: "unknown",
  engine: {
    version: "1.0.0",
    sourceId: `2026-11-21 09:19:48 ${"a".repeat(64)}`,
  },
  admission,
};

const diag = {
  profiler: {
    schema_version: 2 as const,
    run_id: runA as never,
    enabled: true,
    window_seconds: 300 as const,
    finished: 0,
    loss,
    unit: "span" as const,
    quantiles: "histogram_upper_bound" as const,
    outcome_order: [...diagnosticOutcomeOrder],
    histogram: {
      upper_ms: [...diagnosticBuckets, null],
      counts: Array.from({ length: 11 }, () => 0),
    },
    stages: [],
    categories: [],
    slow: [],
    budget_bytes: 49152 as const,
    omitted: {},
    unobserved: ["client_receipt"],
  },
  generated_at: instant as never,
  poll_interval_ms: 1000 as const,
  runtime: {
    version: "deadbeef",
    started_at: instant as never,
    uptime_seconds: 10,
    memory_bytes: 1024,
  },
  profiles: [{ id: "work" as never, name: "Work" }],
  deleted_profiles: [],
  storage: {
    database_bytes: 4096,
    wal_bytes: 0,
    snapshot_bytes: 0,
    external_id_tasks: 0,
    attachments: 0,
    attachment_store_bytes: 0,
    last_snapshot: null,
    restore_generation: "g1",
    journal_pending: false,
    tables: [],
    entities: [],
  },
  operations: {
    total: 0,
    committed: 0,
    rejected: 0,
    window_seconds: 60 as const,
    per_second: 0,
    samples: [],
    recent: [],
  },
  clients: [],
  credentials: [],
  errors: [],
  latency: {
    window_seconds: 300 as const,
    capacity: 2048 as const,
    routes: [],
    samples: [],
  },
  scheduler: {
    next_wake_at: null,
    pending_reminders: 0,
    last_reminder_fired: null,
  },
  omitted: {},
};

it("strips additive contract fields from DiagnosticsSnapshot JSON output without changing bytes", () => {
  const baseline = printJson(DiagnosticsResponse, diag);
  const mutated = printJson(DiagnosticsResponse, {
    ...withExtras(diag),
    omitted: diag.omitted,
    profiler: {
      ...withExtras(diag.profiler),
      omitted: diag.profiler.omitted,
    },
  } as never);
  expect(mutated).toBe(baseline);
  expect(mutated).not.toContain(extra);
});

it("strips additive contract fields from all five profiler responses while preserving batch events", () => {
  const receipt = {
    generated_at: instant as never,
    accepted: true as const,
    durability: "stored" as const,
    duplicate: false,
    dry_run: false,
    events: 1,
    admission,
    status,
  };
  expect(printJson(ProfilerIngestResponse, withExtras(receipt) as never)).toBe(
    printJson(ProfilerIngestResponse, receipt),
  );

  const runRow = { run: recordedRun, events: 1, bytes: 128, batches: 1 };
  const runs = {
    generated_at: instant as never,
    runs: [runRow],
    next_cursor: null,
    status,
  };
  expect(
    printJson(ProfilerRunsResponse, {
      ...withExtras(runs),
      runs: [{ ...withExtras(runRow), run: withExtras(recordedRun) }],
    } as never),
  ).toBe(printJson(ProfilerRunsResponse, runs));

  const show = {
    generated_at: instant as never,
    run: recordedRun,
    summary: [],
    omitted_groups: 0,
    clock_discontinuities: 0,
    sequence_gaps: 0,
    recovery_uncertain: false,
    unattributed_lost_starts: 0,
    status,
  };
  expect(printJson(ProfilerShowResponse, withExtras(show) as never)).toBe(
    printJson(ProfilerShowResponse, show),
  );

  const exportedBatch = {
    schema_version: 1 as const,
    batch_id: runB as never,
    run: recordedRun,
    events: [
      {
        schema_version: 1 as const,
        run_id: runA as never,
        process_role: "cli" as const,
        build_id: "deadbeef",
        contract_id: "unknown",
        mode: "terminal" as const,
        input_kind: "command" as const,
        workload: "unknown" as const,
        category: {
          inventory_id: "C01" as const,
          subtype: "whoami" as const,
        },
        sequence: 1,
        monotonic_ms: 4,
        clock_unit: "ms" as const,
        trace_id: runA as never,
        span_id: runB as never,
        name: "ui.input.observed" as const,
        action_id: runB as never,
      },
    ],
  };
  const exported = {
    generated_at: instant as never,
    batches: [exportedBatch],
    next_cursor: null,
    status,
  };
  expect(
    printJson(ProfilerExportResponse, {
      ...withExtras(exported),
      batches: [withExtras(exportedBatch)],
    } as never),
  ).toBe(printJson(ProfilerExportResponse, exported));

  const compare = {
    generated_at: instant as never,
    before: show,
    after: show,
    comparable: true as const,
  };
  expect(printJson(ProfilerCompareResponse, withExtras(compare) as never)).toBe(
    printJson(ProfilerCompareResponse, compare),
  );
});
