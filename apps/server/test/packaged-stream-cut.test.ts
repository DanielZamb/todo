import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const instrumented = process.env.TODO_STREAM_CUT_FIXTURE;
const normal = process.env.TODO_HTTP_TEST_SERVER;
const marker = "p1-4168fe50-test-only-stream-cut-gate";

// What the fixture printed: parsed JSON, read by name below.
type Facts = ReturnType<typeof JSON.parse>;

function run(mode: "events-held" | "patches-held" | "rows-order") {
  if (!instrumented || !normal)
    throw new Error("Expected fixture and normal product binaries");
  const home = createScratchDirectory("p1-stream-cut-");
  try {
    const observed = spawnSync(instrumented, [home.path, mode], {
      cwd: home.path,
      env: {
        HOME: home.path,
        USERPROFILE: home.path,
        TMPDIR: home.path,
        PATH: process.env.PATH,
      },
      timeout: 40_000,
      encoding: "utf8",
    });
    expect(observed.error).toBeUndefined();
    expect(observed.signal).toBeNull();
    expect(observed.status, observed.stderr).toBe(0);
    const lines = observed.stdout.trim().split("\n");
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ gateMarker: marker });
    return JSON.parse(lines.at(-1) ?? "{}") as Facts;
  } finally {
    home.remove();
  }
}

const revoked = {
  event: "effect/http-api/stream/failure",
  error: {
    _tag: "Unauthorized",
    message: "revoked",
    exit_code: 3,
    exit_meaning: "not found or auth missing",
  },
};
const missing = {
  event: "effect/http-api/stream/failure",
  error: {
    exit_code: 3,
    exit_meaning: "not found or auth missing",
    code: "not_found",
    message: "Profile not found; choose a Profile from GET /profiles",
  },
};
const rejection = (
  seq: number,
  actor: string,
  action: "authenticate" | "read",
  detail: "revoked" | "profile_deleted",
) => ({
  seq,
  actor,
  profile: "work",
  outcome: "rejected",
  reason: "auth",
  kind: "AuthAttemptRejected",
  action,
  detail,
});
const sessionOf = (facts: Facts) =>
  (facts.credentials as { id: string; kind: string }[]).find(
    ({ kind }) => kind === "session",
  )?.id;

describe.skipIf(!instrumented || !normal)(
  "no frame after a revocation commits, and the Owner stream's cut is audited",
  { timeout: 60_000 },
  () => {
    it("keeps the gate out of the product binary", () => {
      if (!normal) throw new Error("Expected the normal product binary");
      const artifact = readFileSync(normal);
      for (const absent of [
        marker,
        "TODO_STREAM_CUT_FIXTURE",
        "stream-cut-runtime",
      ])
        expect(artifact.includes(absent), absent).toBe(false);
    });

    it("sends a revoked Token's legacy stream no operation prepared before the commit, and audits the Owner's cut", () => {
      const facts = run("events-held");
      const [first, second, third] = facts.taskSeqs as number[];
      expect(facts.taskSeqs).toHaveLength(3);
      expect(facts.cut).toBe(third);
      // The scoped stream was left holding `ready`, one operation and the rest of
      // its page: the Token's own issue row, then the three Task creates.
      expect(facts.scopedBefore).toEqual([
        { event: "ready" },
        {
          event: "operation",
          id: String((first ?? 0) - 1),
          kind: "AuthChanged",
          profile: "work",
        },
      ]);
      // The deletion commits (three Task Deletes, then the tombstone) and the Owner stream is
      // cut: its rows are written before the held Token stream is allowed to move.
      expect(facts.deletedAt).toBe((third ?? 0) + 4);
      const owner = sessionOf(facts);
      expect(owner).toBeDefined();
      expect(facts.rowsBeforeRelease).toEqual([
        rejection(
          facts.deletedAt + 1,
          owner ?? "",
          "authenticate",
          "profile_deleted",
        ),
      ]);
      // Released after the commit, the held page delivers nothing: the Token's stream ends
      // with the failure frame alone, and the cut is audited as revoked.
      expect(facts.scopedAfter).toEqual([revoked]);
      expect(facts.owner).toEqual([
        { event: "ready" },
        ...[(first ?? 0) - 1, first, second, third].map((id, index) => ({
          event: "operation",
          id: String(id),
          kind: index === 0 ? "AuthChanged" : "TaskCreated",
          profile: "work",
        })),
        ...[1, 2, 3].map((back) => ({
          event: "operation",
          id: String(facts.deletedAt - 4 + back),
          kind: "TaskDeleted",
          profile: "work",
        })),
        {
          event: "operation",
          id: String(facts.deletedAt),
          kind: "ProfileDeleted",
          profile: "work",
        },
        missing,
      ]);
      expect(facts.rows).toEqual([
        rejection(
          facts.deletedAt + 1,
          owner ?? "",
          "authenticate",
          "profile_deleted",
        ),
        rejection(
          facts.deletedAt + 2,
          facts.tokenId,
          "authenticate",
          "revoked",
        ),
      ]);
    });

    it("sends a revoked Token's Patch stream no Patch prepared before the commit, and writes no Owner row", () => {
      const facts = run("patches-held");
      const [first, second, third] = facts.taskSeqs as number[];
      // One bootstrap and the first Patch of a page of three; the other two stay prepared.
      expect(facts.scopedBefore).toEqual([
        { event: "bootstrap" },
        { event: "patch", seq: first },
      ]);
      // Released after the revocation commits: the stream ends with no data at all.
      expect(facts.scopedAfter).toEqual([]);
      expect(facts.owner).toEqual([
        { event: "bootstrap" },
        { event: "patch", seq: first },
        { event: "patch", seq: second },
        { event: "patch", seq: third },
        { event: "reset", reason: "scope_changed" },
      ]);
      // The Token's cut is audited as revoked. The Owner's Patch stream is told to Reset, not
      // ended, so it writes no row: candidate 15 has no such feed.
      expect(facts.rows).toEqual([
        rejection(
          facts.deletedAt + 1,
          facts.tokenId,
          "authenticate",
          "revoked",
        ),
      ]);
    });

    it("writes the three rows in candidate 15's order: the Token's cut, the Owner's cut, a later read", () => {
      const facts = run("rows-order");
      const owner = sessionOf(facts);
      expect(owner).toBeDefined();
      expect(facts.scoped.map(({ event }: { event: string }) => event)).toEqual(
        [
          "ready",
          "operation",
          "operation",
          "operation",
          "operation",
          "effect/http-api/stream/failure",
        ],
      );
      expect(facts.scoped.at(-1)).toEqual(revoked);
      expect(
        facts.scoped.every(
          ({ id }: { id?: string }) =>
            id === undefined || Number(id) < facts.deletedAt,
        ),
      ).toBe(true);
      expect(facts.owner.at(-1)).toEqual(missing);
      expect(facts.afterCut).toBe(facts.deletedAt + 2);
      expect(facts.read).toEqual({ status: 401, message: "revoked" });
      expect(facts.rows).toEqual([
        rejection(
          facts.deletedAt + 1,
          facts.tokenId,
          "authenticate",
          "revoked",
        ),
        rejection(
          facts.deletedAt + 2,
          owner ?? "",
          "authenticate",
          "profile_deleted",
        ),
        rejection(facts.deletedAt + 3, facts.tokenId, "read", "revoked"),
      ]);
    });
  },
);
