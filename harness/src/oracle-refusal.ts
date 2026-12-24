import type { Schema } from "effect";
import type { ScenarioStep } from "./scenario.ts";

/**
 * Refused requests and the rows that record them (unit B of the Oracle's method parity, P1 b601c5b4; owner decision 2026-11-22 12:30).
 *
 * The rule, from the L3's approval of amendments (ii) and (iii): a refusal is SERVER-REACHED when the server answered the request with a refusal. For each
 * one the rewrite must have recorded at least one row; the row's label (action, detail), its dedup and the count of rows are free. A candidate with no row
 * is only a note: candidate 15's own CLI refuses some cases on its own. A pre-send check of the CLI (`invalid_args`) writes no row on either build and is
 * never stamped.
 *
 * This file is pure. The runner stamps each step as it observes it (`stampFor`) and keys the rows an audit-reading step read (`rowKeys`); the Oracle asks
 * `coverage` whether every stamp since the previous audit read has a row. Dedup keeps one row per (actor, Profile, action, detail, minute), so a deduped
 * repeat is still covered: that is what made the `auth-window` steps unnecessary (P1 79f92716: the step kind is gone).
 *
 * Scope of unit B: authority refusals, the rows an `auth-rejections` step reads (`AuthAttemptRejected`). A rule refusal (a stale Version, an external id)
 * leaves a rejected row in the Task's History, which a History listing mixes with the accepted changes that bind; filtering those rows is unit D's.
 */
type Json = Schema.Json;
const record = (
  value: unknown,
): { readonly [key: string]: Json } | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as { readonly [key: string]: Json })
    : undefined;

/** Who a refusal was filed against: `anonymous` for a request with no valid credential, `credential` for one the server knew, `unknown` when the output cannot say. */
export type ActorClass = "anonymous" | "credential" | "unknown";
/** The Profile a refusal names, or `unknown` when the output does not carry it. A row under no Profile also records a refusal of an absent one. */
export type Refusal = {
  readonly step: string;
  readonly actor: ActorClass;
  readonly profile: string | "unknown";
};
export type RowKey = {
  readonly actor: "anonymous" | "credential";
  readonly profile: string | null;
};

/**
 * The CLI's refusals that the server answered, by what the CLI prints (apps/cli/src/output.ts:47-62, task-scope.ts, task-transfer.ts). The message is part of
 * the key where one code has two origins. `needsAnnotation` entries print a message the CLI also prints without asking the server, so the step's `refusal`
 * field distinguishes denied requests from local checks and authorized lookups of absent Profiles. Every other `not_found`, every `invalid_args` and every exit 1 is a local answer or an outcome, not a refusal this rule stamps.
 */
export const cliServerRefusals: readonly {
  readonly exit: number;
  readonly code: string;
  readonly message: string;
  readonly origin: string;
  readonly actor: ActorClass;
  readonly needsAnnotation: boolean;
}[] = [
  {
    exit: 3,
    code: "auth_required",
    message: "invalid or expired session",
    origin: "HTTP 401 or 403 (output.ts:54-55)",
    actor: "unknown",
    needsAnnotation: false,
  },
  {
    exit: 3,
    code: "not_found",
    message: "Profile not found; run todo init --profile",
    origin:
      "HTTP 403 `profile_scope` or 404 (output.ts:43,56, task-scope.ts:192); no request is skipped before it",
    actor: "credential",
    needsAnnotation: true,
  },
  {
    exit: 3,
    code: "not_found",
    message: "target Profile not found; run todo init --profile",
    origin:
      "HTTP 403 or 422 for a Token (task-transfer.ts:470), but also a session's own check with no request (task-transfer.ts:414-417)",
    actor: "credential",
    needsAnnotation: true,
  },
];

function pathProfile(input: Json): string | undefined {
  const segments = record(input)?.segments;
  if (!Array.isArray(segments) || segments[0] !== "profiles") return undefined;
  return typeof segments[1] === "string" ? segments[1] : undefined;
}

function flag(argv: readonly Json[], name: string): string | undefined {
  const at = argv.indexOf(name);
  const value = at === -1 ? undefined : argv[at + 1];
  return typeof value === "string" ? value : undefined;
}

/**
 * The server-reached authority refusal a step shows, or undefined. `input` is the step's input after its bindings; `observed` is what the Driver returned.
 * A step that shows none, or whose refusal the CLI made by itself, is not stamped.
 */
