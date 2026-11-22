import { Database } from "bun:sqlite";
import { readdirSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import {
  auditKinds,
  auditStep,
  authRejections,
  isAuditKind,
  refusals,
} from "../src/audit-steps.ts";
import { withScratch } from "../src/scratch.ts";

// A stand-in for a live build, as audit-steps.test.ts has it: a WAL database whose writer is still open.
function liveDatabase(root: string) {
  const path = `${root}/todo.db`;
  const writer = new Database(path);
  writer.run("PRAGMA journal_mode = WAL");
  writer.run("PRAGMA wal_autocheckpoint = 0");
  writer.run(`CREATE TABLE op_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, profile TEXT,
    entity_version INTEGER NOT NULL, event TEXT NOT NULL,
    from_version INTEGER, to_version INTEGER, outcome TEXT, reason TEXT)`);
  const add = (
    actor: string,
    profile: string | null,
    event: Record<string, unknown>,
    outcome = "committed",
    reason: string | null = null,
  ) =>
    writer
      .query(
        "INSERT INTO op_log(actor, profile, entity_version, event, outcome, reason) VALUES (?, ?, 1, ?, ?, ?)",
      )
      .run(
        actor,
        profile,
        JSON.stringify({ entity_version: 1, ...event }),
        outcome,
        reason,
      );
  const authRefused = (
    actor: string,
    profile: string | null,
    action: string,
    detail: string,
  ) =>
    add(
      actor,
      profile,
      { kind: "AuthAttemptRejected", code: "auth", detail, action },
      "rejected",
      "auth",
    );
  const deletionRefused = (
    actor: string,
    profile: string,
    code: string,
    count: number,
  ) =>
    add(
      actor,
      profile,
      {
        kind: "ProfileDeletionRejected",
        occurred_at: "2026-11-22T10:00:00.000Z",
        code,
        visible_task_count: count,
      },
      "rejected",
      code,
    );
  return { path, writer, add, authRefused, deletionRefused };
}

const listing = (path: string) =>
  readdirSync(path.replace(/\/[^/]+$/u, "")).sort();

function populated(root: string) {
  const db = liveDatabase(root);
  db.add("owner-id", null, { kind: "AuthChanged", action: "setupOwner" });
  db.authRefused("token-a", "m63-b", "deleteProfile", "owner_required");
  db.deletionRefused("owner-session", "m63-b", "profile_not_empty", 2);
  db.add("owner-session", "m63-b", { kind: "TaskCreated" });
  db.deletionRefused("owner-session", "m63-a", "profile_not_empty", 1);
  db.deletionRefused("second-owner-session", "m63-a", "last_profile", 1);
  db.authRefused("anonymous", "m63-b", "deleteProfile", "invalid_credential");
  return db;
}

it("returns the refusal rows of the requested kind, oldest first, with their own fields and no time", async () => {
  await withScratch("audit-refusals", async (root) => {
    const { path, writer } = populated(root);
    try {
      expect(refusals(path, ["ProfileDeletionRejected"])).toEqual([
        {
          seq: 3,
          profile: "m63-b",
          kind: "ProfileDeletionRejected",
          entity_version: 1,
          outcome: "rejected",
          reason: "profile_not_empty",
          actor: "credential-1",
          code: "profile_not_empty",
          visible_task_count: 2,
        },
        {
          seq: 5,
          profile: "m63-a",
          kind: "ProfileDeletionRejected",
          entity_version: 1,
          outcome: "rejected",
          reason: "profile_not_empty",
          actor: "credential-1",
          code: "profile_not_empty",
          visible_task_count: 1,
        },
        {
          seq: 6,
          profile: "m63-a",
          kind: "ProfileDeletionRejected",
          entity_version: 1,
          outcome: "rejected",
          reason: "last_profile",
          actor: "credential-2",
          code: "last_profile",
          visible_task_count: 1,
        },
      ]);
    } finally {
      writer.close();
    }
  });
});

it("filters by position and Profile, and leaves the position out of a bare read", async () => {
  await withScratch("audit-refusals-filter", async (root) => {
    const { path, writer } = populated(root);
    try {
      expect(
        refusals(path, ["ProfileDeletionRejected"], { since: 3 }).map(
          ({ seq }) => seq,
        ),
      ).toEqual([5, 6]);
      // A Profile filter names the column, so the rows leave it out; the labels still count over every row.
      const own = refusals(path, ["ProfileDeletionRejected"], {
        profile: "m63-a",
      });
      expect(own.map((row) => [row.seq, row.actor, row.code])).toEqual([
        [5, "credential-1", "profile_not_empty"],
        [6, "credential-2", "last_profile"],
      ]);
      expect(own.some((row) => "profile" in row)).toBe(false);
      const bare = refusals(path, ["ProfileDeletionRejected"], {
        bare: true,
        profile: "m63-b",
      });
      expect(bare).toEqual([
        {
          kind: "ProfileDeletionRejected",
          entity_version: 1,
          outcome: "rejected",
          reason: "profile_not_empty",
          actor: "credential-1",
          code: "profile_not_empty",
          visible_task_count: 2,
        },
      ]);
    } finally {
      writer.close();
    }
  });
});

it("leaves auth-rejections exactly as it was: the authorization rows alone, whatever else the log holds", async () => {
  await withScratch("audit-refusals-default", async (root) => {
    const { path, writer } = populated(root);
    try {
      // The deletion refusals share the log and the Profile columns, and never enter the default read.
      expect(authRejections(path)).toEqual([
        {
          seq: 2,
          profile: "m63-b",
          action: "deleteProfile",
          detail: "owner_required",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-1",
        },
        {
          seq: 7,
          profile: "m63-b",
          action: "deleteProfile",
          detail: "invalid_credential",
          outcome: "rejected",
          reason: "auth",
          actor: "anonymous",
        },
      ]);
      expect(
        await auditStep(
          { database: path },
          { kind: "auth-rejections" },
          new AbortController().signal,
        ),
      ).toEqual({ rows: authRejections(path) });
      // And the new kind reads no authorization row.
      expect(
        refusals(path, ["ProfileDeletionRejected"]).some(
          (row) => row.kind !== "ProfileDeletionRejected",
        ),
      ).toBe(false);
    } finally {
      writer.close();
    }
  });
});

it("keeps every field the event stored, a field the other build lacks included, and drops only its time", async () => {
  await withScratch("audit-refusals-fields", async (root) => {
    const { path, writer, add } = liveDatabase(root);
    add(
      "owner-session",
      "m63-b",
      {
        kind: "ProfileDeletionRejected",
        occurred_at: "2026-11-22T10:00:00.000Z",
        code: "last_profile",
        visible_task_count: 3,
        extra: "x",
      },
      "rejected",
      "last_profile",
    );
    try {
      expect(refusals(path, ["ProfileDeletionRejected"])).toEqual([
        {
          seq: 1,
          profile: "m63-b",
          kind: "ProfileDeletionRejected",
          entity_version: 1,
          outcome: "rejected",
          reason: "last_profile",
          actor: "credential-1",
          code: "last_profile",
          visible_task_count: 3,
          extra: "x",
        },
      ]);
      expect(
        "occurred_at" in (refusals(path, ["ProfileDeletionRejected"])[0] ?? {}),
      ).toBe(false);
    } finally {
      writer.close();
    }
  });
  // An event that lacks a field its kind must carry is refused, not shown with the field missing.
  await withScratch("audit-refusals-missing", async (root) => {
    const { path, writer, add } = liveDatabase(root);
    add(
      "owner-session",
      "m63-b",
      { kind: "ProfileDeletionRejected", code: "last_profile" },
      "rejected",
      "last_profile",
    );
    try {
      expect(() => refusals(path, ["ProfileDeletionRejected"])).toThrow();
    } finally {
      writer.close();
    }
  });
});

it("refuses an event whose field is named like a column of its row, instead of letting the column overwrite it", async () => {
  for (const column of ["seq", "profile", "outcome", "reason", "actor"])
    await withScratch(`audit-refusals-collision-${column}`, async (root) => {
      const { path, writer, add } = liveDatabase(root);
      add(
        "owner-session",
        "m63-b",
        {
          kind: "ProfileDeletionRejected",
          code: "last_profile",
          visible_task_count: 1,
          [column]: "from the event",
        },
        "rejected",
        "last_profile",
      );
      try {
        expect(() => refusals(path, ["ProfileDeletionRejected"])).toThrow(
          `named like a column of its row: ${column}`,
        );
      } finally {
        writer.close();
      }
    });
});

it("runs as a step, opens the file for reading only and refuses anything outside the closed set", async () => {
  await withScratch("audit-refusals-step", async (root) => {
    const { path, writer } = populated(root);
    const signal = new AbortController().signal;
    const before = listing(path);
    const evidence: unknown[] = [];
    try {
      const answered = await auditStep(
        { database: path },
        { kind: "rejections", kinds: ["ProfileDeletionRejected"], bare: true },
        signal,
        (raw) => evidence.push(raw),
      );
      expect(
        (answered as { rows: { code: string }[] }).rows.map(({ code }) => code),
      ).toEqual(["profile_not_empty", "profile_not_empty", "last_profile"]);
      expect(evidence).toEqual([{ kind: "rejections", rows: 3 }]);
      expect(listing(path)).toEqual(before);
      for (const input of [
        { kind: "rejections" },
        { kind: "rejections", kinds: [] },
        { kind: "rejections", kinds: ["AuthAttemptRejected"] },
        { kind: "rejections", kinds: ["TaskDeleted"] },
        {
          kind: "rejections",
          kinds: ["ProfileDeletionRejected"],
          unnamed: true,
        },
        { kind: "rejections", kinds: ["ProfileDeletionRejected"], extra: 1 },
        { kind: "rejections", kinds: ["ProfileDeletionRejected"], since: -1 },
      ])
        await expect(
          auditStep({ database: path }, input, signal),
        ).rejects.toThrow();
      await expect(
        auditStep(
          { database: "relative.db" },
          { kind: "rejections", kinds: ["ProfileDeletionRejected"] },
          signal,
        ),
      ).rejects.toThrow("absolute");
    } finally {
      writer.close();
    }
  });
  expect(isAuditKind("rejections")).toBe(true);
  expect([...auditKinds]).toEqual([
    "auth-rejections",
    "auth-window",
    "audit-span",
    "rejections",
  ]);
});
