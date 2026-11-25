import type { ImportReport } from "@todo/contract";
import type { ParsedImportRow } from "./import-tasks-state.ts";

export const IMPORT_FIELD_LABELS: Readonly<Record<string, string>> = {
  external_id: "External id",
  title: "Title",
  description: "Description",
  priority: "Priority",
  status: "Status",
  due_at: "Due",
  scheduled_at: "Scheduled",
  energy: "Energy",
  estimate_min: "Estimate",
  project_name: "Project",
  project_id: "Project",
  tag_names: "Tags",
  tags: "Tags",
  depends_on: "Dependencies",
  attachments: "Attachments",
  task_id: "Existing Task",
  from_version: "Version",
  source: "Source",
};

export type ImportSchemaField = {
  readonly key: string;
  readonly targetLabel: string | null;
  readonly known: boolean;
  readonly count: number;
  readonly percent: number;
  readonly kinds: readonly string[];
  readonly sample: string;
};

export type ImportRowSignals = {
  readonly priority: "P1" | "P2" | "P3" | "P4";
  readonly energy: number | null;
  readonly estimateMin: number | null;
  readonly dueText: string | undefined;
  readonly scheduledText: string | undefined;
  readonly projectName: string | undefined;
  readonly tags: readonly string[];
  readonly isClosed: boolean;
};

export type ImportOutcomeSegment = {
  readonly outcome: "created" | "updated" | "unchanged" | "rejected";
  readonly count: number;
  readonly label: string;
};

const PRIORITY_SET = new Set(["P1", "P2", "P3", "P4"]);
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function kindOfValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "list";
  return typeof value;
}

function formatSampleValue(value: unknown): string {
  if (typeof value === "string") {
    return value.length > 36 ? `${value.slice(0, 35)}…` : value;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if (typeof rec.date === "string") return rec.date;
    if (typeof rec.utc === "string") return rec.utc;
  }
  const text = JSON.stringify(value) ?? "null";
  return text.length > 36 ? `${text.slice(0, 35)}…` : text;
}

export function formatImportTime(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  const rec = value as Record<string, unknown>;
  const day =
    typeof rec.date === "string"
      ? rec.date
      : typeof rec.utc === "string"
        ? rec.utc.slice(0, 10)
        : undefined;
  if (!day || !/^\d{4}-\d{2}-\d{2}$/u.test(day)) return undefined;
  const parsed = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return dateFormat.format(parsed);
}

/** Summarizes every key present across parsed Import JSON records, marking non-Task fields. */
export function summarizeImportSchema(
  rows: readonly ParsedImportRow[],
): readonly ImportSchemaField[] {
  if (rows.length === 0) return [];
  const buckets = new Map<
    string,
    { count: number; kinds: Set<string>; sample: unknown }
  >();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.raw)) {
      const entry = buckets.get(key) ?? {
        count: 0,
        kinds: new Set<string>(),
        sample: value,
      };
      entry.count++;
      entry.kinds.add(kindOfValue(value));
      buckets.set(key, entry);
    }
  }
  return [...buckets.entries()]
    .map(([key, entry]) => {
      const targetLabel = IMPORT_FIELD_LABELS[key] ?? null;
      return {
        key,
        targetLabel,
        known: targetLabel !== null,
        count: entry.count,
        percent: Math.round((entry.count / rows.length) * 100),
        kinds: [...entry.kinds].sort(),
        sample: formatSampleValue(entry.sample),
      };
    })
    .sort(
      (left, right) =>
        Number(right.known) - Number(left.known) ||
        right.count - left.count ||
        left.key.localeCompare(right.key),
    );
}

/** Extracts visual Task signals (Priority, Energy, Due/Scheduled, Project, Tags) from an import row. */
export function extractImportRowSignals(
  row: ParsedImportRow,
): ImportRowSignals {
  const { raw, matchedTask } = row;
  const priority =
    typeof raw.priority === "string" && PRIORITY_SET.has(raw.priority)
      ? (raw.priority as ImportRowSignals["priority"])
      : (matchedTask?.priority ?? "P3");
  const energy =
    typeof raw.energy === "number" &&
    Number.isInteger(raw.energy) &&
    raw.energy >= 1 &&
    raw.energy <= 5
      ? raw.energy
      : raw.energy === undefined
        ? (matchedTask?.energy ?? null)
        : null;
  const estimateMin =
    typeof raw.estimate_min === "number" &&
    Number.isInteger(raw.estimate_min) &&
    raw.estimate_min > 0
      ? raw.estimate_min
      : null;
  const projectName =
    typeof raw.project_name === "string" && raw.project_name.trim().length > 0
      ? raw.project_name.trim()
      : undefined;
  const rawTags = Array.isArray(raw.tag_names)
    ? raw.tag_names
    : Array.isArray(raw.tags)
      ? raw.tags
      : [];
  const tags = rawTags.filter(
    (item): item is string => typeof item === "string",
  );
  return {
    priority,
    energy,
    estimateMin,
    dueText: formatImportTime(raw.due_at),
    scheduledText: formatImportTime(raw.scheduled_at),
    projectName,
    tags,
    isClosed: row.status === "done" || row.status === "cancelled",
  };
}

export function importOutcomeSegments(
  report: ImportReport,
): readonly ImportOutcomeSegment[] {
  return [
    {
      outcome: "created",
      count: report.totals.created,
      label: `${report.totals.created} created`,
    },
    {
      outcome: "updated",
      count: report.totals.updated,
      label: `${report.totals.updated} updated`,
    },
    {
      outcome: "unchanged",
      count: report.totals.unchanged,
      label: `${report.totals.unchanged} unchanged`,
    },
    {
      outcome: "rejected",
      count: report.totals.rejected,
      label: `${report.totals.rejected} rejected`,
    },
  ];
}
