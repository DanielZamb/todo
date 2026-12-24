import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_HISTORY_ACTOR_FIXTURE;

// Each case is the compiled fixture's own run on its own scratch database, on a
// clock it moves by hand. It runs under the section 5 profile with this test.
function run(name: string) {
  if (!fixture) throw new Error("Set TODO_HISTORY_ACTOR_FIXTURE");
  const scratch = createScratchDirectory("p2-actor-");
  try {
    const observed = spawnSync(fixture, [name, scratch.path], {
      cwd: scratch.path,
      env: {
        HOME: scratch.path,
        USERPROFILE: scratch.path,
        TMPDIR: scratch.path,
        PATH: process.env.PATH,
      },
      timeout: 50_000,
      encoding: "utf8",
    });
    expect(observed.error).toBeUndefined();
    expect(observed.status, observed.stderr).toBe(0);
    return JSON.parse(observed.stdout.trim().split("\n").at(-1) ?? "{}");
  } finally {
    scratch.remove();
  }
}

// A row is [what happened, outcome, who, kind, label]. `who` is the credential's
// name here, because its id is random; a literal actor is itself.
type Row = readonly [string, string, string, string, string | null];
const owner = (what: string): Row => [
  what,
  "committed",
  "owner",
  "owner",
  null,
];
const session = (what: string, outcome = "committed"): Row => [
  what,
  outcome,
  "session",
  "session",
  null,
];
const token = (what: string, outcome: string, name: string): Row => [
  what,
  outcome,
  `token:${name}`,
  "token",
  name,
];
const anonymous = (what: string): Row => [
  what,
  "rejected",
  "anonymous",
  "anonymous",
  null,
];
// What the Store's History read answers for the same rows: the row's seq, its
// kind, and the label or the word "absent" for a row with none.
const readBack = (rows: readonly Row[]) =>
  rows.map(([, , , kind, label], index) => [
    index + 1,
    kind,
    label ?? "absent",
  ]);
const timeout = { timeout: 60_000 };

it.skipIf(!fixture)(
  "records the kind of every actor and a Token's name when each row is written",
  timeout,
  () => {
    const result = run("rows");
    expect(result.steps).toEqual([
      ["second setup", "refused"],
      ["session create", "Committed"],
      ["ci create", "Committed"],
      ["ci stale edit", "Conflict"],
      ["reader create", "auth_refused:write_scope"],
      ["unknown bearer create", "auth_refused:invalid_credential"],
      ["short create", "Committed"],
      ["revoke reader", "revoked"],
      ["revoked reader create", "auth_refused:revoked"],
      ["cleanup", "1"],
    ]);
    const rows: Row[] = [
      owner("AuthChanged:setupOwner"),
      anonymous("AuthAttemptRejected:setupOwner:owner_exists"),
      owner("AuthChanged:signIn"),
      session("AuthChanged:issueToken"),
      session("AuthChanged:issueToken"),
      session("AuthChanged:issueToken"),
      session("TaskCreated"),
      token("TaskCreated", "committed", "ci"),
      token("TaskAttemptRejected:TaskEdited", "rejected", "ci"),
      token("AuthAttemptRejected:mutate:write_scope", "rejected", "reader"),
      anonymous("AuthAttemptRejected:mutate:invalid_credential"),
      token("TaskCreated", "committed", "short"),
      session("AuthChanged:revokeToken"),
      token("AuthAttemptRejected:mutate:revoked", "rejected", "reader"),
      [
        "AuthChanged:cleanupExpired",
        "committed",
        "scheduler",
        "scheduler",
        null,
      ],
    ];
    expect(result.rows).toEqual(rows);
    expect(result.reads).toEqual(readBack(rows));
    // The Token `ci` was renamed afterwards and the Token `short` was deleted by
    // the cleanup, yet the rows they wrote keep the name each had.
    expect(result.tokens).toEqual(["ci-renamed", "reader"]);
    expect(result.renamed).toEqual([
      ["TaskCreated", "token", "ci"],
      ["TaskAttemptRejected", "token", "ci"],
    ]);
    expect(result.deleted).toEqual([["TaskCreated", "token", "short"]]);
  },
);

