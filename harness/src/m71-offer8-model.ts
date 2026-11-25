export interface BatchDescriptor {
  readonly batchId: string;
  readonly scenarioId: string;
  readonly scriptPath: string;
  readonly rows: readonly string[];
}

export const M71_OFFER8_BATCHES: readonly BatchDescriptor[] = [
  {
    batchId: "batch1-system-auth-openapi",
    scenarioId: "http-m71-system-auth-openapi",
    scriptPath: "harness/scripts/m71-batch1-system-auth-openapi.ts",
    rows: [
      "http.operation.signin.signin",
      "http.operation.system.health",
      "http.openapi.serving",
    ],
  },
  {
    batchId: "batch2-reads-and-tasks-edges",
    scenarioId: "http-m71-reads-and-tasks-edges",
    scriptPath: "harness/scripts/m71-batch2-reads-tasks-edges.ts",
    rows: [
      "http.conflict-null.create",
      "http.conflict-null.createseries",
      "http.dependency.no-op-version",
      "http.operation.reads.catalog",
      "http.operation.reads.history",
      "http.operation.reads.view",
      "http.operation.tasks.create",
      "http.operation.tasks.delete",
      "http.operation.tasks.list",
      "http.operation.tasks.show",
      "http.operation.tasks.transition",
      "http.task-version.reads-history.200.item.event.after",
      "http.task-version.reads-history.200.item.event.before",
      "http.task-version.reads-history.200.item.event.details.witness.details.blockers.item",
      "http.task-version.reads-history.200.item.event.details.witness.details.done-dependents.item",
      "http.task-version.reads-history.200.item.event.next-occurrences.item",
      "http.task-version.reads-history.200.item.event.replay.tasks.item.after",
      "http.task-version.reads-history.200.item.event.replay.tasks.item.before",
      "http.task-version.reads-history.200.item.event.task",
      "http.task-version.reads-history.200.item.event.tasks.item.after",
      "http.task-version.reads-history.200.item.event.tasks.item.before",
    ],
  },
  {
    batchId: "batch3-payload-boundaries",
    scenarioId: "http-m71-payload-boundaries",
    scriptPath: "harness/scripts/m71-batch3-payload-boundaries.ts",
    rows: [
      "http.operation.tasks.uploadattachment",
      "http.request-body.limit",
    ],
  },
  {
    batchId: "batch4-snapshots-and-reload",
    scenarioId: "http-m71-snapshots-and-reload",
    scriptPath: "harness/scripts/m71-batch4-snapshots-reload.ts",
    rows: [
      "http.operation.snapshots.create",
      "http.operation.snapshots.list",
      "http.operation.snapshots.prune",
      "http.operation.snapshots.restore",
      "http.operation.snapshots.show",
      "sse.frame.reload",
      "sse.replay.generation",
      "sse.scope.null-profile",
    ],
  },
  {
    batchId: "batch5-sse-events-scope-reminders",
    scenarioId: "http-m71-sse-events-and-scope",
    scriptPath: "harness/scripts/m71-batch5-sse-events-scope-reminders.ts",
    rows: [
      "http.operation.changes.stream",
      "sse.event.attachmentadded",
      "sse.event.attachmentremoved",
      "sse.event.dependencyadded",
      "sse.event.dependencyremoved",
      "sse.event.reminderfired",
      "sse.event.taskcancelled",
      "sse.event.taskcompleted",
      "sse.event.taskcreated",
      "sse.event.taskdeleted",
      "sse.event.taskedited",
      "sse.event.taskhistoryredacted",
      "sse.event.taskmovedin",
      "sse.event.taskmovedout",
      "sse.event.taskreopened",
      "sse.event.taskreverted",
      "sse.raw-task-version",
      "sse.replay.filtered-cursor",
      "sse.replay.last-event-id",
      "sse.replay.terminal",
      "sse.scope.absent-profile",
      "sse.scope.committed-only",
      "sse.scope.purge-redaction",
      "sse.scope.rejected-attempts",
      "sse.scope.subscription",
    ],
  },
  {
    batchId: "batch6-profiler-and-server-cli",
    scenarioId: "http-m71-profiler-and-server-cli",
    scriptPath: "harness/scripts/m71-batch6-profiler-server-cli.ts",
    rows: [
      "http.operation.profiler.compare",
      "http.operation.profiler.export",
      "http.operation.profiler.ingest",
      "http.operation.profiler.runs",
      "http.operation.profiler.show",
      "cli.server.serve",
      "cli.server.usage",
      "cli.server.version",
    ],
  },
];

