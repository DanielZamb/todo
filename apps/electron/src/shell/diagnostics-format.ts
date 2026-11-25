import type { DiagnosticsSnapshot } from "@todo/profiler";

export const diagnosticsPanes = [
  { id: "overview", label: "Overview" },
  { id: "storage", label: "Storage" },
  { id: "operations", label: "Operations & Streams" },
  { id: "security", label: "Credentials & Errors" },
  { id: "latency", label: "Latency" },
  { id: "profiler", label: "Spans & Profiler" },
  { id: "recordings", label: "Recordings" },
] as const;

export type DiagnosticsPaneId = (typeof diagnosticsPanes)[number]["id"];

export function isDiagnosticsPane(value: unknown): value is DiagnosticsPaneId {
  return diagnosticsPanes.some((pane) => pane.id === value);
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(1)} KiB`;
  const mib = kib / 1024;
  if (mib < 1024) return `${mib.toFixed(1)} MiB`;
  return `${(mib / 1024).toFixed(2)} GiB`;
}

export function formatUptime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0s";
  const rounded = Math.floor(seconds);
  const days = Math.floor(rounded / 86_400);
  const hours = Math.floor((rounded % 86_400) / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${secs}s`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
}

export function formatDurationMs(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value < 1) return `${value.toFixed(2)} ms`;
  if (value < 100) return `${value.toFixed(1)} ms`;
  return `${Math.round(value)} ms`;
}

export function formatTimestamp(value: string | null) {
  return value ?? "Never";
}

export function formatRate(perSecond: number) {
  if (!Number.isFinite(perSecond)) return "0/s";
  return `${perSecond.toFixed(2)}/s`;
}

export function sampleStats(samples: readonly number[]) {
  if (samples.length === 0)
    return { count: 0, latest: null, min: null, max: null, avg: null };
  let min = samples[0] as number;
  let max = samples[0] as number;
  let sum = 0;
  for (const sample of samples) {
    if (sample < min) min = sample;
    if (sample > max) max = sample;
    sum += sample;
  }
  return {
    count: samples.length,
    latest: samples[samples.length - 1] ?? null,
    min,
    max,
    avg: sum / samples.length,
  };
}

export function omittedSummary(
  omitted: Readonly<Record<string, number>>,
  listKey: string,
) {
  const count = omitted[listKey] ?? 0;
  const important = omitted[`${listKey}.important`] ?? 0;
  if (count <= 0 && important <= 0) return null;
  return { count, important };
}

export type OmittedEntry = {
  readonly scope: "snapshot" | "profiler";
  readonly key: string;
  readonly count: number;
};

export function nonZeroOmitted(
  snapshot: DiagnosticsSnapshot,
): readonly OmittedEntry[] {
  const out: OmittedEntry[] = [];
  for (const [key, count] of Object.entries(snapshot.omitted))
    if (count > 0) out.push({ scope: "snapshot", key, count });
  if (snapshot.profiler) {
    for (const [key, count] of Object.entries(snapshot.profiler.omitted))
      if (count > 0) out.push({ scope: "profiler", key, count });
  }
  return out;
}

export function histogramBucketLabel(
  upperMs: readonly (number | null)[],
  index: number,
) {
  const bound = upperMs[index];
  if (bound === null || bound === undefined) {
    const prev = index > 0 ? upperMs[index - 1] : null;
    return prev != null ? `>${prev} ms` : "Overflow";
  }
  return `<= ${bound} ms`;
}

export function formatDurationDeltaMs(delta: number | null) {
  if (delta === null || !Number.isFinite(delta)) return "—";
  const prefix = delta > 0 ? "+" : delta < 0 ? "-" : "";
  return `${prefix}${formatDurationMs(Math.abs(delta))}`;
}

export function profileRowSecondary(id: string, name: string) {
  const cleanId = id.trim();
  const cleanName = name.trim();
  if (!cleanId) return undefined;
  if (cleanId.toLowerCase() === cleanName.toLowerCase()) return undefined;
  return cleanId;
}

export function formatBatchCount(count: number) {
  return count === 1 ? "1 batch" : `${count} batches`;
}

export function formatEventCount(count: number) {
  return count === 1 ? "1 event" : `${count} events`;
}