export function stampFor(
  step: Pick<ScenarioStep, "id" | "refusal">,
  input: Json,
  observed: Json,
): Refusal | undefined {
  const seen = record(observed);
  if (seen === undefined) return undefined;
  const status = seen.status;
  if (typeof status === "number") {
    const body = record(seen.body);
    const profile = pathProfile(input) ?? "unknown";
    // The rewrite files a row under `anonymous` only for an invalid credential; a revoked or expired one is filed under that credential
    // (packages/store/src/authority/resolve.ts:51-70), so any other 401 leaves the class open.
    if (status === 401)
      return {
        step: step.id,
        actor: body?.message === "invalid_credential" ? "anonymous" : "unknown",
        profile,
      };
    if (status === 403) return { step: step.id, actor: "credential", profile };
    // A Profile the credential cannot reach or that is not there: the body says "Profile not found" and is not the Task-level NotFound.
    if (
      status === 404 &&
      typeof body?.message === "string" &&
      body.message.startsWith("Profile not found")
    )
      return { step: step.id, actor: "credential", profile };
    return undefined;
  }
  const exit = seen.exitCode;
  const output = record(seen.output)?.value;
  const printed = record(output);
  if (typeof exit !== "number" || printed === undefined) return undefined;
  const code = printed.code;
  const message = printed.message;
  if (typeof code !== "string" || typeof message !== "string") return undefined;
  const entry = cliServerRefusals.find(
    (each) =>
      each.exit === exit &&
      each.code === code &&
      message.startsWith(each.message),
  );
  if (entry === undefined) return undefined;
  if (entry.needsAnnotation && step.refusal !== "server") return undefined;
  const argv = record(input)?.argv;
  const profile =
    Array.isArray(argv) && !entry.message.startsWith("target ")
      ? (flag(argv, "--profile") ?? "unknown")
      : "unknown";
  return { step: step.id, actor: entry.actor, profile };
}

/**
 * The refusal an event stream ended with, or undefined: a `read` step whose frame is the stream's failure (`effect/http-api/stream/failure`) with an
 * `Unauthorized` or `Forbidden` error, or a "Profile not found" one (a Profile deleted under the stream). A frame names no Profile, so the Profile is the
 * one the stream was opened on. The classes are the HTTP ones: the stream's authority check is the same as a request's.
 */
export function streamStamp(
  step: { readonly id: string },
  profile: string | undefined,
  observed: Json,
): Refusal | undefined {
  const frame = record(record(observed)?.frame);
  if (frame?.event !== "effect/http-api/stream/failure") return undefined;
  const data = Array.isArray(frame.data) ? frame.data[0] : undefined;
  const error = record(record(data)?.error);
  const message = error?.message;
  const named = profile ?? "unknown";
  if (error?._tag === "Unauthorized")
    return {
      step: step.id,
      actor: message === "invalid_credential" ? "anonymous" : "unknown",
      profile: named,
    };
  if (
    error?._tag === "Forbidden" ||
    (typeof message === "string" && message.startsWith("Profile not found"))
  )
    return { step: step.id, actor: "credential", profile: named };
  return undefined;
}

/**
 * The `(actor class, Profile)` pairs of the rows an audit-reading step read. A step that filtered by Profile leaves the column out of its rows, so the filter
 * names it; a row with no column (the `unnamed` filter keeps `profile: null`) is filed under none.
 */
export function rowKeys(input: Json, observed: Json): RowKey[] {
  const named = record(input)?.profile;
  const rows = record(observed)?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((each) => {
    const row = record(each);
    if (row === undefined) return [];
    const profile =
      typeof named === "string"
        ? named
        : typeof row.profile === "string"
          ? row.profile
          : null;
    return [
      {
        actor: row.actor === "anonymous" ? "anonymous" : "credential",
        profile,
      } satisfies RowKey,
    ];
  });
}

/**
 * Whether every stamp has a row: the row's actor class matches the stamp's (or the stamp's is unknown) and its Profile is the stamp's, is none (the refused
 * name was no Profile's id, so the row is under none), or the stamp's is unknown. Several stamps may be covered by one row. Labels and counts play no part.
 */
