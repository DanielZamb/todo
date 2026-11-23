import {
  type DiagnosticCandidate,
  importantDiagnosticDuration,
  rankDiagnosticItems,
} from "./diagnostic-admission.ts";
import type { DiagnosticsSnapshot } from "./diagnostics.ts";

/**
 * The encoded size a Diagnostics snapshot may reach: 49,152 bytes for the
 * compact snapshot every client polls, 65,536 for the one `?detail=true` asks
 * for. Candidate 15 `diagnostic-budget.ts:8-9`.
 */
export const diagnosticsBudgetBytes = 49_152;
export const diagnosticsDetailBudgetBytes = 65_536;

const encoder = new TextEncoder();

/**
 * The size a value is held to: its JSON as pretty text with a closing newline.
 * The wire is compact JSON, which is smaller, so a value inside the budget here
 * is inside it there.
 */
export const diagnosticEncodedBytes = (value: unknown) =>
  encoder.encode(JSON.stringify(value, null, 2)).length + 1;

// The bound is a function of the snapshot alone; what only the collector knows
// (which requests were slow or failed, and in what order) comes in as
// `observations`.
export interface DiagnosticObservations {
  readonly latency: readonly {
    readonly duration: number;
    readonly status: number;
  }[];
  readonly routes: ReadonlyMap<
    string,
    { readonly important: boolean; readonly order: number }
  >;
}

/**
 * Cuts a snapshot to its byte budget, list by list. Each list gets a quota of
 * its own and draws on one shared allocation; items are admitted in rank order
 * (important first: a slow or failed request, a rejected operation, a Span that
 * did not complete), and the rest are counted in `omitted` (and, as
 * `<list>.important`, the important ones among them) instead of dropped
 * silently. The result is at most 49,152 bytes, or 65,536 when the detail
 * sample is asked for. A snapshot already inside its budget comes back with the
 * same lists, and bounding twice changes nothing. Candidate 15
 * `diagnostic-budget.ts`, with `omitted` kept on the snapshot itself (candidate
 * 15 kept it inside the profiler object, so it vanished when the profiler did).
 */
