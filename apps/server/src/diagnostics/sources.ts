import {
  buildProfiler,
  buildProfilerSample,
  type DiagnosticsSnapshot,
} from "@todo/profiler";
import type { RecentReply, SummaryReply } from "@todo/profiler/recorder";
import type { DiagnosticsCollector } from "./collector.ts";

/** The earliest of the times the jobs say they will next run; null when none has run yet. */
export function earliestWake(times: readonly (number | null)[]) {
  let earliest: number | null = null;
  for (const time of times)
    if (time !== null && (earliest === null || time < earliest))
      earliest = time;
  return earliest;
}

/** What the recorder lets the Owner read: counts over a window, and the Spans that matter most. */
interface OwnerRecorder {
  readonly summary: (
    credential: string,
  ) => Promise<SummaryReply | { readonly kind: string }>;
  readonly recent: (
    credential: string,
  ) => Promise<RecentReply | { readonly kind: string }>;
}

/**
 * The `profiler` object of Diagnostics for the server's own run, from the
 * recorder, for the Owner's Session only (the recorder asks `check` before it
 * queues a read and after it answers). Undefined when there is no recorder, it
 * cannot answer, or it gave what the schema does not know: the snapshot then
 * has no `profiler` and the rest of the read is kept. With `detail`, the Spans
 * that matter most are added; if they cannot be read the object stays without.
 */
export function profilerSource(
  recorder:
    | {
        readonly runId: string;
        readonly owner: (
          check: (credential: string) => "current-owner-session" | "denied",
        ) => OwnerRecorder;
      }
    | undefined,
  check: (credential: string) => "current-owner-session" | "denied",
) {
  if (!recorder) return undefined;
  const owner = recorder.owner(check);
  return async (
    credential: string,
    detail: boolean,
  ): Promise<DiagnosticsSnapshot["profiler"]> => {
    const summary = await owner.summary(credential);
    if (summary.kind !== "summary") return undefined;
    const profiler = buildProfiler(recorder.runId, summary as SummaryReply);
    if (!profiler || !detail) return profiler;
    const recent = await owner.recent(credential);
    const sample =
      recent.kind === "recent"
        ? buildProfilerSample(recorder.runId, recent as RecentReply)
        : undefined;
    return sample ? { ...profiler, detail: sample } : profiler;
  };
}

/** What the recorder reports of itself. */
export interface RecorderStatus {
  readonly condition: string;
  readonly reason: string | null;
  readonly failures: number;
  readonly dropped_batches: number;
  readonly dropped_events: number;
}

/**
 * An error row for the recorder when it is not well, as candidate 15 put one
 * for its recording storage: a recorder that is unavailable or closed, or has
 * failed or dropped anything. Nothing when it is well, and a row when there is
 * no recorder at all.
 */
export function recorderTrouble(
  status: RecorderStatus | undefined,
  enabled = true,
) {
  if (!enabled) return [];
  if (!status)
    return [
      {
        code: "Recordings unavailable: the recorder did not start",
        route: "Recording storage",
      },
    ];
  const unwell =
    status.condition === "unavailable" ||
    status.condition === "closed" ||
    status.reason !== null ||
    status.failures > 0 ||
    status.dropped_batches > 0 ||
    status.dropped_events > 0;
  if (!unwell) return [];
  const reason = status.reason === null ? "" : ` (${status.reason})`;
  return [
    {
      code: `Recordings ${status.condition}${reason}; failures: ${status.failures}; dropped batches: ${status.dropped_batches}; dropped events: ${status.dropped_events}`,
      route: "Recording storage",
    },
  ];
}

/**
 * Counts a response under its route, for Diagnostics, when the server returns
 * it (a stream counts as its handshake). Counting can never change the answer.
 */
export function recordRequest(
  collector: Pick<DiagnosticsCollector, "request">,
  request: Request,
  started: number,
  status: number,
  now: () => number = () => performance.now(),
) {
  try {
    collector.request(
      request.method,
      new URL(request.url).pathname,
      now() - started,
      status,
    );
  } catch {
    // Diagnostics is an observer: a failure to count is not a failure to answer.
  }
}
