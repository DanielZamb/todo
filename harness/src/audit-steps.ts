import { Database } from "bun:sqlite";
import { isAbsolute, normalize } from "node:path";
import { Schema } from "effect";

/**
 * Two Driver step kinds for a Scenario that looks at the refusals a build wrote about its own
 * authority: the rejected-authorization rows of its Operation log.
 *
 * Nothing else shows them. The committed-operation stream skips a rejected row, and no History
 * read names an `AuthAttemptRejected`, so a Scenario would otherwise see them only as a gap in
 * the next write's operation position.
 *
 * THE RULE for the first kind. `auth-rejections` is the harness's first read of a live database
 * by path. It is read-only, it runs between two sequential steps while the server is idle, and it
 * closes the file before it returns. It opens the file with SQLite's `mode=ro`, never
 * `immutable=1`: a row the server has committed to the WAL and not yet checkpointed must be seen.
 * It reads nothing but `op_log`, and it creates, renames and deletes nothing.
 *
 * - `auth-rejections`: every `AuthAttemptRejected` row, oldest first, as `{ seq, profile, action,
 *   detail, outcome, reason, actor }`. `profile` is the stored column (a Profile id, or null when
 *   the refused name was no Profile's id). `actor` is `anonymous` for a request with no valid
 *   credential, else `credential-N`, N counting the credentials in the order the rows first
 *   name them over the whole log (so a label means the same credential in every step): a
 *   build's own credential id is random, so a Scenario can only say which rows one credential
 *   wrote, and which another. `since` keeps the rows after that position; `profile` keeps the rows
 *   filed under one Profile (and leaves the column out of them, since the filter names it) and `unnamed`
 *   those filed under none; `bare` leaves out `seq`, so
 *   rows an earlier arm added do not move the position of this arm's rows; a Scenario then
 *   reads the arm's positions from the writes around it.
 * - `rejections`: the refusals of the Operation log that are not authorization ones, one `kinds` list
 *   of the event kinds to read (a closed set: `ProfileDeletionRejected`), oldest first, as `{ seq,
 *   profile, outcome, reason, actor, ...every field the event stored }`. It is a sibling of
 *   `auth-rejections`, which it leaves as it is: that kind still reads `AuthAttemptRejected` rows alone.
 *   `since`, `profile` and `bare` mean what they mean there, and `actor` is `credential-N` in the order
 *   the requested rows first name a credential. Only the event's own time (`occurred_at`) is left out, as the build's own.
 * - `audit-span`: the number of operations between two positions a Scenario read from two writes
 *   (`{ from, to }`, both bound), as `{ operations }`. It reads nothing: a Scenario compares an
 *   arm's positions by this count, so rows an earlier arm added do not move it.
 * - `auth-window`: waits, bounded, until the UTC second is below 45, then answers `{ ready: true }`
 *   and records how long it waited. Both builds suppress a repeated refusal of one actor, Profile,
 *   action and detail inside one UTC minute (candidate 15 `rejection-history.ts`, the rewrite
 *   `audit.ts`), so an arm of several refusals that straddled a minute would write one more row on
 *   the build that crossed it. Starting an arm early in a minute leaves it no boundary to cross.
 */
export const auditKinds = [
  "auth-rejections",
  "auth-window",
  "audit-span",
  "rejections",
] as const;
export type AuditKind = (typeof auditKinds)[number];

export const isAuditKind = (kind: unknown): kind is AuditKind =>
  typeof kind === "string" && (auditKinds as readonly string[]).includes(kind);