it.skipIf(!fixture)(
  "records the Session that deleted a Profile, the Token that was refused and the refusal for visible Tasks",
  timeout,
  () => {
    const result = run("profile");
    expect(result.steps).toEqual([
      ["create in play", "Committed"],
      ["token", "auth_refused"],
      ["session with visible tasks", "refused"],
      ["session with tasks", "deleted"],
    ]);
    const rows: Row[] = [
      owner("AuthChanged:setupOwner"),
      owner("AuthChanged:signIn"),
      session("AuthChanged:issueToken"),
      session("TaskCreated"),
      token(
        "AuthAttemptRejected:deleteProfile:owner_required",
        "rejected",
        "ops",
      ),
      session("ProfileDeletionRejected", "rejected"),
      session("TaskDeleted"),
      session("ProfileDeleted"),
    ];
    expect(result.rows).toEqual(rows);
    expect(result.reads).toEqual(readBack(rows));
  },
);

it.skipIf(!fixture)(
  "keeps who acted on the rows a Purge redacts",
  timeout,
  () => {
    const result = run("purge");
    expect(result.steps).toEqual([
      ["create", "Committed"],
      ["delete", "Committed"],
      ["purge", "purged"],
    ]);
    const rows: Row[] = [
      owner("AuthChanged:setupOwner"),
      owner("AuthChanged:signIn"),
      session("TaskHistoryRedacted:TaskCreated"),
      session("TaskHistoryRedacted:TaskDeleted"),
      session("TaskHistoryRedacted:TaskPurged"),
    ];
    expect(result.rows).toEqual(rows);
    expect(result.reads).toEqual(readBack(rows));
  },
);

it.skipIf(!fixture)(
  "records the Owner's reset and Restore, and no kind for a caller that names no credential",
  timeout,
  () => {
    const result = run("restore");
    expect(result.steps).toEqual([
      ["ci create", "Committed"],
      ["trusted create", "Committed"],
      ["reset", "reset"],
      ["restore", "restored"],
    ]);
    const rows: Row[] = [
      owner("AuthChanged:setupOwner"),
      owner("AuthChanged:signIn"),
      session("AuthChanged:issueToken"),
      token("TaskCreated", "committed", "ci"),
      ["TaskCreated", "committed", "scratch caller", "unknown", null],
      owner("AuthChanged:resetPassphrase"),
      ["DatabaseRestored", "committed", "snapshot-restore", "owner", null],
    ];
    expect(result.rows).toEqual(rows);
    expect(result.reads).toEqual(readBack(rows));
  },
);

it.skipIf(!fixture)(
  "migrates a schema-9 database: old rows read as unknown, new rows say who acted, and the columns refuse what the rules forbid",
  timeout,
  () => {
    const result = run("migrate");
    const actor = { name: "actor", type: "TEXT", notnull: 1, dflt_value: null };
    expect(result.before).toEqual({
      version: { user_version: 9 },
      columns: [actor],
    });
    // The old rows are not guessed from their literal actor: `owner`,
    // `anonymous` and `scheduler` all read as unknown.
    const rows: Row[] = [
      ["AuthChanged:signIn", "committed", "owner", "unknown", null],
      [
        "AuthAttemptRejected:signIn:invalid_passphrase",
        "rejected",
        "anonymous",
        "unknown",
        null,
      ],
      ["AuthChanged:cleanupExpired", "committed", "scheduler", "unknown", null],
      owner("AuthChanged:setupOwner"),
    ];
    expect(result.first.rows).toEqual(rows);
    expect(result.first.reads).toEqual([
      [1, "unknown", "absent"],
      [2, "unknown", "absent"],
      [3, "unknown", "absent"],
      [4, "owner", "absent"],
    ]);
    expect(result.checks).toEqual({
      sessionWithLabel: "CHECK",
      tokenWithoutLabel: "CHECK",
      tokenWithEmptyLabel: "CHECK",
      unlistedKind: "CHECK",
      tokenWithLabel: "accepted",
    });
    expect(result.after).toEqual({
      version: { user_version: 10 },
      columns: [
        actor,
        {
          name: "actor_kind",
          type: "TEXT",
          notnull: 1,
          dflt_value: "'unknown'",
        },
        { name: "actor_label", type: "TEXT", notnull: 0, dflt_value: null },
      ],
      integrity: { integrity_check: "ok" },
    });
    expect(result.reopened).toEqual([
      ...result.first.reads,
      [5, "token", "ci"],
    ]);
  },
);
