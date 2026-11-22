import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_AUTH_RULES_FIXTURE;
const invalid = "invalid_passphrase";
const locked = (until: string) => `sign_in_locked until ${until}`;
const refusal = (at: string, actor = "anonymous") => ({
  actor,
  profile: null,
  outcome: "rejected",
  reason: "auth",
  at,
});

// Each case is the compiled fixture's own run on its own scratch database, on a
// clock the fixture moves by hand, so nothing here sleeps. It runs under the
// section 5 profile with this test.
function run(name: string) {
  if (!fixture) throw new Error("Set TODO_AUTH_RULES_FIXTURE");
  const scratch = createScratchDirectory("m66-auth-");
  try {
    const observed = spawnSync(fixture, [name, scratch.path], {
      cwd: scratch.path,
      env: {
        HOME: scratch.path,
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
  "refuses a fifth sign-in in flight as busy, once a minute in the History",
  timeout,
  () => {
    const round = {
      fifth: "sign_in_busy",
      flights: ["issued", "issued", "issued", "issued"],
    };
    matches(run("busy"), {
      first: round,
      sameMinute: round,
      nextMinute: round,
      rows: [
        refusal("2026-11-21T12:00:00.000Z"),
        refusal("2026-11-21T12:01:00.000Z"),
      ],
      sessions: 12,
    });
  },
);

it.skipIf(!fixture)(
  "locks sign-in until an hour after the tenth wrong passphrase, opens it at that millisecond and locks it again after ten more",
  timeout,
  () => {
    matches(run("reopens"), {
      first: Array(10).fill(invalid),
      lockedAfter: locked("2026-11-21T13:01:30.000Z"),
      oneMillisecondEarly: locked("2026-11-21T13:01:30.000Z"),
      second: Array(10).fill(invalid),
      lockedAgain: locked("2026-11-21T14:01:39.000Z"),
      reopened: "issued",
    });
  },
);

it.skipIf(!fixture)(
  "ends a run of wrong passphrases at a correct sign-in",
  timeout,
  () => {
    matches(run("success-ends-run"), {
      before: Array(9).fill(invalid),
      signedIn: "issued",
      after: Array(9).fill(invalid),
      signedInAgain: "issued",
      failures: 18,
      signIns: 2,
    });
  },
);

it.skipIf(!fixture)(
  "counts attempts with no Owner toward the lock and ends the run when the Owner is set up",
  timeout,
  () => {
    matches(run("no-owner"), {
      failed: Array(10).fill(invalid),
      locked: locked("2026-11-21T13:00:00.000Z"),
      setup: "initialized",
      after: "issued",
      setups: 1,
    });
  },
);

it.skipIf(!fixture)(
  "writes one sign_in_locked row a minute, stamped with the attempt's time",
  timeout,
  () => {
    const until = locked("2026-11-21T13:00:00.000Z");
    matches(run("locked-rows"), {
      first: until,
      sameMinute: until,
      nextMinute: until,
      rows: [
        refusal("2026-11-21T12:00:10.000Z"),
        refusal("2026-11-21T12:01:30.000Z"),
      ],
    });
  },
);

it.skipIf(!fixture)(
  "stamps a locked attempt's row when it is written, so one begun just before a minute ends and written just after it opens that minute's row",
  timeout,
  () => {
    const until = locked("2026-11-21T13:00:00.000Z");
    matches(run("locked-minute-edge"), {
      first: until,
      edge: until,
      later: until,
      rows: [
        refusal("2026-11-21T12:00:10.000Z"),
        refusal("2026-11-21T12:01:00.100Z"),
      ],
    });
  },
);

it.skipIf(!fixture)(
  "refuses an empty or over-long passphrase as an invalid request, never counts it toward the lock and allows 1,024 characters",
  timeout,
  () => {
    matches(run("lengths"), {
      empty: "invalid_request",
      long: "invalid_request",
      longLater: "invalid_request",
      longest: invalid,
      afterTen: "issued",
      rows: [
        "2026-11-21T12:00:00.000Z",
        "2026-11-21T12:01:00.000Z",
        "2026-11-21T12:02:00.000Z",
        "2026-11-21T12:03:00.000Z",
        "2026-11-21T12:04:00.000Z",
        "2026-11-21T12:05:00.000Z",
        "2026-11-21T12:06:00.000Z",
        "2026-11-21T12:07:00.000Z",
        "2026-11-21T12:08:00.000Z",
        "2026-11-21T12:09:00.000Z",
        "2026-11-21T12:10:00.000Z",
        "2026-11-21T12:11:00.000Z",
      ],
    });
  },
);

it.skipIf(!fixture)(
  "counts only refusals recorded with no Profile toward the lock",
  timeout,
  () => {
    matches(run("profile-row"), { stored: 10, after: "issued" });
  },
);

it.skipIf(!fixture)(
  "issues a Token only with an expiry later than now and a free name, one invalid_request row a minute for each refusal",
  timeout,
  () => {
    const result = run("token-issue");
    matches(result.results, {
      first: "issued",
      atNow: "invalid_request",
      past: "invalid_request",
      unknownProfile: "invalid_request",
      duplicate: "invalid_request",
      empty: "invalid_request",
      long: "invalid_request",
      ahead: "issued",
    });
    // The two refusals at the first minute share one row.
    expect(result.refusals).toEqual(
      [
        "2026-11-21T12:00:00.000Z",
        "2026-11-21T12:01:00.000Z",
        "2026-11-21T12:02:00.000Z",
        "2026-11-21T12:03:00.000Z",
        "2026-11-21T12:04:00.000Z",
      ].map((at) => refusal(at, result.session)),
    );
    expect(result.ids).toHaveLength(2);
    expect(result.issues).toEqual([
      {
        actor: result.session,
        profile: null,
        credential_id: result.ids[0],
        at: "2026-11-21T12:00:00.000Z",
      },
      {
        actor: result.session,
        profile: "work",
        credential_id: result.ids[1],
        at: "2026-11-21T12:05:00.000Z",
      },
    ]);
  },
);

it.skipIf(!fixture)(
  "refuses a credential for the first reason in order: unknown, revoked, expired, owner route, Profile, write scope",
  timeout,
  () => {
    matches(run("check-order"), {
      revokedAndExpired: "revoked",
      expiredBeforeProfile: "expired",
      expiredOnOwnerRoute: "expired",
      profileBeforeWriteScope: "profile_scope",
      writeScope: "write_scope",
      tokenOnOwnerRoute: "owner_required",
      unknown: "invalid_credential",
      malformed: "invalid_credential",
    });
  },
);

it.skipIf(!fixture)(
  "keeps a Session for exactly seven days from its sign-in, never renewed by use, with a sign-in row naming the Owner",
  timeout,
  () => {
    const result = run("session-rows");
    expect(result.issued).toEqual([
      "2026-11-28T12:00:05.000Z",
      "2026-11-29T12:00:05.000Z",
    ]);
    expect(result.rows).toEqual([
      {
        id: result.ids[0],
        kind: "session",
        name: null,
        profile: null,
        scope: "read-write",
        created_at: "2026-11-21T12:00:05.000Z",
        expires_at: "2026-11-28T12:00:05.000Z",
        revoked_at: null,
      },
      {
        id: result.ids[1],
        kind: "session",
        name: null,
        profile: null,
        scope: "read-write",
        created_at: "2026-11-22T12:00:05.000Z",
        expires_at: "2026-11-29T12:00:05.000Z",
        revoked_at: null,
      },
    ]);
    expect(result.signIns).toEqual([
      {
        actor: "owner",
        profile: null,
        credential_id: result.ids[0],
        at: "2026-11-21T12:00:05.000Z",
      },
      {
        actor: "owner",
        profile: null,
        credential_id: result.ids[1],
        at: "2026-11-22T12:00:05.000Z",
      },
    ]);
    expect(result.firstAtDaySix).toBe("allowed");
    expect(result.firstAtDaySeven).toBe("expired");
    expect(result.secondAtDaySeven).toBe("allowed");
  },
);
