import { DiagnosticsSnapshot } from "@todo/contract";
import { Option } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import {
  type Format,
  invalidArgs,
  iso,
  printCompact,
  printJson,
} from "./output.ts";

/** Frozen key lists for `DiagnosticsSnapshot` and nested objects, in contract order. */
// biome-ignore format: one key list per line
export const diagnosticsKeys: readonly (readonly string[])[] = [
  ["profiler", "generated_at", "poll_interval_ms", "runtime", "profiles", "deleted_profiles", "storage", "operations", "clients", "credentials", "errors", "latency", "scheduler", "omitted"],
  ["schema_version", "run_id", "enabled", "window_seconds", "finished", "loss", "unit", "quantiles", "outcome_order", "histogram", "stages", "categories", "slow", "budget_bytes", "omitted", "detail", "unobserved"],
  ["version", "started_at", "uptime_seconds", "memory_bytes"],
  ["id", "name"],
  ["database_bytes", "wal_bytes", "snapshot_bytes", "external_id_tasks", "attachments", "attachment_store_bytes", "last_snapshot", "restore_generation", "journal_pending", "tables", "entities"],
  ["id", "created_at", "seq", "size", "schema_version"],
  ["name", "count"],
  ["profile", "tasks", "projects", "tags", "series", "occurrences"],
  ["total", "committed", "rejected", "window_seconds", "per_second", "samples", "recent"],
  ["seq", "type", "profile", "outcome", "time"],
  ["id", "profile", "kind", "connected_since", "last_event_id"],
  ["id", "kind", "name", "profile", "scope", "created_at", "expires_at", "revoked_at", "last_used_at"],
  ["id", "time", "code", "route"],
  ["window_seconds", "capacity", "routes", "samples"],
  ["route", "count", "p50_ms", "p95_ms", "p99_ms"],
  ["next_wake_at", "pending_reminders", "last_reminder_fired"],
  ["dropped_batches", "dropped_events", "expired_events", "capacity_events", "storage_failures", "duplicate_batches", "admission_bytes"],
  ["upper_ms", "counts"],
  ["key", "finished", "p50_ms", "p90_ms", "p99_ms", "outcomes"],
  ["stage", "duration_ms", "outcome", "request_id"],
  ["schema_version", "run_id", "total_recent", "recent"],
  ["stage", "duration_ms", "outcome", "operation", "trace_id", "request_id", "action_id"],
];

export const DiagnosticsResponse = freezeShape(
  DiagnosticsSnapshot,
  diagnosticsKeys,
);

const MIN_INTERVAL_MS = 100;
const MAX_INTERVAL_MS = 60_000;

export function parseInterval(
  interval: Option.Option<string>,
  defaultMs = 1000,
): number {
  if (Option.isNone(interval)) return defaultMs;
  const raw = interval.value.trim();
  if (!/^\d+$/u.test(raw)) {
    throw invalidArgs(
      `--interval must be an integer between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS} milliseconds`,
    );
  }
  const parsed = Number(raw);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MIN_INTERVAL_MS ||
    parsed > MAX_INTERVAL_MS
  ) {
    throw invalidArgs(
      `--interval must be an integer between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS} milliseconds`,
    );
  }
  return parsed;
}

export function parseDiagnosticsOptions(input: {
  readonly detail: boolean;
  readonly follow: boolean;
  readonly interval: Option.Option<string>;
}) {
  if (input.detail && input.follow)
    throw invalidArgs("--detail cannot be used with --follow");
  return {
    detail: input.detail,
    follow: input.follow,
    intervalMs: parseInterval(input.interval),
  };
}

export function parseTopOptions(input: {
  readonly detail: boolean;
  readonly interval: Option.Option<string>;
}) {
  return {
    detail: input.detail,
    intervalMs: parseInterval(input.interval),
  };
}

function formatMs(value: number | null) {
  return value === null ? "-" : `${value.toFixed(1)} ms`;
}

function renderOmittedRows(
  prefix: string,
  omitted: Readonly<Record<string, number>>,
) {
  return Object.entries(omitted)
    .filter(([, count]) => count > 0)
    .map(([key, count]) => `${prefix}${key}=${count}`);
}