export function boundDiagnostics(
  snapshot: DiagnosticsSnapshot,
  observations?: DiagnosticObservations,
): DiagnosticsSnapshot {
  const omitted: Record<string, number> = { ...snapshot.omitted };
  const profilerOmitted: Record<string, number> = {
    ...snapshot.profiler?.omitted,
  };
  let remaining = diagnosticsBudgetBytes - 8192;
  const select = <A>(
    into: Record<string, number>,
    key: string,
    items: readonly DiagnosticCandidate<A>[],
    quota: number,
    indent: number,
    limit = 64,
  ): A[] => {
    const accepted: DiagnosticCandidate<A>[] = [];
    let used = 32;
    for (const item of items) {
      if (accepted.length === limit) break;
      const text = JSON.stringify(item.value, null, 2);
      const cost =
        encoder.encode(text).length + indent * text.split("\n").length + 2;
      if (used + cost > quota || cost > remaining) break;
      used += cost;
      remaining -= cost;
      accepted.push(item);
    }
    into[key] = (into[key] ?? 0) + items.length - accepted.length;
    into[`${key}.important`] =
      (into[`${key}.important`] ?? 0) +
      items.filter((item) => item.important).length -
      accepted.filter((item) => item.important).length;
    return accepted.sort((a, b) => b.order - a.order).map((item) => item.value);
  };
  const top = <A>(
    key: string,
    items: readonly DiagnosticCandidate<A>[],
    quota: number,
    indent: number,
    limit?: number,
  ) => select(omitted, key, items, quota, indent, limit);
  const inventory = <A>(items: readonly A[]) =>
    rankDiagnosticItems(
      items,
      () => false,
      (_, index) => -index,
    );
  const newest = <A>(items: readonly A[]) =>
    rankDiagnosticItems(
      items,
      () => false,
      (_, index) => index,
    );
  const spanSummary = (
    items: NonNullable<DiagnosticsSnapshot["profiler"]>["stages"],
  ) =>
    rankDiagnosticItems(
      items,
      (row) =>
        row.outcomes.slice(1).some((count) => count > 0) ||
        (row.p99_ms === null && row.finished > 0) ||
        (row.p99_ms ?? 0) >= 20,
      (_, index) => -index,
    );

  const profiler = snapshot.profiler;
  const projected = profiler
    ? {
        ...profiler,
        stages: select(
          profilerOmitted,
          "stages",
          spanSummary(profiler.stages),
          8192,
          6,
        ),
        categories: select(
          profilerOmitted,
          "categories",
          spanSummary(profiler.categories),
          14336,
          6,
        ),
        slow: select(
          profilerOmitted,
          "slow",
          rankDiagnosticItems(
            profiler.slow,
            () => true,
            (_, index) => index,
          ),
          2048,
          6,
          8,
        ),
        omitted: profilerOmitted,
      }
    : undefined;
  if (projected) delete projected.detail;

  const result: DiagnosticsSnapshot = {
    ...snapshot,
    profiles: top("profiles", inventory(snapshot.profiles), 1024, 4),
    deleted_profiles: top(
      "deleted_profiles",
      inventory(snapshot.deleted_profiles),
      1024,
      4,
    ),
    storage: {
      ...snapshot.storage,
      tables: top("tables", inventory(snapshot.storage.tables), 2048, 6),
      entities: top("entities", inventory(snapshot.storage.entities), 2048, 6),
      last_snapshot:
        diagnosticEncodedBytes(snapshot.storage.last_snapshot) <= 512
          ? snapshot.storage.last_snapshot
          : null,
    },
    credentials: top(
      "credentials",
      rankDiagnosticItems(
        snapshot.credentials,
        () => false,
        (value) => Date.parse(value.last_used_at ?? value.created_at),
      ),
      2048,
      4,
    ),
    clients: top(
      "clients",
      rankDiagnosticItems(
        snapshot.clients,
        () => true,
        (value) => value.id,
      ),
      2048,
      4,
    ),
    operations: {
      ...snapshot.operations,
      recent: top(
        "operations",
        rankDiagnosticItems(
          snapshot.operations.recent,
          (value) => value.outcome === "rejected",
          (value) => value.seq,
        ),
        2048,
        6,
        12,
      ),
      samples: top(
        "throughput",
        newest(snapshot.operations.samples),
        1024,
        6,
        60,
      ),
    },
    errors: top(
      "errors",
      rankDiagnosticItems(
        snapshot.errors,
        () => true,
        (value) => value.id,
      ),
      2048,
      4,
      12,
    ),
    latency: {
      ...snapshot.latency,
      routes: top(
        "routes",
        rankDiagnosticItems(
          snapshot.latency.routes,
          (value) =>
            observations?.routes.get(value.route)?.important ??
            value.p99_ms >= 20,
          (value, index) =>
            observations?.routes.get(value.route)?.order ?? -index,
        ),
        4096,
        6,
        64,
      ),
      samples: top(
        "latency",
        rankDiagnosticItems(
          observations?.latency ??
            snapshot.latency.samples.map((duration) => ({
              duration,
              status: 200,
            })),
          (value) =>
            importantDiagnosticDuration(value.duration, value.status >= 400),
          (_, index) => index,
        ).map((item) => ({ ...item, value: item.value.duration })),
        1024,
        6,
        60,
      ),
    },
    scheduler: {
      ...snapshot.scheduler,
      last_reminder_fired:
        diagnosticEncodedBytes(snapshot.scheduler.last_reminder_fired) <= 512
          ? snapshot.scheduler.last_reminder_fired
          : null,
    },
    omitted,
    ...(projected ? { profiler: projected } : {}),
  };

  const detail = profiler?.detail;
  if (!detail || !result.profiler) return result;
  // The detail sample draws on what the compact body left of the larger budget.
  remaining = Math.max(
    0,
    diagnosticsDetailBudgetBytes - diagnosticEncodedBytes(result) - 2048,
  );
  const recent = select(
    profilerOmitted,
    "detail.recent",
    rankDiagnosticItems(
      detail.recent,
      (value) =>
        importantDiagnosticDuration(
          value.duration_ms,
          value.outcome !== "completed",
        ),
      (_, index) => -index,
    ),
    remaining,
    8,
    32,
  );
  profilerOmitted["detail.recent"] = Math.max(
    0,
    detail.total_recent - recent.length,
  );
  return {
    ...result,
    profiler: {
      ...result.profiler,
      budget_bytes: diagnosticsDetailBudgetBytes,
      detail: { ...detail, recent },
    },
  };
}
