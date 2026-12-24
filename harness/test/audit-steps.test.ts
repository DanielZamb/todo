import { Database } from "bun:sqlite";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import {
  auditStep,
  authRejections,
  isAuditKind,
  openAudit,
} from "../src/audit-steps.ts";
import { withScratch } from "../src/scratch.ts";

// A stand-in for a live build: a WAL database with its writer still open and nothing checkpointed, so
// the rows the step must see are in the `-wal` file and not in the main one.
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
  const refuse = (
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
  return { path, writer, add, refuse };
}

const listing = (path: string) =>
  readdirSync(path.replace(/\/[^/]+$/u, "")).sort();

it("returns the rejected-authorization rows, oldest first, with the credentials labelled by first appearance", async () => {
  await withScratch("audit-rows", async (root) => {
    const { path, writer, add, refuse } = liveDatabase(root);
    add("owner-id", null, { kind: "AuthChanged", action: "setupOwner" });
    refuse("zzz-second-by-name", "m63-a", "read", "profile_scope");
    refuse("aaa-first-by-name", "m63-a", "mutate", "profile_scope");
    add("aaa-first-by-name", "m63-a", { kind: "TaskCreated" });
    refuse("zzz-second-by-name", "m63-a", "mutate", "write_scope");
    refuse("anonymous", null, "authenticate", "invalid_credential");
    refuse("zzz-second-by-name", null, "read", "profile_scope");
    try {
      expect(authRejections(path)).toEqual([
        {
          seq: 2,
          profile: "m63-a",
          action: "read",
          detail: "profile_scope",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-1",
        },
        {
          seq: 3,
          profile: "m63-a",
          action: "mutate",
          detail: "profile_scope",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-2",
        },
        {
          seq: 5,
          profile: "m63-a",
          action: "mutate",
          detail: "write_scope",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-1",
        },
        {
          seq: 6,
          profile: null,
          action: "authenticate",
          detail: "invalid_credential",
          outcome: "rejected",
          reason: "auth",
          actor: "anonymous",
        },
        {
          seq: 7,
          profile: null,
          action: "read",
          detail: "profile_scope",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-1",
        },
      ]);
      expect(authRejections(path, { since: 5 }).map(({ seq }) => seq)).toEqual([
        6, 7,
      ]);
      // The rows are in the WAL: the main file holds nothing a checkpoint-blind reader could count.
      expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);
    } finally {
      writer.close();
    }
  });
});

it("filters by Profile or by none, keeps one label per credential across filters, and leaves positions out when asked", async () => {
  await withScratch("audit-filter", async (root) => {
    const { path, writer, refuse } = liveDatabase(root);
    refuse("first-credential", "m63-a", "read", "profile_scope");
    refuse("second-credential", "m63-b", "mutate", "profile_scope");
    refuse("second-credential", null, "authenticate", "profile_scope");
    refuse("first-credential", "m63-b", "read", "profile_scope");
    try {
      // The label of a credential is the same in every filtered view of the log.
      expect(
        authRejections(path, { profile: "m63-b" }).map(
          ({ seq, action, actor }) => [seq, action, actor],
        ),
      ).toEqual([
        [2, "mutate", "credential-2"],
        [4, "read", "credential-1"],
      ]);
      expect(
        authRejections(path, { unnamed: true }).map(
          ({ seq, profile, actor }) => [seq, profile, actor],
        ),
      ).toEqual([[3, null, "credential-2"]]);
      expect(authRejections(path, { profile: "elsewhere" })).toEqual([]);
      // `bare` leaves the position out, so an earlier arm's extra rows cannot move it.
      expect(
        authRejections(path, { since: 1, bare: true }).map((row) => ({
          ...row,
        })),
      ).toEqual([
        {
          profile: "m63-b",
          action: "mutate",
          detail: "profile_scope",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-2",
        },
        {
          profile: null,
          action: "authenticate",
          detail: "profile_scope",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-2",
        },
        {
          profile: "m63-b",
          action: "read",
          detail: "profile_scope",
          outcome: "rejected",
          reason: "auth",
          actor: "credential-1",
        },
      ]);
      expect(() =>
        authRejections(path, { profile: "m63-a", unnamed: true }),
      ).toThrow("a Profile or none");
      const answer = await auditStep(
        { database: path },
        { kind: "auth-rejections", profile: "m63-a" },
        new AbortController().signal,
      );
      // A Profile filter names the column, so the rows do not carry it.
      expect(answer).toEqual({
        rows: [
          {
            seq: 1,
            action: "read",
            detail: "profile_scope",
            outcome: "rejected",
            reason: "auth",
            actor: "credential-1",
          },
        ],
      });
      // Without a filter the rows are what they were, byte for byte: the column is there, in its place.
      expect(JSON.stringify(authRejections(path).at(0))).toBe(
        '{"seq":1,"profile":"m63-a","action":"read","detail":"profile_scope","outcome":"rejected","reason":"auth","actor":"credential-1"}',
      );
      // `unnamed` names no Profile, so its rows keep the column (null).
      expect(
        authRejections(path, { unnamed: true }).map((row) => row.profile),
      ).toEqual([null]);
      await expect(
        auditStep(
          { database: path },
          { kind: "auth-rejections", profile: "" },
          new AbortController().signal,
        ),
      ).rejects.toThrow();
      await expect(
        auditStep(
          { database: path },
          { kind: "auth-rejections", unnamed: false },
          new AbortController().signal,
        ),
      ).rejects.toThrow();
    } finally {
      writer.close();
    }
  });
});

