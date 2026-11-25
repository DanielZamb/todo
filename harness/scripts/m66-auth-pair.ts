import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Schema } from "effect";
import {
  readCandidate15Health,
  readCandidate15Version,
} from "../src/candidate15-identity.ts";
import { requestCandidate15 } from "../src/candidate15-request.ts";
import { withCleanup } from "../src/cleanup-error.mjs";
import { proveIsolation, sandboxExec } from "../src/isolation.ts";
import { loopbackPort } from "../src/listener.ts";
import {
  type AuthPairRun,
  type AuthStepObservation,
  buildSessionRecordCheck,
  compareAuthPair,
} from "../src/m66-auth-pair-model.ts";
import { PendingOperations } from "../src/pending-operations.ts";
import {
  type GroupEvidence,
  runGroupBytes,
  startGroup,
  stopGroup,
} from "../src/process-group.ts";
import { protectScratch, withScratch } from "../src/scratch.ts";

// M6-6 Part 3 (`P3 2b4926b5`): paired HTTP outcome check between compiled
// candidate 15 (`<c15-bin-dir>`) and compiled rewrite (`<rewrite-bin-dir>`) on:
// - Sub-Group A (`B2`/`B4`): Token issue refusals + positive control
// - Sub-Group B (`B5`): live refusal check order + post-expiry prune (`A6`/`W1`)
// - Sub-Group C (`C1`–`C3`): 7-day Session TTL, non-renewal, independent Session
// Note: Uses ONLY shared c15/rewrite routes (`POST /auth/sessions`,
// `DELETE /auth/session`, `GET/POST /auth/tokens`, `DELETE /auth/tokens/:name`,
// `GET/POST /profiles/:profile/tasks`), never rewrite-only `GET /auth/session`.
// Note: The 3 transient unpruned-expired precedence edges (`revoked > expired`,
// `expired > owner_required`, `expired > profile_scope`) are non-deterministic
// under live cleanup and remain pinned in `apps/server/test/fixtures/authority-lockout-rules.ts`.

const args = process.argv.slice(2);
if (args.length !== 3 || !args[0] || !args[1] || !args[2]) {
  console.error(
    "Usage: m66-auth-pair.ts <c15-bin-dir> <rewrite-bin-dir> <out-dir>",
  );
  process.exit(2);
}

const candidateDir = resolve(args[0]);
const rewriteDir = resolve(args[1]);
const outDir = resolve(args[2]);
mkdirSync(outDir, { recursive: true, mode: 0o700 });

const sha256File = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

function digestsFor(side: "candidate" | "rewrite", dir: string) {
  const cli = join(dir, "todo");
  const server = join(dir, "todo-server");
  const base = { cli: sha256File(cli), server: sha256File(server) };
  if (side === "candidate") return base;
  return { ...base, engine: sha256File(join(dir, "libtodo-sqlite3.dylib")) };
}

const initialDigests = {
  candidate: digestsFor("candidate", candidateDir),
  rewrite: digestsFor("rewrite", rewriteDir),
};

const groups: { pgid: number; remaining: number; unreaped: number }[] = [];
const ports: number[] = [];
const onGroupExit: GroupEvidence = (pgid, remaining, unreaped) => {
  groups.push({ pgid, remaining, unreaped });
  assert.equal(remaining + unreaped, 0);
};

const IssuedSession = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.NonEmptyString,
    created_at: Schema.NonEmptyString,
    expires_at: Schema.NonEmptyString,
    credential: Schema.NonEmptyString,
  }),
);

const IssuedToken = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.NonEmptyString,
    credential: Schema.NonEmptyString,
  }),
);

type StoredSessionRow = {
  readonly id: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly revoked_at: string | null;
};

async function waitForListener(
  side: "candidate" | "rewrite",
  server: ReturnType<typeof startGroup>,
  signal: AbortSignal,
) {
  if (server.pgid === undefined) {
    await server.exited;
    throw new Error(`${side} todo-server did not start`);
  }
  const startup = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
  while (server.running) {
    startup.throwIfAborted();
    const port = loopbackPort(server.pgid);
    if (
      port !== undefined &&
      (side === "candidate" || server.stdout.includes('"state":"ready"'))
    ) {
      assert.ok(port > 0 && port !== 4310 && port !== 14310);
      return { pgid: server.pgid, port };
    }
    await delay(30, undefined, { signal: startup });
  }
  throw new Error(
    `${side} todo-server exited before listening (${server.status}): ${server.stderr}`,
  );
}