export const M71_OFFER8_ROWS: readonly string[] = M71_OFFER8_BATCHES.flatMap(
  (batch) => batch.rows,
);

export interface PairStepObservation {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly contentType?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly preserveRawTaskVersion?: boolean;
}

export interface SseFrameObservation {
  readonly event: string;
  readonly id?: string;
  readonly data: unknown;
}

export interface SseStreamObservation {
  readonly id: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly frames: readonly SseFrameObservation[];
  readonly ended: boolean;
}

export interface CliCommandObservation {
  readonly id: string;
  readonly argv: readonly string[];
  readonly exitCode: number | null;
  readonly stdout: unknown;
  readonly stderr: string;
}

export interface BatchInvariantCheck {
  readonly id: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface BatchSideRun {
  readonly batchId: string;
  readonly side: "candidate" | "rewrite";
  readonly steps: readonly PairStepObservation[];
  readonly sse: readonly SseStreamObservation[];
  readonly cli: readonly CliCommandObservation[];
  readonly invariants: readonly BatchInvariantCheck[];
}

export interface BatchDifference {
  readonly area: "step" | "sse" | "cli" | "invariant";
  readonly id: string;
  readonly detail: string;
  readonly candidate?: unknown;
  readonly rewrite?: unknown;
}

export interface BatchComparison {
  readonly batchId: string;
  readonly rows: readonly string[];
  readonly matched: boolean;
  readonly differences: readonly BatchDifference[];
  readonly normalizedCandidate: BatchSideRun;
  readonly normalizedRewrite: BatchSideRun;
}

export interface NormalizationOptions {
  readonly preserveRawTaskVersion?: boolean;
  readonly dynamicDueAt?: boolean;
  readonly uuidMap?: Map<string, string>;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MASKED_INSTANT_KEYS = new Set([
  "added_at",
  "completed_at",
  "created_at",
  "deleted_at",
  "ended_at",
  "expires_at",
  "fired_at",
  "generated_at",
  "last_snapshot_at",
  "last_used_at",
  "locked_until",
  "occurred_at",
  "revoked_at",
  "started_at",
  "taken_at",
  "updated_at",
]);

const MASKED_OPAQUE_KEYS = new Set([
  "build",
  "checksum",
  "contract",
  "credential",
  "dependency_fingerprint",
  "path",
  "stamp",
]);

const VOLATILE_NUMERIC_KEYS = new Set([
  "duration_ms",
  "monotonic_ms",
  "size_bytes",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function bindUuid(
  value: string,
  uuidMap: Map<string, string>,
): string {
  const existing = uuidMap.get(value);
  if (existing !== undefined) return existing;
  const bound = `<uuid-${uuidMap.size + 1}>`;
  uuidMap.set(value, bound);
  return bound;
}

function replaceUuidsInText(
  text: string,
  uuidMap: Map<string, string>,
): string {
  return text.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    (match) => bindUuid(match, uuidMap),
  );
}

export function normalizePairPath(
  path: string,
  uuidMap: Map<string, string>,
): string {
  return replaceUuidsInText(path, uuidMap);
}

export function normalizePairValue(
  value: unknown,
  options: NormalizationOptions = {},
): unknown {
  const uuidMap = options.uuidMap ?? new Map<string, string>();
  const preserveRaw = options.preserveRawTaskVersion === true;
  const dynamicDueAt = options.dynamicDueAt === true;

  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return UUID_PATTERN.test(value)
      ? bindUuid(value, uuidMap)
      : replaceUuidsInText(value, uuidMap);
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => normalizePairValue(item, options));
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const out: Record<string, unknown> = {};
  const looksLikeTaskVersionRecord =
    !preserveRaw &&
    ("row_version" in record || "entity_version" in record) &&
    "id" in record &&
    "title" in record;

  for (const key of keys) {
    if (key === "operation_position" || key === "contract_major") continue;
    const raw = record[key];

    if (looksLikeTaskVersionRecord && (key === "entity_version" || key === "row_version")) {
      if (key === "row_version" && !("version" in record)) {
        out.version = raw;
      }
      continue;
    }

    if (key === "due_at" && dynamicDueAt) {
      out[key] = raw === null ? null : "<due_at>";
      continue;
    }
    if (MASKED_INSTANT_KEYS.has(key)) {
      out[key] = raw === null ? null : "<instant>";
      continue;
    }
    if (MASKED_OPAQUE_KEYS.has(key)) {
      out[key] = raw === null ? null : `<${key}>`;
      continue;
    }
    if (VOLATILE_NUMERIC_KEYS.has(key) && typeof raw === "number") {
      out[key] = `<${key}>`;
      continue;
    }
    if (
      key === "generation" &&
      typeof raw === "string" &&
      raw !== "initial"
    ) {
      out[key] = "<restored-generation>";
      continue;
    }

    out[key] = normalizePairValue(raw, options);
  }
  return out;
}

export function normalizePairStep(
  step: PairStepObservation,
  uuidMap: Map<string, string> = new Map(),
): PairStepObservation {
  return {
    id: step.id,
    method: step.method,
    path: normalizePairPath(step.path, uuidMap),
    status: step.status,
    ...(step.contentType !== undefined ? { contentType: step.contentType } : {}),
    ...(step.headers !== undefined ? { headers: step.headers } : {}),
    body: normalizePairValue(step.body, {
      preserveRawTaskVersion: step.preserveRawTaskVersion,
      uuidMap,
    }),
    ...(step.preserveRawTaskVersion ? { preserveRawTaskVersion: true } : {}),
  };
}

export function normalizeSseStream(
  stream: SseStreamObservation,
  uuidMap: Map<string, string> = new Map(),
): SseStreamObservation {
  return {
    id: stream.id,
    status: stream.status,
    headers: stream.headers,
    frames: stream.frames.map((frame) => {
      const dynamicDueAt = frame.event === "ReminderFired";
      return {
        event: frame.event,
        ...(frame.id !== undefined ? { id: frame.id } : {}),
        data: normalizePairValue(frame.data, {
          preserveRawTaskVersion: frame.event === "operation",
          dynamicDueAt,
          uuidMap,
        }),
      };
    }),
    ended: stream.ended,
  };
}

export function normalizeCliObservation(
  obs: CliCommandObservation,
  uuidMap: Map<string, string> = new Map(),
): CliCommandObservation {
  return {
    id: obs.id,
    argv: [...obs.argv],
    exitCode: obs.exitCode,
    stdout: normalizePairValue(obs.stdout, { uuidMap }),
    stderr: replaceUuidsInText(obs.stderr, uuidMap),
  };
}

function hasValidVersionSnapshot(
  node: unknown,
  pathLabel: string,
  failures: string[],
  expectedRowVersion?: number,
): boolean {
  if (!isRecord(node)) {
    failures.push(`${pathLabel}: expected snapshot object`);
    return false;
  }
  if (node.entity_version !== 1) {
    failures.push(
      `${pathLabel}: expected entity_version === 1, got ${String(node.entity_version)}`,
    );
    return false;
  }
  if (
    typeof node.row_version !== "number" ||
    !Number.isInteger(node.row_version) ||
    node.row_version < 1
  ) {
    failures.push(
      `${pathLabel}: expected positive integer row_version, got ${String(node.row_version)}`,
    );
    return false;
  }
  if (expectedRowVersion !== undefined && node.row_version !== expectedRowVersion) {
    failures.push(
      `${pathLabel}: expected row_version === ${expectedRowVersion}, got ${node.row_version}`,
    );
    return false;
  }
  return true;
}

export interface HistoryVersionVerification {
  readonly ok: boolean;
  readonly pathsVerified: readonly string[];
  readonly failures: readonly string[];
}

export function verifyHistoryEventVersions(
  entries: readonly unknown[],
): HistoryVersionVerification {
  const verified = new Set<string>();
  const failures: string[] = [];

  entries.forEach((entry, entryIdx) => {
    if (!isRecord(entry) || !isRecord(entry.event)) return;
    const ev = entry.event;

    if ("task" in ev && ev.task !== null) {
      if (hasValidVersionSnapshot(ev.task, `entries[${entryIdx}].event.task`, failures)) {
        verified.add("event.task");
      }
    }
    if ("before" in ev && ev.before !== null) {
      if (hasValidVersionSnapshot(ev.before, `entries[${entryIdx}].event.before`, failures)) {
        verified.add("event.before");
      }
    }
    if ("after" in ev && ev.after !== null) {
      if (hasValidVersionSnapshot(ev.after, `entries[${entryIdx}].event.after`, failures)) {
        verified.add("event.after");
      }
    }
    if (Array.isArray(ev.next_occurrences)) {
      ev.next_occurrences.forEach((occ, idx) => {
        if (
          hasValidVersionSnapshot(
            occ,
            `entries[${entryIdx}].event.next_occurrences[${idx}]`,
            failures,
          )
        ) {
          verified.add("event.next_occurrences.item");
        }
      });
    }
    if (Array.isArray(ev.tasks)) {
      ev.tasks.forEach((pair, idx) => {
        if (!isRecord(pair)) return;
        if ("before" in pair && pair.before !== null) {
          if (
            hasValidVersionSnapshot(
              pair.before,
              `entries[${entryIdx}].event.tasks[${idx}].before`,
              failures,
            )
          ) {
            verified.add("event.tasks.item.before");
          }
        }
        if ("after" in pair && pair.after !== null) {
          if (
            hasValidVersionSnapshot(
              pair.after,
              `entries[${entryIdx}].event.tasks[${idx}].after`,
              failures,
            )
          ) {
            verified.add("event.tasks.item.after");
          }
        }
      });
    }
    if (isRecord(ev.replay) && Array.isArray(ev.replay.tasks)) {
      ev.replay.tasks.forEach((pair, idx) => {
        if (!isRecord(pair)) return;
        if ("before" in pair && pair.before !== null) {
          if (
            hasValidVersionSnapshot(
              pair.before,
              `entries[${entryIdx}].event.replay.tasks[${idx}].before`,
              failures,
            )
          ) {
            verified.add("event.replay.tasks.item.before");
          }
        }
        if ("after" in pair && pair.after !== null) {
          if (
            hasValidVersionSnapshot(
              pair.after,
              `entries[${entryIdx}].event.replay.tasks[${idx}].after`,
              failures,
            )
          ) {
            verified.add("event.replay.tasks.item.after");
          }
        }
      });
    }
    if (
      isRecord(ev.details) &&
      isRecord(ev.details.witness) &&
      isRecord(ev.details.witness.details)
    ) {
      const wd = ev.details.witness.details;
      if (Array.isArray(wd.blockers)) {
        wd.blockers.forEach((b, idx) => {
          if (
            hasValidVersionSnapshot(
              b,
              `entries[${entryIdx}].event.details.witness.details.blockers[${idx}]`,
              failures,
            )
          ) {
            verified.add("event.details.witness.details.blockers.item");
          }
        });
      }
      if (Array.isArray(wd.done_dependents)) {
        wd.done_dependents.forEach((d, idx) => {
          if (
            hasValidVersionSnapshot(
              d,
              `entries[${entryIdx}].event.details.witness.details.done_dependents[${idx}]`,
              failures,
            )
          ) {
            verified.add("event.details.witness.details.done_dependents.item");
          }
        });
      }
    }
  });

  return {
    ok: failures.length === 0,
    pathsVerified: [...verified].sort(),
    failures,
  };
}

export function verifySseRawTaskVersions(
  frames: readonly SseFrameObservation[],
  targetTaskId: string,
): { readonly ok: boolean; readonly failures: readonly string[] } {
  const failures: string[] = [];
  let sawCreate = false;
  const editAfterVersions: number[] = [];

  for (const frame of frames) {
    if (frame.event !== "operation" || !isRecord(frame.data)) continue;
    const ev = frame.data.event;
    if (!isRecord(ev)) continue;

    if (
      ev.kind === "TaskCreated" &&
      isRecord(ev.task) &&
      ev.task.id === targetTaskId
    ) {
      if (hasValidVersionSnapshot(ev.task, "sse.TaskCreated.task", failures, 1)) {
        sawCreate = true;
      }
    }
    if (
      ev.kind === "TaskEdited" &&
      ev.task_id === targetTaskId &&
      isRecord(ev.before) &&
      isRecord(ev.after)
    ) {
      const idx = editAfterVersions.length;
      hasValidVersionSnapshot(ev.before, `sse.TaskEdited[${idx}].before`, failures, idx + 1);
      if (
        hasValidVersionSnapshot(
          ev.after,
          `sse.TaskEdited[${idx}].after`,
          failures,
          idx + 2,
        )
      ) {
        editAfterVersions.push(idx + 2);
      }
    }
  }

  if (!sawCreate) failures.push(`Missing SSE TaskCreated for ${targetTaskId}`);
  if (editAfterVersions.length < 2) {
    failures.push(
      `Expected at least 2 SSE TaskEdited frames for ${targetTaskId}, saw ${editAfterVersions.length}`,
    );
  }

  return { ok: failures.length === 0, failures };
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function compareBatchPair(
  candidate: BatchSideRun,
  rewrite: BatchSideRun,
): BatchComparison {
  const batch = M71_OFFER8_BATCHES.find((b) => b.batchId === candidate.batchId);
  const rows = batch?.rows ?? [];
  const candUuids = new Map<string, string>();
  const rewUuids = new Map<string, string>();

  const normCand: BatchSideRun = {
    batchId: candidate.batchId,
    side: "candidate",
    steps: candidate.steps.map((s) => normalizePairStep(s, candUuids)),
    sse: candidate.sse.map((s) => normalizeSseStream(s, candUuids)),
    cli: candidate.cli.map((c) => normalizeCliObservation(c, candUuids)),
    invariants: candidate.invariants,
  };

  const normRew: BatchSideRun = {
    batchId: rewrite.batchId,
    side: "rewrite",
    steps: rewrite.steps.map((s) => normalizePairStep(s, rewUuids)),
    sse: rewrite.sse.map((s) => normalizeSseStream(s, rewUuids)),
    cli: rewrite.cli.map((c) => normalizeCliObservation(c, rewUuids)),
    invariants: rewrite.invariants,
  };

  const differences: BatchDifference[] = [];

  if (normCand.steps.length !== normRew.steps.length) {
    differences.push({
      area: "step",
      id: "step-count",
      detail: "HTTP step counts differ",
      candidate: normCand.steps.length,
      rewrite: normRew.steps.length,
    });
  }
  const stepCount = Math.min(normCand.steps.length, normRew.steps.length);
  for (let i = 0; i < stepCount; i++) {
    const c = normCand.steps[i];
    const r = normRew.steps[i];
    if (!c || !r) continue;
    if (c.id !== r.id || c.method !== r.method || c.path !== r.path) {
      differences.push({
        area: "step",
        id: c.id,
        detail: "Step identity or route differs",
        candidate: { id: c.id, method: c.method, path: c.path },
        rewrite: { id: r.id, method: r.method, path: r.path },
      });
      continue;
    }
    if (c.status !== r.status) {
      differences.push({
        area: "step",
        id: c.id,
        detail: "HTTP status differs",
        candidate: c.status,
        rewrite: r.status,
      });
    }
    if (!sameJson(c.body, r.body)) {
      differences.push({
        area: "step",
        id: c.id,
        detail: "Normalized HTTP body differs",
        candidate: c.body,
        rewrite: r.body,
      });
    }
  }

  if (normCand.sse.length !== normRew.sse.length) {
    differences.push({
      area: "sse",
      id: "sse-count",
      detail: "SSE stream observation counts differ",
      candidate: normCand.sse.length,
      rewrite: normRew.sse.length,
    });
  }
  const sseCount = Math.min(normCand.sse.length, normRew.sse.length);
  for (let i = 0; i < sseCount; i++) {
    const c = normCand.sse[i];
    const r = normRew.sse[i];
    if (!c || !r) continue;
    if (c.id !== r.id) {
      differences.push({
        area: "sse",
        id: c.id,
        detail: "SSE stream identity differs",
        candidate: c.id,
        rewrite: r.id,
      });
      continue;
    }
    if (c.status !== r.status || c.ended !== r.ended || !sameJson(c.frames, r.frames)) {
      differences.push({
        area: "sse",
        id: c.id,
        detail: "Normalized SSE stream differs",
        candidate: c,
        rewrite: r,
      });
    }
  }

  if (normCand.cli.length !== normRew.cli.length) {
    differences.push({
      area: "cli",
      id: "cli-count",
      detail: "CLI command counts differ",
      candidate: normCand.cli.length,
      rewrite: normRew.cli.length,
    });
  }
  const cliCount = Math.min(normCand.cli.length, normRew.cli.length);
  for (let i = 0; i < cliCount; i++) {
    const c = normCand.cli[i];
    const r = normRew.cli[i];
    if (!c || !r) continue;
    if (
      c.id !== r.id ||
      c.exitCode !== r.exitCode ||
      !sameJson(c.stdout, r.stdout) ||
      c.stderr !== r.stderr
    ) {
      differences.push({
        area: "cli",
        id: c.id,
        detail: "Normalized CLI command output differs",
        candidate: c,
        rewrite: r,
      });
    }
  }

  for (const run of [normCand, normRew] as const) {
    for (const inv of run.invariants) {
      if (!inv.passed) {
        differences.push({
          area: "invariant",
          id: `${run.side}:${inv.id}`,
          detail: inv.detail,
          [run.side]: inv,
        });
      }
    }
  }

  return {
    batchId: candidate.batchId,
    rows,
    matched: differences.length === 0,
    differences,
    normalizedCandidate: normCand,
    normalizedRewrite: normRew,
  };
}