const decodeRows = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("auth-rejections"),
    since: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
    profile: Schema.optionalKey(Schema.NonEmptyString),
    unnamed: Schema.optionalKey(Schema.Literal(true)),
    bare: Schema.optionalKey(Schema.Literal(true)),
  }),
  { onExcessProperty: "error" },
);
/** The refusal events a `rejections` step may read, with the fields each carries beside its time. */
const refusalEvents = {
  ProfileDeletionRejected: Schema.Struct({
    code: Schema.String,
    visible_task_count: Schema.Int,
  }),
} as const;
export type RefusalKind = keyof typeof refusalEvents;
const refusalKinds = Object.keys(refusalEvents) as RefusalKind[];
const decodeRefusals = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("rejections"),
    kinds: Schema.NonEmptyArray(Schema.Literals(refusalKinds)),
    since: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
    profile: Schema.optionalKey(Schema.NonEmptyString),
    bare: Schema.optionalKey(Schema.Literal(true)),
  }),
  { onExcessProperty: "error" },
);
const decodeRefusalRow = Schema.decodeUnknownSync(
  Schema.Struct({
    seq: Schema.Int,
    actor: Schema.String,
    profile: Schema.NullOr(Schema.String),
    outcome: Schema.NullOr(Schema.String),
    reason: Schema.NullOr(Schema.String),
    event: Schema.String,
  }),
);
const decodeSpan = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("audit-span"),
    from: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    to: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  { onExcessProperty: "error" },
);
const decodeWindow = Schema.decodeUnknownSync(
  Schema.Struct({ kind: Schema.Literal("auth-window") }),
  { onExcessProperty: "error" },
);
const decodeSession = Schema.decodeUnknownSync(
  Schema.Struct({ database: Schema.NonEmptyString }),
);
const decodeRow = Schema.decodeUnknownSync(
  Schema.Struct({
    seq: Schema.Int,
    actor: Schema.String,
    profile: Schema.NullOr(Schema.String),
    action: Schema.String,
    detail: Schema.String,
    outcome: Schema.NullOr(Schema.String),
    reason: Schema.NullOr(Schema.String),
  }),
);

/** The second of a minute after which an arm would risk a boundary, and the longest wait for one. */
export const windowSecond = 45;
export const maxWaitMs = 16_000;

/**
 * Opens the database for reading only. `mode=ro` is SQLite's own read-only open: any statement that
 * would write fails with SQLITE_READONLY, so a mistake in a later query cannot change the file.
 */
export function openAudit(database: string) {
  if (!isAbsolute(database) || normalize(database) !== database)
    throw new Error(
      "An audit read needs an absolute, normalized database path",
    );
  return new Database(database, { readonly: true });
}

export type AuditFilter = {
  /** Only the rows after this position. */
  readonly since?: number;
  /** Only the rows filed under this Profile column. */
  readonly profile?: string;
  /** Only the rows with no Profile (the refused name was no Profile's id). */
  readonly unnamed?: true;
  /** Leave each row's position out: which rows a Profile has and what they say, not where in the log they sit. */
  readonly bare?: true;
};

/**
 * The rejected-authorization rows of one database, in the shape `auth-rejections` returns. The
 * credential labels count over the whole log, so `credential-2` names the same credential in every
 * step of a Scenario, whatever the filter.
 */
type Rejection = {
  /** Absent when the read named a Profile: the filter says it. */
  readonly profile?: string | null;
  readonly action: string;
  readonly detail: string;
  readonly outcome: string | null;
  readonly reason: string | null;
  readonly actor: string;
};
export function authRejections(
  database: string,
  filter: AuditFilter & { readonly bare: true },
): readonly Rejection[];
export function authRejections(
  database: string,
  filter?: Omit<AuditFilter, "bare">,
): readonly (Rejection & { readonly seq: number })[];
export function authRejections(
  database: string,
  filter: AuditFilter = {},
): readonly (Rejection & { seq?: number })[] {
  const { since = 0, profile, unnamed, bare } = filter;
  if (profile !== undefined && unnamed)
    throw new Error("An audit read names a Profile or none, not both");
  const db = openAudit(database);
  try {
    const stored = db
      .query(
        `SELECT seq, actor, profile, outcome, reason,
                json_extract(event, '$.action') AS action,
                json_extract(event, '$.detail') AS detail
           FROM op_log
          WHERE json_extract(event, '$.kind') = 'AuthAttemptRejected'
          ORDER BY seq`,
      )
      .all()
      .map((row) => decodeRow(row));
    const labels = new Map<string, string>();
    for (const { actor } of stored)
      if (actor !== "anonymous" && !labels.has(actor))
        labels.set(actor, `credential-${labels.size + 1}`);
    return stored
      .filter(
        (row) =>
          row.seq > since &&
          (profile === undefined || row.profile === profile) &&
          (!unnamed || row.profile === null),
      )
      .map(({ actor, seq, profile: column, ...rest }) => ({
        ...(bare ? {} : { seq }),
        // A `profile` filter already names the column, and an id the build allocated (a Profile made
        // again) would make the row differ between two sessions for no reason of the product's.
        ...(profile === undefined ? { profile: column } : {}),
        ...rest,
        actor: labels.get(actor) ?? "anonymous",
      }));
  } finally {
    db.close();
  }
}

/**
 * The refusal rows of the requested kinds, in the shape `rejections` returns. Like `authRejections`, it
 * reads the file with `mode=ro` and nothing else, and the credential labels count over every row of
 * the requested kinds, whatever the filter.
 */