export function renderDiagnostics(
  snapshot: typeof DiagnosticsSnapshot.Type,
  format: Format,
  streaming = false,
): string {
  if (format === "json") {
    return streaming
      ? printCompact(DiagnosticsResponse, snapshot)
      : printJson(DiagnosticsResponse, snapshot);
  }
  if (format === "table") {
    const lines = [
      "SECTION\tKEY\tVALUE",
      `runtime\tversion\t${snapshot.runtime.version}`,
      `runtime\tuptime_seconds\t${snapshot.runtime.uptime_seconds}`,
      `runtime\tmemory_bytes\t${snapshot.runtime.memory_bytes}`,
      `storage\tdatabase_bytes\t${snapshot.storage.database_bytes}`,
      `storage\twal_bytes\t${snapshot.storage.wal_bytes}`,
      `storage\tsnapshot_bytes\t${snapshot.storage.snapshot_bytes}`,
      `storage\trestore_generation\t${snapshot.storage.restore_generation}`,
      `storage\tjournal_pending\t${snapshot.storage.journal_pending}`,
      `operations\ttotal\t${snapshot.operations.total}`,
      `operations\tcommitted\t${snapshot.operations.committed}`,
      `operations\trejected\t${snapshot.operations.rejected}`,
      `operations\tper_second\t${snapshot.operations.per_second}`,
      `clients\tconnected\t${snapshot.clients.length}`,
      `credentials\tactive\t${snapshot.credentials.length}`,
      `errors\tcount\t${snapshot.errors.length}`,
      `scheduler\tpending_reminders\t${snapshot.scheduler.pending_reminders}`,
      `scheduler\tnext_wake_at\t${snapshot.scheduler.next_wake_at ? iso(snapshot.scheduler.next_wake_at) : ""}`,
    ];
    if (snapshot.profiler) {
      lines.push(
        `profiler\trun_id\t${snapshot.profiler.run_id}`,
        `profiler\tfinished\t${snapshot.profiler.finished}`,
        `profiler\tdropped_events\t${snapshot.profiler.loss.dropped_events}`,
      );
    }
    if (snapshot.latency.routes.length > 0) {
      lines.push("", "ROUTE\tCOUNT\tP50_MS\tP95_MS\tP99_MS");
      for (const route of snapshot.latency.routes) {
        lines.push(
          `${route.route}\t${route.count}\t${route.p50_ms}\t${route.p95_ms}\t${route.p99_ms}`,
        );
      }
    }
    if (snapshot.errors.length > 0) {
      lines.push("", "ERROR_ID\tTIME\tCODE\tROUTE");
      for (const err of snapshot.errors) {
        lines.push(`${err.id}\t${iso(err.time)}\t${err.code}\t${err.route}`);
      }
    }
    const omitted = [
      ...renderOmittedRows("", snapshot.omitted),
      ...(snapshot.profiler
        ? renderOmittedRows("profiler.", snapshot.profiler.omitted)
        : []),
    ];
    if (omitted.length > 0) {
      lines.push("", `OMITTED\t${omitted.join("\t")}`);
    }
    return `${lines.join("\n")}\n`;
  }

  const lines = [
    "# Diagnostics",
    "",
    `- generated_at: ${iso(snapshot.generated_at)}`,
    `- version: ${snapshot.runtime.version}`,
    `- uptime_seconds: ${snapshot.runtime.uptime_seconds}`,
    `- memory_bytes: ${snapshot.runtime.memory_bytes}`,
    `- profiles: ${snapshot.profiles.length} (deleted: ${snapshot.deleted_profiles.length})`,
    `- storage: db=${snapshot.storage.database_bytes}B wal=${snapshot.storage.wal_bytes}B snapshots=${snapshot.storage.snapshot_bytes}B journal_pending=${snapshot.storage.journal_pending}`,
    `- operations: total=${snapshot.operations.total} committed=${snapshot.operations.committed} rejected=${snapshot.operations.rejected} rate=${snapshot.operations.per_second.toFixed(2)}/s`,
    `- clients: ${snapshot.clients.length}`,
    `- credentials: ${snapshot.credentials.length}`,
    `- errors: ${snapshot.errors.length}`,
    `- scheduler: pending_reminders=${snapshot.scheduler.pending_reminders} next_wake_at=${snapshot.scheduler.next_wake_at ? iso(snapshot.scheduler.next_wake_at) : "none"}`,
  ];
  if (snapshot.latency.routes.length > 0) {
    lines.push("", "## Latency Routes");
    for (const route of snapshot.latency.routes) {
      lines.push(
        `- ${route.route}: count=${route.count} p50=${formatMs(route.p50_ms)} p95=${formatMs(route.p95_ms)} p99=${formatMs(route.p99_ms)}`,
      );
    }
  }
  if (snapshot.errors.length > 0) {
    lines.push("", "## Recent Errors");
    for (const err of snapshot.errors) {
      lines.push(`- ${iso(err.time)} ${err.code} ${err.route}`);
    }
  }
  if (snapshot.profiler) {
    lines.push(
      "",
      "## Profiler",
      `- run_id: ${snapshot.profiler.run_id}`,
      `- enabled: ${snapshot.profiler.enabled}`,
      `- finished: ${snapshot.profiler.finished}`,
      `- budget_bytes: ${snapshot.profiler.budget_bytes}`,
      `- unobserved: ${snapshot.profiler.unobserved.join(", ") || "none"}`,
    );
    if (snapshot.profiler.detail) {
      lines.push(
        `- detail_recent: ${snapshot.profiler.detail.recent.length}/${snapshot.profiler.detail.total_recent}`,
      );
    }
  }
  const omitted = [
    ...renderOmittedRows("", snapshot.omitted),
    ...(snapshot.profiler
      ? renderOmittedRows("profiler.", snapshot.profiler.omitted)
      : []),
  ];
  if (omitted.length > 0) {
    lines.push("", `## Omitted`, `- ${omitted.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

export function renderTop(
  snapshot: typeof DiagnosticsSnapshot.Type,
  format: Format,
  tick = 0,
): string {
  if (format === "json") return printCompact(DiagnosticsResponse, snapshot);
  if (format === "table") {
    const header =
      tick === 0
        ? "GENERATED_AT\tUPTIME_S\tMEMORY_B\tOPS_TOTAL\tOPS_PER_S\tCLIENTS\tERRORS\tPENDING_REMINDERS\n"
        : "";
    return `${header}${iso(snapshot.generated_at)}\t${snapshot.runtime.uptime_seconds}\t${snapshot.runtime.memory_bytes}\t${snapshot.operations.total}\t${snapshot.operations.per_second}\t${snapshot.clients.length}\t${snapshot.errors.length}\t${snapshot.scheduler.pending_reminders}\n`;
  }
  const divider = tick > 0 ? "\n---\n\n" : "";
  const routeSummary = snapshot.latency.routes
    .slice(0, 5)
    .map(
      (route) =>
        `  - ${route.route}: count=${route.count} p50=${formatMs(route.p50_ms)} p99=${formatMs(route.p99_ms)}`,
    );
  const profilerLine = snapshot.profiler
    ? `- profiler: finished=${snapshot.profiler.finished} dropped=${snapshot.profiler.loss.dropped_events} budget=${snapshot.profiler.budget_bytes}B`
    : "- profiler: unavailable";
  return `${[
    `${divider}# Todo Top — ${iso(snapshot.generated_at)}`,
    "",
    `- runtime: version=${snapshot.runtime.version} uptime=${snapshot.runtime.uptime_seconds}s memory=${snapshot.runtime.memory_bytes}B`,
    `- ops: total=${snapshot.operations.total} (${snapshot.operations.per_second.toFixed(2)}/s) clients=${snapshot.clients.length} errors=${snapshot.errors.length}`,
    `- storage: db=${snapshot.storage.database_bytes}B wal=${snapshot.storage.wal_bytes}B reminders=${snapshot.scheduler.pending_reminders}`,
    profilerLine,
    ...(routeSummary.length > 0 ? ["- routes:", ...routeSummary] : []),
  ].join("\n")}\n`;
}

export const diagnosticsGuides = {
  diagnostics: {
    purpose:
      "Read Owner Diagnostics from the running server once or follow updates as a stream.",
    synopsis: "todo diagnostics [--detail] [--follow] [--interval <ms>]",
    flags: [
      "--detail (include bounded active/recent profiler spans; cannot combine with --follow)",
      "--follow (stream updates every --interval milliseconds until interrupted)",
      "--interval <ms> (poll interval in [100, 60000] milliseconds; default 1000)",
    ],
    output:
      "JSON returns DiagnosticsSnapshot (NDJSON lines when streaming with --follow). Markdown and table summarize runtime, storage, operations, latency, errors, and profiler counts.",
    examples: [
      "todo diagnostics --format json",
      "todo diagnostics --detail --format json",
      "todo diagnostics --follow --interval 1000 --format json",
    ],
  },
  top: {
    purpose:
      "Stream a live terminal summary of Owner Diagnostics over periodic polling.",
    synopsis: "todo top [--detail] [--interval <ms>]",
    flags: [
      "--detail (request bounded recent profiler spans on each poll)",
      "--interval <ms> (poll interval in [100, 60000] milliseconds; default 1000)",
    ],
    output:
      "JSON writes one compact DiagnosticsSnapshot per poll. Markdown and table write live summary updates until interrupted.",
    examples: [
      "todo top",
      "todo top --interval 500 --format json",
      "todo top --detail",
    ],
  },
} as const;
