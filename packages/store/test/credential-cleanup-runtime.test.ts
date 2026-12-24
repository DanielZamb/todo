import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_CREDENTIAL_CLEANUP_FIXTURE;

// The fixture moves its own clock, so nothing here sleeps. It runs under the
// section 5 profile with this test.
it.skipIf(!fixture)(
  "deletes a credential at its expiry, once per pass with one scheduler row, and answers invalid_credential from then on",
  { timeout: 60_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_CREDENTIAL_CLEANUP_FIXTURE");
    const scratch = createScratchDirectory("m66-cleanup-");
    try {
      const observed = spawnSync(fixture, [scratch.path], {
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
      const result = JSON.parse(
        observed.stdout.trim().split("\n").at(-1) ?? "{}",
      );
      // Nothing is due: no deletion, no row and no Writer transaction.
      expect(result.empty).toEqual({
        deleted: 0,
        rows: 0,
        writers: 0,
        next: "2026-11-21T13:00:00.000Z",
      });
      // One millisecond before the expiry the Token still works.
      expect(result.early).toEqual({
        deleted: 0,
        rows: 0,
        writers: 0,
        short: "allowed",
      });
      // At the expiry the retained row answers expired (a revoked one answers
      // revoked). One pass deletes both Tokens, revoked or not, writes one row
      // and takes one Writer transaction. Then neither bearer is known.
      expect(result.boundary).toMatchObject({
        deleted: 2,
        rows: 1,
        writers: 1,
        after: {
          short: "invalid_credential",
        },
      });
      expect(result.boundary).toEqual({
        before: { short: "expired", revoked: "revoked" },
        deleted: 2,
        rows: 1,
        writers: 1,
        after: {
          short: "invalid_credential",
          revoked: "invalid_credential",
          second: "allowed",
          long: "allowed",
          session: "allowed",
        },
        next: "2026-11-21T14:00:00.000Z",
      });
      expect(result.again).toEqual({ deleted: 0, rows: 0, writers: 0 });
      expect(result.second).toEqual({
        deleted: 1,
        rows: 1,
        writers: 1,
        after: "invalid_credential",
      });
      // A Session is deleted like a Token, at exactly its seventh day.
      expect(result.session).toEqual({
        early: { deleted: 0, rows: 0, writers: 0, session: "allowed" },
        before: "expired",
        deleted: 1,
        rows: 1,
        writers: 1,
        after: "invalid_credential",
        long: "allowed",
        next: "2027-02-19T12:00:00.000Z",
      });
      // Expiries are times, not text: ".5Z" sorts before "Z" but is later.
      expect(result.fractional).toEqual({
        queued: "2026-11-28T13:00:00.000Z",
        deleted: 1,
        rows: 1,
        writers: 1,
        earlier: "invalid_credential",
        later: "allowed",
        next: "2026-11-28T13:00:00.500Z",
      });
      // The History holds exactly one scheduler row for each of the four passes.
      const rows = result.rows as { seq: number }[];
      expect(rows.map(({ seq }) => seq)).toEqual(
        [...rows.map(({ seq }) => seq)].sort((a, b) => a - b),
      );
      expect(rows.map(({ seq: _seq, ...row }) => row)).toEqual(
        [
          "2026-11-21T13:00:00.000Z",
          "2026-11-21T14:00:00.000Z",
          "2026-11-28T12:00:00.000Z",
          "2026-11-28T13:00:00.200Z",
        ].map((occurred_at) => ({
          actor: "scheduler",
          profile: null,
          outcome: "committed",
          reason: null,
          event: {
            kind: "AuthChanged",
            entity_version: 1,
            action: "cleanupExpired",
            credential_id: null,
            occurred_at,
          },
        })),
      );
    } finally {
      scratch.remove();
    }
  },
);
