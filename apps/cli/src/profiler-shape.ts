import {
  IncomingRecordingBatch,
  RecordingCompare,
  RecordingExport,
  RecordingReceipt,
  RecordingRunList,
  RecordingShow,
} from "@todo/contract";
import { DiagnosticRunId, recordingLimits } from "@todo/profiler";
import { Option, Schema } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import {
  type Format,
  invalidArgs,
  iso,
  printCompact,
  printJson,
} from "./output.ts";

/** Frozen key lists for `/diagnostics/profiler/*` responses, in contract order. */
// biome-ignore format: one key list per line
export const profilerKeys: readonly (readonly string[])[] = [
  ["generated_at", "accepted", "durability", "duplicate", "dry_run", "events", "admission", "status"],
  ["generated_at", "runs", "next_cursor", "status"],
  ["generated_at", "run", "summary", "omitted_groups", "clock_discontinuities", "sequence_gaps", "recovery_uncertain", "unattributed_lost_starts", "status"],
  ["generated_at", "batches", "next_cursor", "status"],
  ["generated_at", "before", "after", "comparable"],
  ["run_id", "build_id", "contract_id", "comparison", "app", "engine", "admission"],
  ["fixture_hash", "script_hash", "environment_hash", "configuration", "render_stage", "concurrency"],
  ["run", "events", "bytes", "batches"],
  ["schema_version", "policy", "refused_batches", "unadmitted_events", "incomplete"],
  ["bytes", "queued_bytes", "batches", "loss", "admission_bytes"],
  ["dropped_batches", "dropped_events", "expired_events", "capacity_events", "storage_failures", "duplicate_batches", "admission_bytes"],
  ["process_role", "category", "mode", "input_kind", "workload", "starts", "completed_samples", "by_outcome", "p50_ms", "p90_ms", "p99_ms", "max_ms", "by_20_ms", "by_300_ms", "fraction_by_20_ms", "fraction_by_300_ms", "oldest_incomplete_ms", "evidence"],
  ["completed", "pending", "superseded", "refused", "conflicted", "failed", "cancelled", "unavailable", "crashed", "timed_out", "lost"],
  ["schema_version", "batch_id", "events", "run"],
  ["version", "sourceId"],
  ["inventory_id", "subtype"],
];

export const ProfilerIngestResponse = freezeShape(
  RecordingReceipt,
  profilerKeys,
);
export const ProfilerRunsResponse = freezeShape(RecordingRunList, profilerKeys);
export const ProfilerShowResponse = freezeShape(RecordingShow, profilerKeys);
export const ProfilerExportResponse = freezeShape(
  RecordingExport,
  profilerKeys,
);
export const ProfilerCompareResponse = freezeShape(
  RecordingCompare,
  profilerKeys,
);

const decodeIncomingBatch = Schema.decodeUnknownSync(IncomingRecordingBatch);
const decodeRunId = Schema.decodeUnknownSync(DiagnosticRunId);