export type Refusal = {
  readonly kind: RefusalKind;
  readonly outcome: string | null;
  readonly reason: string | null;
  readonly actor: string;
  readonly seq?: number;
  readonly profile?: string | null;
  readonly code: string;
  readonly visible_task_count: number;
  /** Every other field the event stored. */
  readonly [field: string]: unknown;
};
export function refusals(
  database: string,
  kinds: readonly RefusalKind[],
  filter: Omit<AuditFilter, "unnamed"> = {},
): readonly Refusal[] {
  const { since = 0, profile, bare } = filter;
  const db = openAudit(database);
  try {
    const marks = kinds.map(() => "?").join(", ");
    const stored = db
      .query(
        `SELECT seq, actor, profile, outcome, reason, event
           FROM op_log
          WHERE json_extract(event, '$.kind') IN (${marks})
          ORDER BY seq`,
      )
      .all(...kinds)
      .map((row) => decodeRefusalRow(row));
    const labels = new Map<string, string>();
    for (const { actor } of stored)
      if (actor !== "anonymous" && !labels.has(actor))
        labels.set(actor, `credential-${labels.size + 1}`);
    return stored
      .filter(
        (row) =>
          row.seq > since && (profile === undefined || row.profile === profile),
      )
      .map(({ actor, seq, profile: column, event, ...rest }): Refusal => {
        const parsed = JSON.parse(event) as { kind: RefusalKind };
        // The schema only checks that the fields a refusal of this kind must carry are there. Every field the
        // build stored stays, so one the other build lacks shows as a difference; only the event's own time goes.
        Schema.decodeUnknownSync(refusalEvents[parsed.kind], {
          onExcessProperty: "ignore",
        })(parsed);
        const { occurred_at: _time, ...fields } = parsed as typeof parsed & {
          occurred_at?: unknown;
        };
        // A field of the event named like a column of the row would be overwritten by the column and vanish: refuse it.
        for (const column of ["seq", "profile", "outcome", "reason", "actor"])
          if (column in fields)
            throw new Error(
              `A refusal event carries a field named like a column of its row: ${column}`,
            );
        return {
          ...fields,
          ...(bare ? {} : { seq }),
          ...(profile === undefined ? { profile: column } : {}),
          ...rest,
          actor: labels.get(actor) ?? "anonymous",
        } as Refusal;
      });
  } finally {
    db.close();
  }
}

/**
 * How long to wait for the UTC second to be below 45, from `now`: nothing when it already is,
 * otherwise until the next minute begins.
 */
export const waitUntilWindow = (now: number) => {
  const second = Math.floor(now / 1000) % 60;
  return second < windowSecond ? 0 : (60 - second) * 1000 - (now % 1000);
};

export type AuditSession = {
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

const sleeping = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/**
 * Runs one audit step against the session's own database. The session names that file once and
 * no step names a path.
 */
export async function auditStep(
  session: unknown,
  input: unknown,
  signal: AbortSignal,
  recordEvidence?: (raw: Schema.Json) => void,
  clock: AuditSession = {},
): Promise<Schema.Json> {
  const now = clock.now ?? Date.now;
  const sleep = clock.sleep ?? sleeping;
  const kind = (input as { readonly kind?: unknown } | null)?.kind;
  if (kind === "auth-window") {
    decodeWindow(input);
    const before = now();
    const wait = waitUntilWindow(before);
    if (wait > maxWaitMs)
      throw new Error("The UTC window is further away than the longest wait");
    if (wait > 0) await sleep(wait, signal);
    recordEvidence?.({
      kind: "auth-window",
      second_before: Math.floor(before / 1000) % 60,
      waited_ms: wait,
    });
    return { ready: true };
  }
  if (kind === "audit-span") {
    const { from, to } = decodeSpan(input);
    if (to <= from)
      throw new Error("The later position must come after the earlier one");
    return { operations: to - from - 1 };
  }
  if (kind === "rejections") {
    const { kind: _, kinds, ...filter } = decodeRefusals(input);
    const { database } = decodeSession(session);
    const rows = refusals(database, kinds, filter);
    recordEvidence?.({ kind: "rejections", rows: rows.length });
    return { rows } as unknown as Schema.Json;
  }
  const { kind: _, ...filter } = decodeRows(input);
  const { database } = decodeSession(session);
  const rows = authRejections(database, filter);
  recordEvidence?.({ kind: "auth-rejections", rows: rows.length });
  return { rows };
}
