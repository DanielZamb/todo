import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { Schema } from "effect";
import { referenceName } from "./m63-driver.ts";
import { m63CliPlan, m63Plan, matchesM63Step } from "./oracle-m63-steps.ts";
import { isProfileScopePosition } from "./oracle-profile-scope.ts";
import type { ScenarioStep } from "./scenario.ts";
import { JsonPointer, readPointer } from "./scenario-pointer.ts";

export { isM63Scenario, m63Scenario } from "./oracle-m63-steps.ts";

/**
 * What the M6-3 Scenario may normalize, capture or tie together: the ids,
 * instants and actors a build allocates, the session's own file paths, and the
 * Delete fingerprint, which is a hash over allocated ids. Positions, Versions,
 * status codes, error codes and every other value stay literal. A rule applies
 * only to a step that is exactly its planned request (see matchesM63Step).
 */
export type M63Kind =
  | "uuid"
  | "instant"
  | "actor"
  | "path"
  | "reference"
  | "fingerprint"
  | "digest"
  | "bytes"
  | "copy"
  | "schema"
  | "position";

const instants = new Set([
  "created_at",
  "updated_at",
  "deleted_at",
  "completed_at",
  "occurred_at",
  "added_at",
  "generated_at",
]);
const ids = new Set([
  "id",
  "source_id",
  "target_id",
  "series_id",
  "task_id",
  "project_id",
  "blocker_id",
  "dependent_id",
  "move_id",
  "source_task_id",
]);
const index = /^(?:0|[1-9]\d*)$/u;
const deletes = new Set(["delete-source", "delete-again"]);

/**
 * A planned CLI step's JSON: the ids and instants its command prints, and the
 * path of a listed attachment. Everything else, positions and Versions among
 * them, stays literal. Text output has no volatile leaf: its ids are bound.
 */
function cliLeafKind(
  plan: NonNullable<ReturnType<typeof m63CliPlan>>,
  path: string,
): M63Kind | undefined {
  // A stamped Markdown step reports its updated_at beside the text.
  if (plan.stamp === true && path === "/m63/stamp") return "instant";
  if (plan.output !== "json") return undefined;
  const [output, value, ...rest] = path.split("/").slice(1);
  const last = rest.at(-1);
  const parent = rest.at(-2);
  if (output !== "output" || value !== "value" || last === undefined)
    return undefined;
  if (instants.has(last)) return "instant";
  if (ids.has(last)) return "uuid";
  if (
    last === "path" &&
    parent !== undefined &&
    index.test(parent) &&
    rest.at(-3) === "attachments"
  )
    return "path";
  return undefined;
}

const snapshotFile =
  /^\/snapshots\/(?:0|[1-9]\d*)\/(id|created_at|schema_version)$/u;
/**
 * In a Snapshot files step only each Snapshot's id, creation instant and schema
 * version are the build's own: the Store's version is 7 on candidate 15 and 9 on
 * the rewrite. Its position (`seq`) is literal: the one difference there is the
 * daily Snapshot's, which has a Ledger witness (witness-specs-snapshots.ts).
 */
function snapshotFilesKind(path: string): M63Kind | undefined {
  const named = snapshotFile.exec(path)?.[1];
  return named === "id"
    ? "uuid"
    : named === "created_at"
      ? "instant"
      : named === "schema_version"
        ? "schema"
        : undefined;
}

/**
 * The leaves of a stream frame that a build allocates: the Actor of an operation, the credential ids
 * of an authorization event, ids and instants. A frame's own kind, its order, its positions and the
 * codes of a failure frame stay literal.
 */
function frameLeafKind(path: string): M63Kind | undefined {
  const tokens = path.split("/").slice(1);
  if (tokens[0] !== "frame" || tokens[1] !== "data") return undefined;
  const last = tokens.at(-1);
  const parent = tokens.at(-2);
  if (last === undefined) return undefined;
  if (last === "actor" || last === "credential_id") return "actor";
  if (parent === "access_token_ids" && index.test(last)) return "actor";
  if (instants.has(last)) return "instant";
  if (ids.has(last)) return "uuid";
  if (parent === "task_ids" && index.test(last)) return "uuid";
  return undefined;
}

