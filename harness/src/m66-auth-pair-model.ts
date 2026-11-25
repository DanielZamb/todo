/**
 * Exact 7-day Session lifetime invariant (`604,800,000 ms`, ADR-0025).
 */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AuthStepObservation {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly body: unknown;
}

export interface SessionRecordCheck {
  readonly issuedCreatedAt: string;
  readonly issuedExpiresAt: string;
  readonly ttlMs: number;
  readonly storedCreatedAt: string | null;
  readonly storedExpiresAt: string | null;
  readonly storedRevoked: boolean | null;
  readonly nonRenewed: boolean;
}

export interface AuthPairRun {
  readonly side: "candidate" | "rewrite";
  readonly steps: readonly AuthStepObservation[];
  readonly sessions: {
    readonly first: SessionRecordCheck;
    readonly second: SessionRecordCheck;
    readonly distinctIds: boolean;
    readonly distinctSecrets: boolean;
    readonly secondExpiresLater: boolean;
  };
}

export interface AuthPairDifference {
  readonly area: "step" | "session";
  readonly id: string;
  readonly detail: string;
  readonly candidate?: unknown;
  readonly rewrite?: unknown;
}

export interface AuthPairComparison {
  readonly matched: boolean;
  readonly differences: readonly AuthPairDifference[];
  readonly normalizedCandidate: readonly AuthStepObservation[];
  readonly normalizedRewrite: readonly AuthStepObservation[];
}

const maskedInstantKeys = new Set(["created_at", "expires_at", "generated_at"]);

const maskedNullableInstantKeys = new Set(["revoked_at", "last_used_at"]);

/**
 * Normalizes volatile HTTP auth response fields (`id`, `credential`, instants,
 * and optional rewrite `operation_position`) so c15 and rewrite outcomes compare
 * structurally by value.
 */
export function normalizeAuthBody(body: unknown): unknown {
  if (body === null || typeof body !== "object") return body;
  if (Array.isArray(body)) return body.map((entry) => normalizeAuthBody(entry));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(body).sort()) {
    if (key === "operation_position") continue;
    const raw = (body as Record<string, unknown>)[key];
    if (key === "id") out[key] = "<id>";
    else if (key === "credential") out[key] = "<credential>";
    else if (maskedInstantKeys.has(key)) out[key] = "<instant>";
    else if (maskedNullableInstantKeys.has(key))
      out[key] = raw === null ? null : "<instant>";
    else out[key] = normalizeAuthBody(raw);
  }
  return out;
}

export function normalizeAuthStep(
  step: AuthStepObservation,
): AuthStepObservation {
  return {
    id: step.id,
    method: step.method,
    path: step.path,
    status: step.status,
    body: normalizeAuthBody(step.body),
  };
}

/**
 * Verifies exact 7-day Session TTL and non-renewal against the stopped scratch
 * SQLite database row.
 */
export function buildSessionRecordCheck(
  issued: { readonly created_at: string; readonly expires_at: string },
  stored: {
    readonly created_at: string;
    readonly expires_at: string;
    readonly revoked_at: string | null;
  } | null,
): SessionRecordCheck {
  return {
    issuedCreatedAt: issued.created_at,
    issuedExpiresAt: issued.expires_at,
    ttlMs: Date.parse(issued.expires_at) - Date.parse(issued.created_at),
    storedCreatedAt: stored?.created_at ?? null,
    storedExpiresAt: stored?.expires_at ?? null,
    storedRevoked: stored === null ? null : stored.revoked_at !== null,
    nonRenewed:
      stored !== null &&
      stored.created_at === issued.created_at &&
      stored.expires_at === issued.expires_at,
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Compares candidate 15 vs rewrite auth pair observations across HTTP steps
 * and stopped-DB Session lifetime/non-renewal invariants.
 */
export function compareAuthPair(
  candidate: AuthPairRun,
  rewrite: AuthPairRun,
): AuthPairComparison {
  const normalizedCandidate = candidate.steps.map(normalizeAuthStep);
  const normalizedRewrite = rewrite.steps.map(normalizeAuthStep);
  const differences: AuthPairDifference[] = [];

  if (normalizedCandidate.length !== normalizedRewrite.length) {
    differences.push({
      area: "step",
      id: "step-count",
      detail: "Step counts differ between candidate and rewrite",
      candidate: normalizedCandidate.length,
      rewrite: normalizedRewrite.length,
    });
  }

  const count = Math.min(normalizedCandidate.length, normalizedRewrite.length);
  for (let index = 0; index < count; index++) {
    const c = normalizedCandidate[index];
    const r = normalizedRewrite[index];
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
    if (!sameValue(c.body, r.body)) {
      differences.push({
        area: "step",
        id: c.id,
        detail: "Normalized JSON body differs",
        candidate: c.body,
        rewrite: r.body,
      });
    }
  }

  for (const run of [candidate, rewrite] as const) {
    const label = run.side;
    if (run.sessions.first.ttlMs !== SESSION_TTL_MS) {
      differences.push({
        area: "session",
        id: `${label}:first-ttl`,
        detail: "First Session expiry delta does not equal 7 days",
        [label]: run.sessions.first.ttlMs,
      });
    }
    if (run.sessions.second.ttlMs !== SESSION_TTL_MS) {
      differences.push({
        area: "session",
        id: `${label}:second-ttl`,
        detail: "Second Session expiry delta does not equal 7 days",
        [label]: run.sessions.second.ttlMs,
      });
    }
    if (!run.sessions.first.nonRenewed) {
      differences.push({
        area: "session",
        id: `${label}:first-non-renewed`,
        detail: "First Session timestamps mutated across authenticated reads",
        [label]: run.sessions.first,
      });
    }
    if (!run.sessions.second.nonRenewed) {
      differences.push({
        area: "session",
        id: `${label}:second-non-renewed`,
        detail: "Second Session timestamps mutated in database",
        [label]: run.sessions.second,
      });
    }
    if (run.sessions.first.storedRevoked !== true) {
      differences.push({
        area: "session",
        id: `${label}:first-revoked`,
        detail:
          "First Session was not marked revoked after DELETE /auth/session",
        [label]: run.sessions.first.storedRevoked,
      });
    }
    if (run.sessions.second.storedRevoked !== false) {
      differences.push({
        area: "session",
        id: `${label}:second-active`,
        detail: "Second Session should remain unrevoked after first signed out",
        [label]: run.sessions.second.storedRevoked,
      });
    }
    if (!run.sessions.distinctIds || !run.sessions.distinctSecrets) {
      differences.push({
        area: "session",
        id: `${label}:distinct-sessions`,
        detail: "Independent Sessions did not receive distinct id/credential",
        [label]: {
          distinctIds: run.sessions.distinctIds,
          distinctSecrets: run.sessions.distinctSecrets,
        },
      });
    }
    if (!run.sessions.secondExpiresLater) {
      differences.push({
        area: "session",
        id: `${label}:second-later`,
        detail:
          "Second Session issued later did not receive a later expires_at",
        [label]: {
          first: run.sessions.first.issuedExpiresAt,
          second: run.sessions.second.issuedExpiresAt,
        },
      });
    }
  }

  return {
    matched: differences.length === 0,
    differences,
    normalizedCandidate,
    normalizedRewrite,
  };
}