async function runSide(
  side: "candidate" | "rewrite",
  binDir: string,
  signal: AbortSignal,
): Promise<AuthPairRun> {
  const passphrase = `m66-auth-pair-${randomUUID()}`;
  const binaries = {
    cli: join(binDir, "todo"),
    server: join(binDir, "todo-server"),
  };

  return withScratch(`m66-auth-${side}`, async (root, env) => {
    const profile = await proveIsolation(root, env, undefined, onGroupExit);
    const database = join(root, "todo.db");
    const serverEnv = { ...env, TODO_DB: database, TODO_PORT: "0" };
    const server = startGroup([sandboxExec, "-f", profile, binaries.server], {
      cwd: root,
      env: serverEnv,
    });
    const pending = new PendingOperations();
    const steps: AuthStepObservation[] = [];

    let ses1Issued!: ReturnType<typeof IssuedSession>;
    let ses2Issued!: ReturnType<typeof IssuedSession>;

    await withCleanup(
      async () => {
        const { port } = await waitForListener(side, server, signal);
        ports.push(port);
        const baseUrl = `http://127.0.0.1:${port}`;
        const cliEnv = {
          ...env,
          TODO_DB: database,
          TODO_SERVER_URL: baseUrl,
        };

        const runCli = (argv: readonly string[], stdin?: string) =>
          runGroupBytes([sandboxExec, "-f", profile, binaries.cli, ...argv], {
            cwd: root,
            env: cliEnv,
            timeoutMs: 15_000,
            signal,
            evidence: onGroupExit,
            ...(stdin !== undefined ? { stdin } : {}),
          });

        const request = async (
          path: string,
          method = "GET",
          bearer?: string,
          json?: unknown,
        ) => {
          const headers = new Headers();
          if (bearer !== undefined)
            headers.set("authorization", `Bearer ${bearer}`);
          if (json !== undefined)
            headers.set("content-type", "application/json");
          const response = await pending.track(
            requestCandidate15({
              root,
              env,
              profile,
              port,
              path,
              options: {
                method,
                headers,
                ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
                signal,
              },
              signal,
              evidence: onGroupExit,
            }),
            () => false,
          );
          const text = await response.text();
          let body: unknown = null;
          if (text.length > 0) {
            try {
              body = JSON.parse(text);
            } catch {
              body = text;
            }
          }
          return { status: response.status, body };
        };

        const health = await requestCandidate15({
          root,
          env,
          profile,
          port,
          path: "/health",
          options: { method: "GET", signal },
          signal,
          evidence: onGroupExit,
        });
        if (side === "candidate") {
          const ver = await runCli(["--version"]);
          const { build } = readCandidate15Version({
            exitCode: ver.exitCode,
            stdout: ver.stdoutBytes.toString("utf8"),
          });
          await readCandidate15Health(health, build);
        } else {
          assert.equal(health.status, 200);
        }

        const initWork = await runCli(
          ["init", "--profile", "work", "--password-stdin", "--format", "json"],
          `${passphrase}\n`,
        );
        assert.equal(
          initWork.exitCode,
          0,
          initWork.stderrBytes.toString("utf8"),
        );

        const initPlay = await runCli([
          "init",
          "--profile",
          "play",
          "--format",
          "json",
        ]);
        assert.equal(
          initPlay.exitCode,
          0,
          initPlay.stderrBytes.toString("utf8"),
        );

        const record = async (
          id: string,
          method: string,
          path: string,
          bearer?: string,
          json?: unknown,
        ) => {
          const reply = await request(path, method, bearer, json);
          steps.push({
            id,
            method,
            path,
            status: reply.status,
            body: reply.body,
          });
          return reply;
        };

        // --- Sub-Group C1/C2: first Session & non-renewal across reads ---
        const s1 = await record(
          "c1-sign-in-first",
          "POST",
          "/auth/sessions",
          undefined,
          {
            passphrase,
          },
        );
        assert.equal(s1.status, 200);
        ses1Issued = IssuedSession(s1.body);
        await delay(150, undefined, { signal });
        await record(
          "c2-read-tokens",
          "GET",
          "/auth/tokens",
          ses1Issued.credential,
        );
        await record(
          "c2-read-tasks",
          "GET",
          "/profiles/work/tasks",
          ses1Issued.credential,
        );

        // --- Sub-Group A (B2/B4): Token issue refusals & positive control ---
        const firstTok = await record(
          "a-issue-first",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          { name: "first", profile: "work", scope: "read-write" },
        );
        assert.equal(firstTok.status, 200);
        const rwWorkCred = IssuedToken(firstTok.body).credential;
        await delay(10, undefined, { signal });

        await record(
          "a-refuse-past-expiry",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          {
            name: "past-token",
            profile: "work",
            scope: "read-only",
            expires_at: new Date(Date.now() - 60_000).toISOString(),
          },
        );
        await record(
          "a-refuse-present-expiry",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          {
            name: "now-token",
            profile: "work",
            scope: "read-only",
            expires_at: new Date().toISOString(),
          },
        );
        await record(
          "a-refuse-unknown-profile",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          {
            name: "absent-profile-token",
            profile: "absent",
            scope: "read-only",
          },
        );
        await record(
          "a-refuse-duplicate-name",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          { name: "first", profile: "work", scope: "read-only" },
        );
        await record(
          "a-refuse-empty-name",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          { name: "", profile: "work", scope: "read-only" },
        );
        await record(
          "a-refuse-overlimit-name",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          { name: "n".repeat(201), profile: "work", scope: "read-only" },
        );

        const futureTok = await record(
          "a-accept-future-expiry",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          {
            name: "ro-work",
            profile: "work",
            scope: "read-only",
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          },
        );
        assert.equal(futureTok.status, 200);
        const roWorkCred = IssuedToken(futureTok.body).credential;
        await delay(10, undefined, { signal });

        // --- Sub-Group B (B5): deterministic live refusal order & post-expiry prune ---
        const revTok = await record(
          "b-issue-revoked",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          { name: "revoked-live", profile: "work", scope: "read-only" },
        );
        assert.equal(revTok.status, 200);
        const revokedCred = IssuedToken(revTok.body).credential;
        await record(
          "b-revoke-token",
          "DELETE",
          "/auth/tokens/revoked-live",
          ses1Issued.credential,
        );

        await record(
          "b-unknown-malformed",
          "GET",
          "/auth/tokens",
          "not-a-credential",
        );
        await record(
          "b-unknown-shape",
          "GET",
          "/auth/tokens",
          `tok_${"0".repeat(64)}`,
        );
        await record(
          "b-revoked-before-owner",
          "GET",
          "/auth/tokens",
          revokedCred,
        );
        await record(
          "b-revoked-before-profile",
          "POST",
          "/profiles/play/tasks",
          revokedCred,
          { title: "revoked" },
        );
        await record("b-owner-required", "GET", "/auth/tokens", rwWorkCred);
        await record(
          "b-profile-before-write-scope",
          "POST",
          "/profiles/play/tasks",
          roWorkCred,
          { title: "wrong-profile" },
        );
        await record(
          "b-write-scope",
          "POST",
          "/profiles/work/tasks",
          roWorkCred,
          { title: "read-only" },
        );

        const shortExpiresAt = Date.now() + 1_500;
        const shortTok = await record(
          "b-issue-short",
          "POST",
          "/auth/tokens",
          ses1Issued.credential,
          {
            name: "short-live",
            profile: "work",
            scope: "read-only",
            expires_at: new Date(shortExpiresAt).toISOString(),
          },
        );
        assert.equal(shortTok.status, 200);
        const shortCred = IssuedToken(shortTok.body).credential;
        await record(
          "b-short-live-read",
          "GET",
          "/profiles/work/tasks",
          shortCred,
        );
        const waitMs = Math.max(200, shortExpiresAt - Date.now() + 1_500);
        await delay(waitMs, undefined, { signal });
        await record(
          "b-short-pruned-profile",
          "GET",
          "/profiles/work/tasks",
          shortCred,
        );
        await record("b-short-pruned-owner", "GET", "/auth/tokens", shortCred);

        // --- Sub-Group C3: independent second Session & sign-out isolation ---
        await delay(50, undefined, { signal });
        const s2 = await record(
          "c3-sign-in-second",
          "POST",
          "/auth/sessions",
          undefined,
          {
            passphrase,
          },
        );
        assert.equal(s2.status, 200);
        ses2Issued = IssuedSession(s2.body);

        await record(
          "c3-sign-out-first",
          "DELETE",
          "/auth/session",
          ses1Issued.credential,
        );
        await record(
          "c3-first-revoked",
          "GET",
          "/auth/tokens",
          ses1Issued.credential,
        );
        await record(
          "c3-second-still-allowed",
          "GET",
          "/auth/tokens",
          ses2Issued.credential,
        );
      },
      () => pending.finish(),
      () => protectScratch(root, () => stopGroup(server.pgid, onGroupExit)),
    );

    // Server is completely stopped above before opening the scratch database read-only.
    // When clean WAL shutdown checkpoints and unlinks both -wal and -shm (rewrite),
    // SQLite refuses plain mode=ro without -shm (SQLITE_CANTOPEN); immutable=1 reads the
    // checkpointed main file without creating sidecars, while retained -wal/-shm (c15)
    // stays on plain mode=ro so any uncheckpointed WAL frames are read.
    const readTarget =
      !existsSync(`${database}-wal`) && !existsSync(`${database}-shm`)
        ? `${pathToFileURL(database).href}?immutable=1`
        : database;
    const db = new Database(readTarget, { readonly: true, strict: true });
    let rows: StoredSessionRow[] = [];
    try {
      rows = db
        .query<StoredSessionRow, [string, string]>(
          `SELECT id, created_at, expires_at, revoked_at
             FROM credentials WHERE id IN (?, ?)`,
        )
        .all(ses1Issued.id, ses2Issued.id);
    } finally {
      db.close(true);
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      side,
      steps,
      sessions: {
        first: buildSessionRecordCheck(
          ses1Issued,
          byId.get(ses1Issued.id) ?? null,
        ),
        second: buildSessionRecordCheck(
          ses2Issued,
          byId.get(ses2Issued.id) ?? null,
        ),
        distinctIds: ses1Issued.id !== ses2Issued.id,
        distinctSecrets: ses1Issued.credential !== ses2Issued.credential,
        secondExpiresLater:
          Date.parse(ses2Issued.expires_at) > Date.parse(ses1Issued.expires_at),
      },
    };
  });
}