export function coverage(
  stamps: readonly Refusal[],
  rows: readonly RowKey[],
): { readonly covered: boolean; readonly missing: readonly Refusal[] } {
  const missing = stamps.filter(
    (stamp) =>
      !rows.some(
        (row) =>
          (stamp.actor === "unknown" || stamp.actor === row.actor) &&
          (stamp.profile === "unknown" ||
            row.profile === null ||
            row.profile === stamp.profile),
      ),
  );
  return { covered: missing.length === 0, missing };
}

/** What an audit read could see: every row, the rows of one Profile (`profile`, which also leaves the column out), or the rows under none (`unnamed`). */
export type AuditScope = {
  readonly profile?: string;
  readonly unnamed?: true;
};

export function scopeOf(input: Json): AuditScope {
  const filter = record(input);
  return {
    ...(typeof filter?.profile === "string" && { profile: filter.profile }),
    ...(filter?.unnamed === true && { unnamed: true as const }),
  };
}

/**
 * Settles the refusals stamped so far against the rows seen so far, `seen` including the read just made. A stamp with a row is covered and dropped. A stamp
 * with none is `missing` only when this read could have shown it: an unfiltered read, or the filter names the stamp's Profile. Any other read (another
 * Profile's, or the rows under none, where an absent Profile's refusal and a present one's cannot be told apart from here) leaves the stamp pending for a
 * later read, and a stamp no read can judge is never a failure. `seen` is the run's rows, not this read's alone: the row a repeat in the same minute
 * deduped into may sit before a `since` this read starts after.
 */
export function settle(
  pending: readonly Refusal[],
  seen: readonly RowKey[],
  scope: AuditScope,
): { readonly missing: Refusal[]; readonly pending: Refusal[] } {
  const covered = new Set(
    pending.filter((each) => coverage([each], seen).covered),
  );
  const open = pending.filter((each) => !covered.has(each));
  const judged = (each: Refusal) =>
    scope.unnamed !== true &&
    (scope.profile === undefined || scope.profile === each.profile);
  return {
    missing: open.filter(judged),
    pending: open.filter((each) => !judged(each)),
  };
}

/** A step that reads the refused-authorization rows (`auth-rejections`). The rows of a rule refusal (`rejections`) are a History's, which unit D filters. */
export const isAuditRead = (input: Json) =>
  record(input)?.kind === "auth-rejections";

/** One audit read of a run: its step, and the refusals stamped before it that this read could judge and found no row for. */
export type AuditRead = {
  readonly step: string;
  readonly missing: readonly Refusal[];
};

/**
 * The state of one run, fed each step as the runner observes it. A step that is an audit read adds its rows to what the run has seen and settles the
 * pending stamps against them; any other step may add one stamp. `reads()` is what the Oracle takes; `unjudged()` the stamps no read could judge.
 */
export function refusalTracker() {
  let pending: readonly Refusal[] = [];
  const seen: RowKey[] = [];
  const reads: AuditRead[] = [];
  const streams = new Map<string, string>();
  return {
    observe(
      step: Pick<ScenarioStep, "id" | "refusal">,
      input: Json,
      observed: Json,
    ) {
      if (isAuditRead(input)) {
        seen.push(...rowKeys(input, observed));
        const settled = settle(pending, seen, scopeOf(input));
        pending = settled.pending;
        reads.push({ step: step.id, missing: settled.missing });
        return;
      }
      const opened = record(input);
      // A stream is opened on one Profile's events; a later `read` of it names no Profile, so the tracker remembers which.
      if (opened?.kind === "open" && typeof opened.stream === "string") {
        const [root, profile] = Array.isArray(opened.segments)
          ? opened.segments
          : [];
        if (root === "profiles" && typeof profile === "string")
          streams.set(opened.stream, profile);
      }
      const stamp =
        opened?.kind === "read" && typeof opened.stream === "string"
          ? streamStamp(step, streams.get(opened.stream), observed)
          : stampFor(step, input, observed);
      if (stamp !== undefined) pending = [...pending, stamp];
    },
    reads: (): readonly AuditRead[] => [...reads],
    unjudged: (): readonly Refusal[] => [...pending],
  };
}

/** The leaves of an audit-reading step that are rows or counts of rows: free under `parity: "outcome"` (a `refusal-row` method difference), because the number, the labels and the order of refusal rows are the build's own. */
export const isRefusalRowPath = (path: string) =>
  path === "/operations" || path === "/rows" || path.startsWith("/rows/");
