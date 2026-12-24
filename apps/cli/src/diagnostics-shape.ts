import { DiagnosticsSnapshot } from "@todo/contract";
import { Option } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import {
  CliFailure,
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
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Validates an explicit `--server` override, allowing only direct loopback HTTP/HTTPS origins. */
export function parseDiagnosticsServerUrl(
  server: Option.Option<string>,
): string | undefined {
  if (Option.isNone(server)) return undefined;
  const raw = server.value.trim();
  if (!raw) {
    throw invalidArgs(
      "--server must be a loopback HTTP URL (127.0.0.1, localhost, or [::1]).",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw invalidArgs(
      "--server must be a loopback HTTP URL (127.0.0.1, localhost, or [::1]).",
    );
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.hash ||
    parsed.search
  ) {
    throw invalidArgs(
      "--server must be a loopback HTTP origin without credentials, path, or query.",
    );
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw invalidArgs(
      "--server must target a loopback host (127.0.0.1, localhost, or [::1]).",
    );
  }
  return parsed.origin;
}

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
  readonly server?: Option.Option<string>;
}) {
  if (input.detail && input.follow) {
    throw new CliFailure(
      2,
      "invalid_args",
      "--detail cannot be used with --follow",
      undefined,
      undefined,
      false,
      "stderr",
    );
  }
  return {
    detail: input.detail,
    follow: input.follow,
    intervalMs: parseInterval(input.interval),
    serverUrl: parseDiagnosticsServerUrl(input.server ?? Option.none()),
  };
}

