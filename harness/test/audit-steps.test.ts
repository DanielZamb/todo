import { Database } from "bun:sqlite";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import {
  auditStep,
  authRejections,
  isAuditKind,
  maxWaitMs,
  openAudit,
  waitUntilWindow,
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

it("counts the operations between two positions, and refuses positions out of order", async () => {
  const signal = new AbortController().signal;
  expect(
    await auditStep({}, { kind: "audit-span", from: 14, to: 17 }, signal),
  ).toEqual({ operations: 2 });
  expect(
    await auditStep({}, { kind: "audit-span", from: 7, to: 8 }, signal),
  ).toEqual({ operations: 0 });
  for (const bad of [
    { kind: "audit-span", from: 5, to: 5 },
    { kind: "audit-span", from: 9, to: 4 },
    { kind: "audit-span", from: -1, to: 4 },
    { kind: "audit-span", from: 1.5, to: 4 },
    { kind: "audit-span", from: 1 },
    { kind: "audit-span", from: 1, to: 4, extra: true },
  ])
    await expect(auditStep({}, bad, signal)).rejects.toThrow();
  expect(isAuditKind("audit-span")).toBe(true);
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
          /readonly|locked/iu,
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

it("waits for the start of a minute only when the UTC second is 45 or later", async () => {
  const at = (second: number, millis = 0) =>
    Date.UTC(2026, 10, 22, 4, 30, second, millis);
  expect(waitUntilWindow(at(0))).toBe(0);
  expect(waitUntilWindow(at(44, 999))).toBe(0);
  expect(waitUntilWindow(at(45))).toBe(15_000);
  expect(waitUntilWindow(at(45, 250))).toBe(14_750);
  expect(waitUntilWindow(at(59, 500))).toBe(500);
  expect(maxWaitMs).toBeGreaterThanOrEqual(15_000);

  const signal = new AbortController().signal;
  const waits: number[] = [];
  const evidence: unknown[] = [];
  const clock = (ms: number) => ({
    now: () => ms,
    sleep: async (wait: number) => {
      waits.push(wait);
    },
  });
  const run = (ms: number) =>
    auditStep(
      {},
      { kind: "auth-window" },
      signal,
      (raw) => evidence.push(raw),
      clock(ms),
    );
  expect(await run(at(10))).toEqual({ ready: true });
  expect(await run(at(50))).toEqual({ ready: true });
  expect(waits).toEqual([10_000]);
  expect(evidence).toEqual([
    { kind: "auth-window", second_before: 10, waited_ms: 0 },
    { kind: "auth-window", second_before: 50, waited_ms: 10_000 },
  ]);
  await expect(
    auditStep(
      {},
      { kind: "auth-window", extra: 1 },
      signal,
      undefined,
      clock(at(10)),
    ),
  ).rejects.toThrow();
});