export function parseIngestBatch(
  rawText: string,
): typeof IncomingRecordingBatch.Type {
  if (Buffer.byteLength(rawText, "utf8") > recordingLimits.batchBytes) {
    throw invalidArgs(
      `Recording batch exceeds ${recordingLimits.batchBytes} byte limit`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw invalidArgs(`Invalid recording batch JSON: ${String(error)}`);
  }
  try {
    return decodeIncomingBatch(parsed);
  } catch (error) {
    throw invalidArgs(`Invalid recording batch: ${String(error)}`);
  }
}

export function parseRunId(
  value: string,
  label = "run",
): typeof DiagnosticRunId.Type {
  try {
    return decodeRunId(value);
  } catch {
    throw invalidArgs(`${label} must be a valid UUID v4 run id`);
  }
}

function parseIntegerCursor(
  cursor: Option.Option<string>,
  min: number,
  max: number,
): number | undefined {
  if (Option.isNone(cursor)) return undefined;
  const raw = cursor.value.trim();
  if (!/^\d+$/u.test(raw)) {
    throw invalidArgs(`--cursor must be an integer between ${min} and ${max}`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw invalidArgs(`--cursor must be an integer between ${min} and ${max}`);
  }
  return value;
}

export const parseRunsCursor = (cursor: Option.Option<string>) =>
  parseIntegerCursor(cursor, 0, recordingLimits.knownRuns);

export const parseExportCursor = (cursor: Option.Option<string>) =>
  parseIntegerCursor(cursor, 0, Number.MAX_SAFE_INTEGER);

const formatMetric = (value: number | null) =>
  value === null ? "-" : String(value);

export function renderProfilerIngest(
  receipt: typeof RecordingReceipt.Type,
  format: Format,
  ndjson = false,
): string {
  if (ndjson) return printCompact(ProfilerIngestResponse, receipt);
  if (format === "json") return printJson(ProfilerIngestResponse, receipt);
  if (format === "table") {
    return `GENERATED_AT\tDURABILITY\tDUPLICATE\tDRY_RUN\tEVENTS\tBATCHES\tBYTES\n${iso(receipt.generated_at)}\t${receipt.durability}\t${receipt.duplicate}\t${receipt.dry_run}\t${receipt.events}\t${receipt.status.batches}\t${receipt.status.bytes}\n`;
  }
  return `# Profiler Ingest\n\n- generated_at: ${iso(receipt.generated_at)}\n- durability: ${receipt.durability}\n- duplicate: ${receipt.duplicate}\n- dry_run: ${receipt.dry_run}\n- events: ${receipt.events}\n- admission_incomplete: ${receipt.admission.incomplete}\n- stored_batches: ${receipt.status.batches} (${receipt.status.bytes}B)\n`;
}

export function renderProfilerRuns(
  list: typeof RecordingRunList.Type,
  format: Format,
  ndjson = false,
): string {
  if (ndjson) return printCompact(ProfilerRunsResponse, list);
  if (format === "json") return printJson(ProfilerRunsResponse, list);
  if (format === "table") {
    const header =
      "RUN_ID\tAPP\tBUILD_ID\tEVENTS\tBYTES\tBATCHES\tINCOMPLETE\n";
    const rows = list.runs
      .map(
        (item) =>
          `${item.run.run_id}\t${item.run.app}\t${item.run.build_id}\t${item.events}\t${item.bytes}\t${item.batches}\t${item.run.admission.incomplete}\n`,
      )
      .join("");
    return `${header}${rows}`;
  }
  if (list.runs.length === 0) {
    return `# Profiler Runs\n\n_No recorded runs._\n`;
  }
  const rows = list.runs.map(
    (item) =>
      `- ${item.run.run_id} app=${item.run.app} build=${item.run.build_id} events=${item.events} batches=${item.batches} incomplete=${item.run.admission.incomplete}`,
  );
  return `# Profiler Runs\n\n- next_cursor: ${list.next_cursor ?? "none"}\n- status: batches=${list.status.batches} bytes=${list.status.bytes}\n\n${rows.join("\n")}\n`;
}

export function renderProfilerShow(
  show: typeof RecordingShow.Type,
  format: Format,
  ndjson = false,
): string {
  if (ndjson) return printCompact(ProfilerShowResponse, show);
  if (format === "json") return printJson(ProfilerShowResponse, show);
  if (format === "table") {
    const header =
      "ROLE\tCATEGORY\tSUBTYPE\tSTARTS\tCOMPLETED\tP50_MS\tP90_MS\tP99_MS\tEVIDENCE\n";
    const rows = show.summary
      .map(
        (row) =>
          `${row.process_role}\t${row.category.inventory_id}\t${row.category.subtype}\t${row.starts}\t${row.completed_samples}\t${formatMetric(row.p50_ms)}\t${formatMetric(row.p90_ms)}\t${formatMetric(row.p99_ms)}\t${row.evidence}\n`,
      )
      .join("");
    return `${header}${rows}`;
  }
  const lines = [
    `# Profiler Run ${show.run.run_id}`,
    "",
    `- app: ${show.run.app}`,
    `- build_id: ${show.run.build_id}`,
    `- contract_id: ${show.run.contract_id}`,
    `- incomplete: ${show.run.admission.incomplete}`,
    `- omitted_groups: ${show.omitted_groups}`,
    `- sequence_gaps: ${show.sequence_gaps}`,
    `- clock_discontinuities: ${show.clock_discontinuities}`,
    `- recovery_uncertain: ${show.recovery_uncertain}`,
  ];
  if (show.summary.length > 0) {
    lines.push("", "## Summary");
    for (const row of show.summary) {
      lines.push(
        `- ${row.category.inventory_id} ${row.category.subtype} (${row.process_role}): starts=${row.starts} completed=${row.completed_samples} p50=${formatMetric(row.p50_ms)} p99=${formatMetric(row.p99_ms)} evidence=${row.evidence}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

export function renderProfilerExport(
  exported: typeof RecordingExport.Type,
  format: Format,
  ndjson = false,
): string {
  if (ndjson) return printCompact(ProfilerExportResponse, exported);
  if (format === "json") return printJson(ProfilerExportResponse, exported);
  if (format === "table") {
    const header = "BATCH_ID\tRUN_ID\tAPP\tEVENTS\tNEXT_CURSOR\n";
    const rows = exported.batches
      .map(
        (batch) =>
          `${batch.batch_id}\t${batch.run.run_id}\t${batch.run.app}\t${batch.events.length}\t${exported.next_cursor ?? ""}\n`,
      )
      .join("");
    return `${header}${rows}`;
  }
  const lines = [
    "# Profiler Export",
    "",
    `- batches: ${exported.batches.length}`,
    `- next_cursor: ${exported.next_cursor ?? "none"}`,
  ];
  for (const batch of exported.batches) {
    lines.push(
      `- batch=${batch.batch_id} run=${batch.run.run_id} events=${batch.events.length}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export function renderProfilerCompare(
  comparison: typeof RecordingCompare.Type,
  format: Format,
  ndjson = false,
): string {
  if (ndjson) return printCompact(ProfilerCompareResponse, comparison);
  if (format === "json") return printJson(ProfilerCompareResponse, comparison);
  if (format === "table") {
    return `COMPARABLE\tBEFORE_RUN\tAFTER_RUN\tBEFORE_GROUPS\tAFTER_GROUPS\n${comparison.comparable}\t${comparison.before.run.run_id}\t${comparison.after.run.run_id}\t${comparison.before.summary.length}\t${comparison.after.summary.length}\n`;
  }
  return `# Profiler Compare\n\n- comparable: ${comparison.comparable}\n- before: ${comparison.before.run.run_id} (${comparison.before.summary.length} groups, app=${comparison.before.run.app}, build=${comparison.before.run.build_id})\n- after: ${comparison.after.run.run_id} (${comparison.after.summary.length} groups, app=${comparison.after.run.app}, build=${comparison.after.run.build_id})\n`;
}

export const profilerGuides = {
  profiler: {
    purpose:
      "Ingest, inspect, export, and compare persistent diagnostic recording runs.",
    synopsis: "todo profiler <ingest|runs|show|export|compare>",
    flags: [],
    output:
      "Subcommands return structured JSON, Markdown, or table summaries from /diagnostics/profiler/*.",
    examples: [
      "todo profiler runs --format json",
      "todo profiler show <run-id> --format json",
      "todo profiler compare --before <run-a> --after <run-b> --format json",
    ],
  },
  "profiler ingest": {
    purpose:
      "Ingest or dry-run validate a client diagnostic recording batch from a JSON file or stdin (-).",
    synopsis: "todo profiler ingest <file|-> [--dry-run]",
    flags: [
      "--dry-run (validate without persisting batches or advancing loss)",
    ],
    output:
      "JSON returns RecordingReceipt with durability, duplicate, dry_run, events, admission, and status.",
    examples: [
      "todo profiler ingest batch.json --dry-run --format json",
      "cat batch.json | todo profiler ingest - --format json",
    ],
  },
  "profiler runs": {
    purpose: "List visible diagnostic recording runs stored in the recorder.",
    synopsis: "todo profiler runs [--cursor <n>]",
    flags: ["--cursor <n> (non-negative integer offset up to 5120)"],
    output: "JSON returns RecordingRunList with runs, next_cursor, and status.",
    examples: [
      "todo profiler runs --format json",
      "todo profiler runs --cursor 100 --format json",
    ],
  },
  "profiler show": {
    purpose:
      "Summarize one recorded diagnostic run across interaction groups with evidence tiers and gap counters.",
    synopsis: "todo profiler show <run>",
    flags: [],
    output:
      "JSON returns RecordingShow with run metadata, capped summary rows, and continuity counters.",
    examples: ["todo profiler show <run-id> --format json"],
  },
  "profiler export": {
    purpose:
      "Export one bounded recorded batch page for a run at an optional ordinal cursor.",
    synopsis: "todo profiler export <run> [--cursor <n>]",
    flags: ["--cursor <n> (non-negative ordinal cursor; default 0)"],
    output:
      "JSON returns RecordingExport with batches, next_cursor, and status.",
    examples: [
      "todo profiler export <run-id> --format json",
      "todo profiler export <run-id> --cursor 128 --format json",
    ],
  },
  "profiler compare": {
    purpose:
      "Compare two complete, comparable diagnostic runs across contract, app, build configuration, render stage, and concurrency.",
    synopsis: "todo profiler compare --before <run> --after <run>",
    flags: [
      "--before <run> (required baseline UUID v4 run id)",
      "--after <run> (required candidate UUID v4 run id)",
    ],
    output:
      "JSON returns RecordingCompare with before, after, and comparable: true; incomparable runs exit 2.",
    examples: [
      "todo profiler compare --before <run-a> --after <run-b> --format json",
    ],
  },
} as const;