export function parseTopOptions(input: {
  readonly detail: boolean;
  readonly interval: Option.Option<string>;
  readonly server?: Option.Option<string>;
}) {
  return {
    detail: input.detail,
    intervalMs: parseInterval(input.interval),
    serverUrl: parseDiagnosticsServerUrl(input.server ?? Option.none()),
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
      "Read Owner Diagnostics from the running server once, follow updates as a stream, list refused access attempts, or manage persistent recording runs.",
    synopsis:
      "todo diagnostics [--server <loopback-url>] [--detail] [--follow] [--interval <ms>] | todo diagnostics <rejections|import|runs|show|export|compare>",
    flags: [
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
      "--detail (include bounded active/recent profiler spans; cannot combine with --follow)",
      "--follow (stream updates every --interval milliseconds until interrupted)",
      "--interval <ms> (poll interval in [100, 60000] milliseconds; default 1000)",
    ],
    output:
      "JSON returns DiagnosticsSnapshot (NDJSON lines when streaming with --follow). Markdown and table summarize runtime, storage, operations, latency, errors, and profiler counts.",
    examples: [
      "todo diagnostics --format json",
      "todo diagnostics --server http://127.0.0.1:4311 --format json",
      "todo diagnostics --detail --format json",
      "todo diagnostics --follow --interval 1000 --format json",
    ],
  },
  "diagnostics rejections": {
    purpose:
      "List refused sign-ins and access attempts, newest first: who tried to reach which Profile, and why it was refused.",
    synopsis:
      "todo diagnostics rejections [--server <loopback-url>] [--limit <n>] [--before <seq>]",
    flags: [
      "--limit <n> (rows in the page, 1 to 200; default 50)",
      "--before <seq> (the older page: next_before of the page before it)",
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
    ],
    output:
      "JSON returns rejections with seq, occurred_at, action, detail, actor, actor_kind, actor_label (a Token's name), and profile (null when the request named none), then next_before. Only the Owner's Session may read it.",
    examples: [
      "todo diagnostics rejections --format json",
      "todo diagnostics rejections --limit 20 --before 420",
    ],
  },
  "diagnostics import": {
    purpose:
      "Import or dry-run validate a persistent diagnostic recording batch from a JSON file or stdin (-).",
    synopsis:
      "todo diagnostics import --file <path|-> [--server <loopback-url>] [--dry-run] [--ndjson]",
    flags: [
      "--file <path|-> (required path to recording batch JSON file or - for stdin)",
      "--dry-run (validate without persisting batches or advancing loss)",
      "--ndjson (emit compact newline-delimited JSON)",
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
    ],
    output:
      "JSON returns RecordingReceipt with durability, duplicate, dry_run, events, admission, and status.",
    examples: [
      "todo diagnostics import --file batch.json --dry-run --format json",
      "cat batch.json | todo diagnostics import --file - --ndjson",
    ],
  },
  "diagnostics runs": {
    purpose: "List visible diagnostic recording runs stored in the recorder.",
    synopsis:
      "todo diagnostics runs [--server <loopback-url>] [--cursor <n>] [--ndjson]",
    flags: [
      "--cursor <n> (non-negative integer offset up to 5120)",
      "--ndjson (emit compact newline-delimited JSON)",
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
    ],
    output: "JSON returns RecordingRunList with runs, next_cursor, and status.",
    examples: [
      "todo diagnostics runs --format json",
      "todo diagnostics runs --cursor 100 --ndjson",
    ],
  },
  "diagnostics show": {
    purpose:
      "Summarize one recorded diagnostic run across interaction groups with evidence tiers and gap counters.",
    synopsis:
      "todo diagnostics show --run <uuid> [--server <loopback-url>] [--ndjson]",
    flags: [
      "--run <uuid> (required UUID v4 recording run id)",
      "--ndjson (emit compact newline-delimited JSON)",
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
    ],
    output:
      "JSON returns RecordingShow with run metadata, capped summary rows, and continuity counters.",
    examples: ["todo diagnostics show --run <run-id> --format json"],
  },
  "diagnostics export": {
    purpose:
      "Export recorded batch pages for a run at an optional ordinal cursor; --ndjson follows every page.",
    synopsis:
      "todo diagnostics export --run <uuid> [--server <loopback-url>] [--cursor <n>] [--ndjson]",
    flags: [
      "--run <uuid> (required UUID v4 recording run id)",
      "--cursor <n> (non-negative ordinal cursor; default 0)",
      "--ndjson (stream compact newline-delimited JSON across all pages)",
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
    ],
    output:
      "JSON returns RecordingExport with batches, next_cursor, and status; --ndjson writes one compact JSON line per page.",
    examples: [
      "todo diagnostics export --run <run-id> --format json",
      "todo diagnostics export --run <run-id> --cursor 128 --ndjson",
    ],
  },
  "diagnostics compare": {
    purpose:
      "Compare two complete, comparable diagnostic runs across contract, app, build configuration, render stage, and concurrency.",
    synopsis:
      "todo diagnostics compare --before <uuid> --after <uuid> [--server <loopback-url>] [--ndjson]",
    flags: [
      "--before <uuid> (required baseline UUID v4 run id)",
      "--after <uuid> (required candidate UUID v4 run id)",
      "--ndjson (emit compact newline-delimited JSON)",
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
    ],
    output:
      "JSON returns RecordingCompare with before, after, and comparable: true; incomparable runs exit 2.",
    examples: [
      "todo diagnostics compare --before <run-a> --after <run-b> --format json",
    ],
  },
  top: {
    purpose:
      "Stream a live terminal summary of Owner Diagnostics over periodic polling.",
    synopsis: "todo top [--server <loopback-url>] [--detail] [--interval <ms>]",
    flags: [
      "--server <loopback-url> (target loopback URL: 127.0.0.1, localhost, or [::1])",
      "--detail (request bounded recent profiler spans on each poll)",
      "--interval <ms> (poll interval in [100, 60000] milliseconds; default 1000)",
    ],
    output:
      "JSON writes one compact DiagnosticsSnapshot per poll. Markdown and table write live summary updates until interrupted.",
    examples: [
      "todo top",
      "todo top --server http://127.0.0.1:4311 --interval 500 --format json",
      "todo top --detail",
    ],
  },
} as const;