function leafKind(step: ScenarioStep, path: string): M63Kind | undefined {
  if (isProfileScopePosition(step.id, path)) return "position";
  // A CLI step and an HTTP step may share an id (move-mover is both): the surface says which plan.
  const cliPlan = step.surface === "cli" ? m63CliPlan(step.id) : undefined;
  if (cliPlan) return cliLeafKind(cliPlan, path);
  const planned = m63Plan(step.id);
  if (!planned) return undefined;
  if (planned.kind === "m63-fixture")
    return path === "/fixture/referencePath" ? "reference" : undefined;
  if (planned.kind === "m63-purge")
    return path === "/reply/generated_at" ? "instant" : undefined;
  if (planned.kind === "snapshot-files") return snapshotFilesKind(path);
  if (planned.kind === "read") return frameLeafKind(path);
  // A probe that names its statuses (the HTTP Driver's `statuses`) has a body read as a request's is.
  const named =
    planned.kind === "probe" && planned.pins?.statuses !== undefined;
  if (planned.kind !== "request" && !named) return undefined;
  const tokens = path.split("/").slice(1);
  const [root, ...rest] = tokens;
  const last = tokens.at(-1);
  const parent = tokens.at(-2);
  if (root !== "body" || last === undefined) return undefined;
  // A Snapshot a build has just made: its own digest, size and copy.
  if (planned.segments?.[0] === "snapshots" && tokens.length === 2) {
    if (last === "sha256") return "digest";
    if (last === "size") return "bytes";
    if (last === "path") return "copy";
    if (last === "schema_version") return "schema";
  }
  // A Restore's report: the generation it started (shown twice) and the safety Snapshot it took beside it.
  if (
    planned.segments?.[0] === "snapshots" &&
    planned.segments?.[2] === "restore"
  ) {
    if (last === "generation") return "uuid";
    if (parent === "safety_snapshot") {
      if (last === "sha256") return "digest";
      if (last === "size") return "bytes";
      if (last === "path") return "copy";
      if (last === "schema_version") return "schema";
    }
  }
  if (deletes.has(step.id) && path === "/body/dependency_fingerprint")
    return "fingerprint";
  if (last === "actor") return "actor";
  if (instants.has(last)) return "instant";
  if (ids.has(last)) return "uuid";
  if (
    parent !== undefined &&
    (parent === "tags" || parent === "task_ids") &&
    index.test(last)
  )
    return "uuid";
  if (
    last === "path" &&
    parent !== undefined &&
    index.test(parent) &&
    rest.at(-3) === "attachments"
  )
    return "path";
  return undefined;
}

const reasons = {
  instant:
    "A build samples this clock for its own write. Its single occurrence has no consumer in a later response.",
  uuid: "A build allocates this id. Its single occurrence has no consumer in a later response.",
  actor:
    "A build allocates this Actor id for the credential that wrote. Its single occurrence has no consumer in a later response.",
  position:
    "This write follows every rejected row an earlier arm wrote, and those rows are compared arm by arm. Each arm's own operations are counted between its two writes, which is where its positions are compared.",
} as const;
const valueTypes = {
  instant: "RFC 3339 UTC instant",
  uuid: "UUID",
  actor: "32 lowercase hexadecimal digits",
  position: "positive integer operation position",
} as const;
const snapshotReasons = {
  digest:
    "A build's Snapshot is its own SQLite file, so its digest is the build's own. Whether the manifest's digest is the copy's digest is shown by checksumMatches of the Snapshot files step.",
  bytes:
    "A build's Snapshot is its own SQLite file, so its size is the build's own. Whether the manifest's size is the copy's size is shown by sizeMatches of the Snapshot files step.",
  schema:
    "A Snapshot carries the schema version of the Store that made it: candidate 15's Store is at 7 and the rewrite's at 9. The Snapshot routes' own contract is shown by M6-4's pairs.",
  copy: "A build names the copy it made inside its own session. Whether that path is the copy of the Snapshot's own id is shown by pathMatches of the Snapshot files step.",
} as const;
const snapshotValueTypes = {
  digest: "SHA-256 digest, 64 lowercase hexadecimal digits",
  bytes: "positive integer byte count",
  copy: "absolute path of a Snapshot copy, <id>.sqlite",
  schema: "positive integer schema version",
} as const;

