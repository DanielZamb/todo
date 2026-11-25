import { M71_OFFER8_BATCHES } from "./m71-offer8-catalog.ts";

export interface PairStepObservation {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly contentType?: string | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body: unknown;
  readonly preserveRawTaskVersion?: boolean | undefined;
}

export interface SseFrameObservation {
  readonly event: string;
  readonly id?: string | undefined;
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
  readonly preserveRawTaskVersion?: boolean | undefined;
  readonly dynamicDueAt?: boolean | undefined;
  readonly uuidMap?: Map<string, string> | undefined;
  readonly hex32Map?: Map<string, string> | undefined;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HEX32_PATTERN = /^[0-9a-f]{32}$/;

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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function bindUuid(value: string, uuidMap: Map<string, string>): string {
  const existing = uuidMap.get(value);
  if (existing !== undefined) return existing;
  const bound = `<uuid-${uuidMap.size + 1}>`;
  uuidMap.set(value, bound);
  return bound;
}

function bindHex32(value: string, hex32Map: Map<string, string>): string {
  const existing = hex32Map.get(value);
  if (existing !== undefined) return existing;
  const bound = `<hex32-${hex32Map.size + 1}>`;
  hex32Map.set(value, bound);
  return bound;
}

function replaceVolatileText(
  text: string,
  uuidMap: Map<string, string>,
): string {
  return text
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      (match) => bindUuid(match, uuidMap),
    )
    .replace(
      /until \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g,
      "until <instant>",
    );
}

export function normalizePairPath(
  path: string,
  uuidMap: Map<string, string>,
): string {
  return replaceVolatileText(path, uuidMap)
    .replace(/dependency_fingerprint=[^&]+/g, "dependency_fingerprint=<fp>")
    .replace(
      /known_generation=(?!initial(?:&|$))[^&]+/g,
      "known_generation=<restored-generation>",
    )
    .replace(/known_stamp=[^&]+/g, "known_stamp=<stamp>")
    .replace(/known_seq=\d+/g, "known_seq=<seq>");
}

export function normalizePairValue(
  value: unknown,
  options: NormalizationOptions = {},
): unknown {
  const uuidMap = options.uuidMap ?? new Map<string, string>();
  const hex32Map = options.hex32Map ?? new Map<string, string>();
  const preserveRaw = options.preserveRawTaskVersion === true;
  const dynamicDueAt = options.dynamicDueAt === true;

  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return UUID_PATTERN.test(value)
      ? bindUuid(value, uuidMap)
      : replaceVolatileText(value, uuidMap);
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => normalizePairValue(item, options));
  }

  const record = value as Record<string, unknown>;
  const temp: Record<string, unknown> = {};
  const looksLikeTaskVersionRecord =
    !preserveRaw &&
    ("row_version" in record || "entity_version" in record) &&
    "id" in record &&
    "title" in record;

  for (const key of Object.keys(record).sort()) {
    if (key === "operation_position" || key === "contract_major") continue;
    const raw = record[key];

    if (
      looksLikeTaskVersionRecord &&
      (key === "entity_version" || key === "row_version")
    ) {
      if (key === "row_version" && !("version" in record)) {
        temp.version = raw;
      }
      continue;
    }

    if (
      (key === "id" || key === "actor" || key === "credential_id") &&
      typeof raw === "string" &&
      HEX32_PATTERN.test(raw)
    ) {
      temp[key] = bindHex32(raw, hex32Map);
      continue;
    }

    if (key === "access_token_ids" && Array.isArray(raw)) {
      temp[key] = raw.map((item) =>
        typeof item === "string" && HEX32_PATTERN.test(item)
          ? bindHex32(item, hex32Map)
          : item,
      );
      continue;
    }

    if (key === "due_at" && dynamicDueAt) {
      temp[key] = raw === null ? null : "<due_at>";
      continue;
    }
    if (MASKED_INSTANT_KEYS.has(key)) {
      temp[key] = raw === null ? null : "<instant>";
      continue;
    }
    if (MASKED_OPAQUE_KEYS.has(key)) {
      temp[key] = raw === null ? null : `<${key}>`;
      continue;
    }
    if (VOLATILE_NUMERIC_KEYS.has(key) && typeof raw === "number") {
      temp[key] = `<${key}>`;
      continue;
    }
    if (key === "generation" && typeof raw === "string" && raw !== "initial") {
      temp[key] = "<restored-generation>";
      continue;
    }

    temp[key] = normalizePairValue(raw, {
      preserveRawTaskVersion: options.preserveRawTaskVersion,
      dynamicDueAt: options.dynamicDueAt,
      uuidMap,
      hex32Map,
    });
  }

  const out: Record<string, unknown> = {};
  for (const key of Object.keys(temp).sort()) {
    out[key] = temp[key];
  }
  return out;
}

