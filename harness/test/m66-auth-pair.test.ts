import { expect, it } from "@effect/vitest";
import {
  type AuthPairRun,
  buildSessionRecordCheck,
  compareAuthPair,
  normalizeAuthBody,
  normalizeAuthStep,
  SESSION_TTL_MS,
} from "../src/m66-auth-pair-model.ts";

function makeBaseRun(side: "candidate" | "rewrite"): AuthPairRun {
  const created1 = "2026-11-24T12:00:00.000Z";
  const expires1 = "2026-12-01T12:00:00.000Z";
  const created2 = "2026-11-24T12:00:00.200Z";
  const expires2 = "2026-12-01T12:00:00.200Z";
  return {
    side,
    steps: [
      {
        id: "issue-first",
        method: "POST",
        path: "/auth/tokens",
        status: 200,
        body: {
          ...(side === "rewrite"
            ? { operation_position: { generation: "initial", seq: 10 } }
            : {}),
          id: `${side}-tok-1`,
          kind: "token",
          name: "first",
          profile: "work",
          scope: "read-write",
          created_at: created1,
          expires_at: "2027-02-22T12:00:00.000Z",
          revoked_at: null,
          credential: `tok_${side}_secret`,
        },
      },
      {
        id: "issue-past",
        method: "POST",
        path: "/auth/tokens",
        status: 401,
        body: {
          _tag: "Unauthorized",
          message: "invalid_request",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
        },
      },
    ],
    sessions: {
      first: buildSessionRecordCheck(
        { created_at: created1, expires_at: expires1 },
        { created_at: created1, expires_at: expires1, revoked_at: created2 },
      ),
      second: buildSessionRecordCheck(
        { created_at: created2, expires_at: expires2 },
        { created_at: created2, expires_at: expires2, revoked_at: null },
      ),
      distinctIds: true,
      distinctSecrets: true,
      secondExpiresLater: true,
    },
  };
}

it("normalizes volatile credential fields, strips operation_position, and preserves null vs non-null revoked_at", () => {
  expect(
    normalizeAuthBody({
      operation_position: { generation: "initial", seq: 4 },
      id: "abc",
      credential: "tok_secret",
      created_at: "2026-11-24T00:00:00.000Z",
      expires_at: "2027-02-22T00:00:00.000Z",
      revoked_at: null,
      last_used_at: "2026-11-24T01:00:00.000Z",
      scope: "read-only",
    }),
  ).toEqual({
    created_at: "<instant>",
    credential: "<credential>",
    expires_at: "<instant>",
    id: "<id>",
    last_used_at: "<instant>",
    revoked_at: null,
    scope: "read-only",
  });

  expect(
    normalizeAuthStep({
      id: "list",
      method: "GET",
      path: "/auth/tokens",
      status: 200,
      body: [{ id: "1", revoked_at: "2026-11-24T00:00:00.000Z" }],
    }).body,
  ).toEqual([{ id: "<id>", revoked_at: "<instant>" }]);
});

it("matches candidate and rewrite runs when normalized outcomes and 7-day Session invariants hold", () => {
  expect(SESSION_TTL_MS).toBe(604_800_000);
  const result = compareAuthPair(
    makeBaseRun("candidate"),
    makeBaseRun("rewrite"),
  );
  expect(result.matched).toBe(true);
  expect(result.differences).toEqual([]);
});

it("detects step status/body drift, wrong Session TTL, sliding renewal, and revocation mismatches", () => {
  const cand = makeBaseRun("candidate");
  const rew = makeBaseRun("rewrite");
  const firstStep = rew.steps[0];
  const secondStep = rew.steps[1];
  if (!firstStep || !secondStep) throw new Error("Expected two steps");
  const wrongStatus: AuthPairRun = {
    ...rew,
    steps: [firstStep, { ...secondStep, status: 400 }],
  };
  expect(compareAuthPair(cand, wrongStatus).matched).toBe(false);

  const wrongBody: AuthPairRun = {
    ...rew,
    steps: [
      firstStep,
      {
        ...secondStep,
        body: { ...(secondStep.body as object), message: "different" },
      },
    ],
  };
  expect(compareAuthPair(cand, wrongBody).matched).toBe(false);

  const wrongTtl: AuthPairRun = {
    ...rew,
    sessions: {
      ...rew.sessions,
      first: { ...rew.sessions.first, ttlMs: SESSION_TTL_MS - 1 },
    },
  };
  expect(compareAuthPair(cand, wrongTtl).differences).toEqual([
    expect.objectContaining({ id: "rewrite:first-ttl" }),
  ]);

  const renewed: AuthPairRun = {
    ...rew,
    sessions: {
      ...rew.sessions,
      first: { ...rew.sessions.first, nonRenewed: false },
    },
  };
  expect(compareAuthPair(cand, renewed).differences).toEqual([
    expect.objectContaining({ id: "rewrite:first-non-renewed" }),
  ]);

  const unrevokedFirst: AuthPairRun = {
    ...rew,
    sessions: {
      ...rew.sessions,
      first: { ...rew.sessions.first, storedRevoked: false },
    },
  };
  expect(compareAuthPair(cand, unrevokedFirst).differences).toEqual([
    expect.objectContaining({ id: "rewrite:first-revoked" }),
  ]);
});
