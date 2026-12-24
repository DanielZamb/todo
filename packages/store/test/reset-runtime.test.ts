import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_RESET_FIXTURE;
const invalid = "invalid_passphrase";
const refusal = (at: string) => ({
  actor: "anonymous",
  profile: null,
  outcome: "rejected",
  reason: "auth",
  at,
});

// Each case is the compiled fixture's own run on its own scratch database, on a
// clock it moves by hand, so nothing here sleeps. It runs under the section 5
// profile with this test.
function run(name: string) {
  if (!fixture) throw new Error("Set TODO_RESET_FIXTURE");
  const scratch = createScratchDirectory("m66-reset-");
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
// One expectation per field, named by the field, so a failure says which rule
// broke and what it answered.
function matches(
  result: Record<string, unknown>,
  expected: Record<string, unknown>,
) {
  for (const [key, value] of Object.entries(expected))
    expect(result[key], key).toEqual(value);
  expect(Object.keys(result).sort()).toEqual(Object.keys(expected).sort());
}
const timeout = { timeout: 60_000 };

it.skipIf(!fixture)(
  "replaces the passphrase, revokes every Session not yet revoked and counts them, keeps the Tokens and writes one row at the reply's position",
  timeout,
  () => {
    matches(run("reset"), {
      // The expired Session (stale) is still a row until the cleanup job prunes it.
      before: {
        one: "allowed",
        two: "allowed",
        signedOut: "revoked",
        stale: "expired",
        token: "allowed",
      },
      // Three: the two live Sessions and the expired one; the signed-out one is not counted.
      reply: { kind: "reset", sessions_revoked: 3, generation: "initial" },
      after: {
        one: "revoked",
        two: "revoked",
        signedOut: "revoked",
        stale: "revoked",
        token: "allowed",
        old: invalid,
        new: "issued",
      },
      rows: [
        {
          actor: "owner",
          profile: null,
          credential_id: null,
          at: "2026-11-21T13:00:00.000Z",
        },
      ],
      positionIsRow: true,
      hash: {
        changed: true,
        shape: true,
        verifiesNew: true,
        verifiesOld: false,
      },
      leaks: false,
    });
  },
);

it.skipIf(!fixture)(
  "ends a sign-in lock, and nine wrong passphrases after it are not ten",
  timeout,
  () => {
    matches(run("ends-lock"), {
      locked: "sign_in_locked until 2026-11-21T13:00:00.000Z",
      reset: "reset",
      afterWrong: Array(9).fill(invalid),
      signedIn: "issued",
    });
  },
);

it.skipIf(!fixture)(
  "refuses a passphrase of fewer than 12 or more than 1,024 characters and changes nothing",
  timeout,
  () => {
    matches(run("refused"), {
      short: invalid,
      long: invalid,
      rows: [
        refusal("2026-11-21T12:00:00.000Z"),
        refusal("2026-11-21T12:01:00.000Z"),
      ],
      hashUnchanged: true,
      session: "allowed",
      resetRows: 0,
      oldStillSignsIn: "issued",
    });
  },
);

it.skipIf(!fixture)(
  "refuses a reset when there is no Owner and makes none",
  timeout,
  () => {
    matches(run("no-owner"), {
      reply: "owner_missing",
      rows: [refusal("2026-11-21T12:00:00.000Z")],
      owners: [{ count: 0 }],
      resetRows: 0,
    });
  },
);

it.skipIf(!fixture)(
  "allows 12 and 1,024 characters and refuses 1,025",
  timeout,
  () => {
    matches(run("limits"), {
      shortest: "reset",
      signedShortest: "issued",
      longest: "reset",
      signedLongest: "issued",
      tooLong: invalid,
      stillLongest: "issued",
    });
  },
);

it.skipIf(!fixture)(
  "resets with no Session to revoke, reports none and still writes its row",
  timeout,
  () => {
    matches(run("no-sessions"), {
      reply: { kind: "reset", sessions_revoked: 0 },
      rows: 1,
      old: invalid,
      signedIn: "issued",
    });
  },
);