export function normalizePairStep(
  step: PairStepObservation,
  uuidMap: Map<string, string> = new Map(),
  hex32Map: Map<string, string> = new Map(),
): PairStepObservation {
  return {
    id: step.id,
    method: step.method,
    path: normalizePairPath(step.path, uuidMap),
    status: step.status,
    ...(step.contentType !== undefined
      ? { contentType: step.contentType }
      : {}),
    ...(step.headers !== undefined ? { headers: step.headers } : {}),
    body: normalizePairValue(step.body, {
      preserveRawTaskVersion: step.preserveRawTaskVersion,
      uuidMap,
      hex32Map,
    }),
    ...(step.preserveRawTaskVersion ? { preserveRawTaskVersion: true } : {}),
  };
}

export function normalizeSseStream(
  stream: SseStreamObservation,
  uuidMap: Map<string, string> = new Map(),
  hex32Map: Map<string, string> = new Map(),
): SseStreamObservation {
  return {
    id: stream.id,
    status: stream.status,
    headers: stream.headers,
    frames: stream.frames.map((frame) => {
      const dynamicDueAt =
        frame.event === "ReminderFired" ||
        (frame.event === "operation" &&
          isRecord(frame.data) &&
          isRecord(frame.data.event) &&
          frame.data.event.kind === "ReminderFired");
      return {
        event: frame.event,
        ...(frame.id !== undefined ? { id: frame.id } : {}),
        data: normalizePairValue(frame.data, {
          preserveRawTaskVersion: frame.event === "operation",
          dynamicDueAt,
          uuidMap,
          hex32Map,
        }),
      };
    }),
    ended: stream.ended,
  };
}

export function normalizeCliObservation(
  obs: CliCommandObservation,
  uuidMap: Map<string, string> = new Map(),
  hex32Map: Map<string, string> = new Map(),
): CliCommandObservation {
  return {
    id: obs.id,
    argv: [...obs.argv],
    exitCode: obs.exitCode,
    stdout: normalizePairValue(obs.stdout, { uuidMap, hex32Map }),
    stderr: replaceVolatileText(obs.stderr, uuidMap),
  };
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
  const candHex32 = new Map<string, string>();
  const rewHex32 = new Map<string, string>();

  const normCand: BatchSideRun = {
    batchId: candidate.batchId,
    side: "candidate",
    steps: candidate.steps.map((s) =>
      normalizePairStep(s, candUuids, candHex32),
    ),
    sse: candidate.sse.map((s) => normalizeSseStream(s, candUuids, candHex32)),
    cli: candidate.cli.map((c) =>
      normalizeCliObservation(c, candUuids, candHex32),
    ),
    invariants: candidate.invariants,
  };

  const normRew: BatchSideRun = {
    batchId: rewrite.batchId,
    side: "rewrite",
    steps: rewrite.steps.map((s) => normalizePairStep(s, rewUuids, rewHex32)),
    sse: rewrite.sse.map((s) => normalizeSseStream(s, rewUuids, rewHex32)),
    cli: rewrite.cli.map((c) => normalizeCliObservation(c, rewUuids, rewHex32)),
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
    if (
      c.status !== r.status ||
      c.ended !== r.ended ||
      !sameJson(c.frames, r.frames)
    ) {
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
