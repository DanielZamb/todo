import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_DIAGNOSTIC_READS_FIXTURE;

// The Diagnostics reads of M6-8a against a real Store and its real schema, and
// the Store's credentialUsed listener. The fixture moves its own clock, so
// nothing here sleeps. It runs under the section 5 profile with this test.
it.skipIf(!fixture)(
  "reads what Diagnostics shows from the real schema, and tells the credentialUsed listener once per allowed authentication",
  { timeout: 60_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_DIAGNOSTIC_READS_FIXTURE");
    const scratch = createScratchDirectory("m68-reads-");
    try {
      const observed = spawnSync(fixture, [scratch.path], {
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
      const result = JSON.parse(
        observed.stdout.trim().split("\n").at(-1) ?? "{}",
      );
      const start = Date.parse("2026-11-21T12:00:00.000Z");

      // The listener. The Session is told once for each Token issued and for the
      // revoke, in a write lease, at the time of the request.
      expect(result.afterSetup).toEqual(
        Array.from({ length: 5 }, () => ["session", start]),
      );
      // A live Token is told, in a read lease; a revoked one, and Tokens at and
      // after their expiry, are refused and never told.
      expect(result.live.answer).toBe("allowed");
      expect(result.live.uses.length).toBeGreaterThanOrEqual(1);
      for (const use of result.live.uses) expect(use).toEqual(["live", start]);
      expect(result.revoked).toEqual({ answer: "revoked", uses: [] });
      expect(result.edge).toEqual({ answer: "expired", uses: [] });
      expect(result.soon).toEqual({ answer: "expired", uses: [] });
      // A listener that throws changes no answer.
      expect(result.throwingListener).toEqual({
        token: "live",
        answer: "allowed",
      });

      // The credentials in force: a revoked Token never; a Token out from its
      // own expiry; a Session has no name and sorts first.
      expect(result.credentials).toEqual({
        atStart: {
          names: ["session", "edge", "live", "soon"],
          kinds: ["session", "token", "token", "token"],
          total: 4,
        },
        beforeEdge: {
          names: ["session", "edge", "live"],
          kinds: ["session", "token", "token"],
          total: 3,
        },
        atEdge: {
          names: ["session", "live"],
          kinds: ["session", "token"],
          total: 2,
        },
        limited: {
          names: ["session", "edge"],
          kinds: ["session", "token"],
          total: 4,
        },
      });

      // Three open Tasks wait for a reminder (one is in another Profile; a done
      // Task and a deleted one do not wait). A pass at 45 minutes fires two; the
      // last one fired is the newest row.
      expect(result.pendingBefore).toEqual({ pending: 3, last: null });
      expect(result.run).toEqual({ woken: 0, reminders: 2 });
      expect(result.fired).toHaveLength(2);
      expect(
        result.fired.map(({ profile }: { profile: string }) => profile),
      ).toEqual(["work", "other"]);
      expect(result.pendingAfter).toEqual({
        pending: 1,
        last: {
          seq: result.fired[1].seq,
          profile: "other",
          time: new Date(start + 45 * 60_000).toISOString(),
        },
      });

      // The tables, the entities per Profile and the Attachments.
      expect(result.tables.sorted).toBe(true);
      expect(result.tables.byName).toMatchObject({
        credentials: 5,
        profiles: 2,
        projects: 0,
        purged_tasks: 0,
        series: 0,
        tags: 0,
        tasks: 6,
        op_log: result.operations.counts.total,
      });
      expect(result.tables.byName.sqlite_sequence).toBeGreaterThanOrEqual(1);
      expect(result.entities).toEqual({
        profiles: [
          {
            profile: "other",
            tasks: 1,
            projects: 0,
            tags: 0,
            series: 0,
            occurrences: 0,
          },
          {
            profile: "work",
            tasks: 5,
            projects: 0,
            tags: 0,
            series: 0,
            occurrences: 0,
          },
        ],
        omitted: 0,
      });
      expect(result.attachmentFacts).toEqual({
        attachments: 0,
        external_id_tasks: 0,
      });
      expect(
        result.profiles.active.map(({ id }: { id: string }) => id).sort(),
      ).toEqual(["other", "work"]);
      expect(result.profiles).toMatchObject({
        deleted: [],
        omittedActive: 0,
        omittedDeleted: 0,
      });

      // The operations.
      const { counts } = result.operations;
      expect(counts.committed + counts.rejected).toBe(counts.total);
      expect(counts.total).toBeGreaterThan(10);
      expect(result.operations.newestIsMarker).toBe(true);
      // The two reminders happened at 45 minutes, the two refused Tokens (edge
      // and soon, an hour in) were audited at that moment, and everything else
      // happened at the start.
      expect(result.operations.sinceReminders).toBe(4);
      expect(result.operations.sinceAudit).toBe(2);
      expect(result.operations.sinceAll).toBeGreaterThan(
        result.operations.sinceReminders,
      );
      expect(result.operations.sinceAll).toBeLessThanOrEqual(counts.total);
      expect(result.operations.recent).toEqual([
        {
          type: "ReminderFired",
          profile: "other",
          outcome: "committed",
          time: new Date(start + 45 * 60_000).toISOString(),
        },
        {
          type: "ReminderFired",
          profile: "work",
          outcome: "committed",
          time: new Date(start + 45 * 60_000).toISOString(),
        },
        {
          type: "TaskCreated",
          profile: "other",
          outcome: "committed",
          time: new Date(start).toISOString(),
        },
      ]);
      expect(result.operations.recentAll).toBe(Math.min(counts.total, 100));

      // The sizes: the Attachment folder is the one beside the database, and a
      // 100-byte file under it is counted.
      expect(result.bytes.root).toBe("attachments");
      expect(result.bytes.databasePositive).toBe(true);
      expect(result.bytes.walNumber).toBe(true);
      expect(
        result.bytes.attachmentsAfter - result.bytes.attachmentsBefore,
      ).toBe(100);
      // No Purge failed, so the Purged-id journal is not pending.
      expect(result.journalPending).toBe(false);
    } finally {
      scratch.remove();
    }
  },
);