export function m63Normalization(step: ScenarioStep, path: string) {
  if (!matchesM63Step(step)) return undefined;
  const kind = leafKind(step, path);
  if (
    kind === "digest" ||
    kind === "bytes" ||
    kind === "copy" ||
    kind === "schema"
  )
    return {
      kind,
      reason: snapshotReasons[kind],
      valueType: snapshotValueTypes[kind],
    };
  return kind === "instant" ||
    kind === "uuid" ||
    kind === "actor" ||
    kind === "position"
    ? { kind, reason: reasons[kind], valueType: valueTypes[kind] }
    : undefined;
}

export function m63Capture(
  step: ScenarioStep,
  path: string,
): { kind: M63Kind } | undefined {
  if (!matchesM63Step(step)) return undefined;
  const kind = leafKind(step, path);
  return kind && { kind };
}

/** A response may tie two of its own ids, instants or actors of one kind, one of them captured. */
export function m63Equality(step: ScenarioStep, path: string, from: string) {
  if (!matchesM63Step(step) || path === from) return false;
  const kind = leafKind(step, path);
  return (
    (kind === "instant" || kind === "uuid" || kind === "actor") &&
    kind === leafKind(step, from)
  );
}

const instant = Schema.is(
  Schema.String.check(
    Schema.isPattern(
      /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/u,
    ),
    Schema.makeFilter((value) => {
      const day = value.slice(0, 10);
      const millis = Date.parse(day);
      return (
        Number.isFinite(millis) &&
        new Date(millis).toISOString().slice(0, 10) === day
      );
    }),
  ),
);
const uuid = Schema.is(Schema.String.check(Schema.isUUID()));
const readSession = Schema.decodeUnknownOption(
  Schema.Struct({ m63: Schema.Struct({ root: Schema.String }) }),
);
const edges = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({
      profile_id: Schema.String,
      dependent_id: Schema.String,
      blocker_id: Schema.String,
    }),
  ),
);
const removedPath = Schema.decodeUnknownSync(JsonPointer)(
  "/body/removed_dependencies",
);

/**
 * The Delete fingerprint: SHA-256 of the JSON text of the removed Dependency
 * edges, as {profile_id, dependent_id, blocker_id}, sorted by profile, then
 * dependent, then blocker. Both builds use this function (candidate 15
 * packages/domain/src/dependency-delete.ts, the rewrite
 * packages/store/src/append/resolve-delete.ts).
 */
export function deleteFingerprint(
  list: readonly {
    readonly profile_id: string;
    readonly dependent_id: string;
    readonly blocker_id: string;
  }[],
) {
  const sorted = list
    .map(({ profile_id, dependent_id, blocker_id }) => ({
      profile_id,
      dependent_id,
      blocker_id,
    }))
    .sort(
      (a, b) =>
        a.profile_id.localeCompare(b.profile_id) ||
        a.dependent_id.localeCompare(b.dependent_id) ||
        a.blocker_id.localeCompare(b.blocker_id),
    );
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

/** True when a captured value is the one this run's session or build owns. */
export function m63Accepts(
  kind: M63Kind,
  value: unknown,
  context?: { readonly session: unknown; readonly observed: Schema.Json },
) {
  if (kind === "uuid") return uuid(value);
  if (kind === "instant") return instant(value);
  if (kind === "actor")
    return typeof value === "string" && /^[a-f0-9]{32}$/u.test(value);
  if (kind === "digest")
    return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
  if (kind === "bytes" || kind === "schema" || kind === "position")
    return Number.isSafeInteger(value) && Number(value) > 0;
  if (kind === "copy")
    return (
      typeof value === "string" &&
      isAbsolute(value) &&
      normalize(value) === value &&
      /\/snapshots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.sqlite$/u.test(
        value,
      )
    );
  if (kind === "fingerprint") {
    const removed =
      context && edges(readPointer(context.observed, removedPath));
    return (
      removed?._tag === "Some" &&
      removed.value.length > 0 &&
      value === deleteFingerprint(removed.value)
    );
  }
  const session = readSession(context?.session);
  if (session._tag === "None" || typeof value !== "string") return false;
  const root = realpathSync(session.value.m63.root);
  const reference = join(root, referenceName);
  if (kind === "reference") return value === reference;
  return (
    value.startsWith(`${root}/`) &&
    normalize(value) === value &&
    value !== reference
  );
}