it("no longer waits for a minute or counts operations: `auth-window` and `audit-span` are no step kinds", async () => {
  // Unit D1 (P1 79f92716) retired the kind with its last Scenario: a build's operation count is its own
  // (the owner, 2026-11-22 12:30), so no step states it. An old Scenario naming the kind is refused as
  // an unknown step, not run.
  const signal = new AbortController().signal;
  expect(isAuditKind("audit-span")).toBe(false);
  expect(isAuditKind("auth-window")).toBe(false);
  for (const old of [
    { kind: "auth-window" },
    { kind: "audit-span", from: 14, to: 17 },
    { kind: "audit-span", from: 7, to: 8 },
    { kind: "audit-span" },
  ])
    await expect(auditStep({}, old, signal)).rejects.toThrow();
});

it("answers through the step kind, with the session's own database and nothing else", async () => {
  await withScratch("audit-step", async (root) => {
    const { path, writer, refuse } = liveDatabase(root);
    refuse("someone", "m63-a", "read", "profile_scope");
    const evidence: unknown[] = [];
    try {
      const signal = new AbortController().signal;
      const answer = await auditStep(
        { database: path },
        { kind: "auth-rejections" },
        signal,
        (raw) => evidence.push(raw),
      );
      // No filter: the column is there.
      expect(answer).toEqual({
        rows: [
          {
            seq: 1,
            profile: "m63-a",
            action: "read",
            detail: "profile_scope",
            outcome: "rejected",
            reason: "auth",
            actor: "credential-1",
          },
        ],
      });
      expect(evidence).toEqual([{ kind: "auth-rejections", rows: 1 }]);
      for (const bad of [
        { kind: "auth-rejections", path },
        { kind: "auth-rejections", since: -1 },
        { kind: "auth-rejections", since: 1.5 },
      ])
        await expect(
          auditStep({ database: path }, bad, signal),
        ).rejects.toThrow();
      await expect(
        auditStep({}, { kind: "auth-rejections" }, signal),
      ).rejects.toThrow();
      expect(() => authRejections("relative/todo.db")).toThrow(
        "absolute, normalized",
      );
      expect(() =>
        authRejections(`${root}/../${root.split("/").at(-1)}/todo.db`),
      ).toThrow("absolute, normalized");
    } finally {
      writer.close();
    }
  });
});

it("changes nothing: the folder's files, and the main file's bytes and mtime, are the same after the read", async () => {
  await withScratch("audit-readonly", async (root) => {
    const { path, writer, refuse } = liveDatabase(root);
    refuse("someone", "m63-a", "read", "profile_scope");
    try {
      const before = {
        files: listing(path),
        bytes: readFileSync(path),
        mtime: statSync(path).mtimeMs,
        wal: statSync(`${path}-wal`).size,
      };
      await new Promise((resolve) => setTimeout(resolve, 20));
      await auditStep(
        { database: path },
        { kind: "auth-rejections" },
        new AbortController().signal,
      );
      expect(listing(path)).toEqual(before.files);
      expect(readFileSync(path).equals(before.bytes)).toBe(true);
      expect(statSync(path).mtimeMs).toBe(before.mtime);
      expect(statSync(`${path}-wal`).size).toBe(before.wal);
      // The connection the step opens refuses a write, so a later query cannot change the file.
      const db = openAudit(path);
      try {
        expect(() =>
          db.run(
            "INSERT INTO op_log(actor, entity_version, event) VALUES ('x', 1, '{}')",
          ),
        ).toThrow(/readonly/iu);
        expect(() => db.run("PRAGMA wal_checkpoint(TRUNCATE)")).toThrow(
          // Windows refuses the checkpoint of a read-only connection as an I/O error.
          /readonly|locked|disk I\/O error/iu,
        );
      } finally {
        db.close();
      }
      expect(isAuditKind("auth-rejections")).toBe(true);
      expect(isAuditKind("snapshot-files")).toBe(false);
    } finally {
      writer.close();
    }
  });
});