const signal = AbortSignal.timeout(120_000);
const candidate = await runSide("candidate", candidateDir, signal);
const rewrite = await runSide("rewrite", rewriteDir, signal);
const comparison = compareAuthPair(candidate, rewrite);

const finalDigests = {
  candidate: digestsFor("candidate", candidateDir),
  rewrite: digestsFor("rewrite", rewriteDir),
};
assert.deepEqual(finalDigests, initialDigests);

const candidateJson = `${JSON.stringify(candidate, null, 2)}\n`;
const rewriteJson = `${JSON.stringify(rewrite, null, 2)}\n`;
const summary = {
  matched: comparison.matched,
  differences: comparison.differences,
  stepCount: comparison.normalizedCandidate.length,
  candidateSessions: candidate.sessions,
  rewriteSessions: rewrite.sessions,
  digests: finalDigests,
  groupsChecked: groups.length,
  portsUsed: ports,
};
const summaryJson = `${JSON.stringify(summary, null, 2)}\n`;

writeFileSync(join(outDir, "candidate.json"), candidateJson, { mode: 0o600 });
writeFileSync(join(outDir, "rewrite.json"), rewriteJson, { mode: 0o600 });
writeFileSync(join(outDir, "summary.json"), summaryJson, { mode: 0o600 });

const shaText = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

console.log(
  JSON.stringify(
    {
      matched: comparison.matched,
      differences: comparison.differences.length,
      steps: comparison.normalizedCandidate.length,
      receipts: {
        candidateSha256: shaText(candidateJson),
        rewriteSha256: shaText(rewriteJson),
        summarySha256: shaText(summaryJson),
      },
    },
    null,
    2,
  ),
);

if (!comparison.matched) process.exit(1);
