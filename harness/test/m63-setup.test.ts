import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { provisionM63, scenarioExtraTokens } from "../src/m63-setup.ts";
import { withScratch } from "../src/scratch.ts";
import { hasPosixTools } from "./support/platform.ts";

const signal = new AbortController().signal;
type Call = { path: string; method?: string; headers: Headers; body?: string };

function fake(exit = 0, home?: string) {
  const calls: Call[] = [];
  const argv: { argv: readonly string[]; stdin: string | undefined }[] = [];
  const session = {
    async request(path: string, options?: RequestInit) {
      const headers = new Headers(options?.headers);
      calls.push({
        path,
        ...(options?.method !== undefined && { method: options.method }),
        headers,
        ...(typeof options?.body === "string" && { body: options.body }),
      });
      if (path === "/auth/sessions")
        return Response.json({ credential: "OWNER" });
      if (path === "/auth/tokens") {
        const { name } = JSON.parse(options?.body as string) as {
          name: string;
        };
        return Response.json({ credential: `TOKEN-${name}` });
      }
      return Response.json({
        generated_at: "2026-11-22T01:02:03.000Z",
        status: "deleted",
        operation_position: { generation: "initial", seq: 41 },
      });
    },
    async cliBytes(
      args: readonly string[],
      options: { stdin?: string; signal: AbortSignal },
    ) {
      argv.push({ argv: args, stdin: options.stdin });
      if (args[0] === "login" && home) {
        mkdirSync(join(home, ".todo-cli"));
        writeFileSync(
          join(home, ".todo-cli", "session_m63-owner.json"),
          JSON.stringify({ token: "OWNER-FILE" }),
        );
      }
      return {
        exitCode: exit,
        signal: null,
        stdoutBytes: Buffer.from(
          args[0] === "rm"
            ? JSON.stringify({
                dry_run: true,
                generated_at: "2026-11-22T01:02:03.000Z",
                status: "would_purge",
              })
            : "{}",
        ),
        stderrBytes: Buffer.from(exit === 0 ? "" : "refused"),
      };
    },
  };
  return { calls, argv, session: session as never };
}
const options = {
  profile: "m63-a",
  destination: "m63-b",
  passphrase: "fixture passphrase",
  signal,
} as const;

it("creates the second Profile, the Owner Session and the four Tokens in a fixed order on the rewrite", () =>
  withScratch("m63-setup", async (root) => {
    const { calls, argv, session } = fake();
    const m63 = await provisionM63(
      session,
      { ...options, role: "rewrite" },
      { root },
    );
    expect(argv).toEqual([
      {
        argv: ["init", "--profile", "m63-b", "--format", "json"],
        stdin: undefined,
      },
    ]);
    expect(calls.map(({ path }) => path)).toEqual([
      "/auth/sessions",
      "/auth/tokens",
      "/auth/tokens",
      "/auth/tokens",
      "/auth/tokens",
    ]);
    expect(calls[0]?.body).toBe(
      JSON.stringify({ passphrase: "fixture passphrase" }),
    );
    expect(calls.slice(1).map(({ body }) => JSON.parse(body ?? ""))).toEqual([
      { name: "m63-writer", profile: "m63-a", scope: "read-write" },
      { name: "m63-reader", profile: "m63-a", scope: "read-only" },
      { name: "m63-other", profile: "m63-b", scope: "read-write" },
      { name: "m63-unscoped", profile: null, scope: "read-write" },
    ]);
    expect(
      calls.slice(1).map(({ headers }) => headers.get("authorization")),
    ).toEqual(Array(4).fill("Bearer OWNER"));
    expect([...m63.m63.credentials]).toEqual([
      ["owner", "OWNER"],
      ["writer", "TOKEN-m63-writer"],
      ["reader", "TOKEN-m63-reader"],
      ["other", "TOKEN-m63-other"],
      ["unscoped", "TOKEN-m63-unscoped"],
    ]);
    expect(m63.m63.root).toBe(root);
    // The scratch root holds only what the harness made; the rewrite setup wrote no file.
    expect(readdirSync(root).sort()).toEqual(["home", "tmp"]);
    expect(readdirSync(join(root, "home"))).toEqual([]);
  }));

it("purges through the additive POST with the Version the caller read, and drops the operation position", () =>
  withScratch("m63-setup", async (root) => {
    const { calls, session } = fake();
    const { m63 } = await provisionM63(
      session,
      { ...options, role: "rewrite" },
      { root },
    );
    const before = calls.length;
    const reply = await m63.purge({
      mode: "preview",
      alias: "writer",
      profile: "m63-a",
      task: "task/1",
      version: 7,
      signal,
      recordEvidence: undefined,
    });
    expect(reply).toEqual({
      generated_at: "2026-11-22T01:02:03.000Z",
      status: "deleted",
    });
    const post = calls[before] as Call;
    expect(post.path).toBe("/profiles/m63-a/tasks/task%2F1/purge");
    expect(post.method).toBe("POST");
    expect(post.headers.get("authorization")).toBe("Bearer TOKEN-m63-writer");
    expect(JSON.parse(post.body ?? "")).toEqual({
      from_version: 7,
      dry_run: true,
    });
    await m63.purge({
      mode: "apply",
      alias: "owner",
      profile: "m63-a",
      task: "t",
      version: 8,
      signal,
      recordEvidence: undefined,
    });
    expect(JSON.parse((calls.at(-1) as Call).body ?? "")).toEqual({
      from_version: 8,
    });
    await expect(
      m63.purge({
        mode: "apply",
        alias: "nobody",
        profile: "m63-a",
        task: "t",
        version: 1,
        signal,
        recordEvidence: undefined,
      }),
    ).rejects.toThrow('Unknown credential alias "nobody"');
  }));

it("names the Snapshot folder beside each build's database, and beside the root when none is given", () =>
  withScratch("m63-setup", async (root) => {
    const rewrite = await provisionM63(
      fake().session,
      { ...options, role: "rewrite" },
      { root, database: join(root, "home", "t.db") },
    );
    expect(rewrite.m63.snapshots).toBe(join(root, "home", "snapshots"));
    const home = join(root, "home");
    const candidate = await provisionM63(
      fake(0, home).session,
      { ...options, role: "candidate" },
      { root, home, database: join(root, "todo.db") },
    );
    expect(candidate.m63.snapshots).toBe(join(root, "snapshots"));
    const second = join(root, "second");
    mkdirSync(second);
    const bare = await provisionM63(
      fake(0, second).session,
      { ...options, role: "candidate" },
      { root, home: second },
    );
    expect(bare.m63.snapshots).toBe(join(root, "snapshots"));
  }));

it("issues an opt-in unscoped read-only Token after the four, and no Scenario of M6-3 opts in, so its positions do not move", () =>
  withScratch("m63-setup", async (root) => {
    // The default: four Tokens, in this order, and nothing else.
    const plain = fake();
    const first = await provisionM63(
      plain.session,
      { ...options, role: "rewrite" },
      { root, database: join(root, "home", "t.db") },
    );
    expect([...first.m63.credentials.keys()]).toEqual([
      "owner",
      "writer",
      "reader",
      "other",
      "unscoped",
    ]);
    expect(
      plain.calls.filter(({ path }) => path === "/auth/tokens"),
    ).toHaveLength(4);
    // Opting in adds one more, last: unscoped, read only.
    const extra = fake();
    const second = await provisionM63(
      extra.session,
      { ...options, role: "rewrite", extraTokens: ["unscoped-read"] },
      { root, database: join(root, "home", "t2.db") },
    );
    expect([...second.m63.credentials.keys()]).toEqual([
      "owner",
      "writer",
      "reader",
      "other",
      "unscoped",
      "unscoped-read",
    ]);
    const bodies = extra.calls
      .filter(({ path }) => path === "/auth/tokens")
      .map(({ body }) => JSON.parse(body ?? ""));
    expect(bodies).toHaveLength(5);
    expect(bodies[4]).toEqual({
      name: "m63-unscoped-read",
      profile: null,
      scope: "read-only",
    });
    expect(bodies.slice(0, 4)).toEqual(
      plain.calls
        .filter(({ path }) => path === "/auth/tokens")
        .map(({ body }) => JSON.parse(body ?? "")),
    );
    // Only the lookup and the Profile-deletion rules Scenarios opt in; the three M6-3 CLI Scenarios and the HTTP ones do not.
    expect([...scenarioExtraTokens]).toEqual([
      ["http-m65-lookup", ["unscoped-read"]],
      ["http-m65-delete-rules", ["unscoped-read"]],
    ]);
    for (const id of [
      "cli-rm-force",
      "cli-m63-transfer",
      "cli-rm-force-snapshots",
      "http-m63-transfer",
      "http-m63-purge-contract",
    ])
      expect(scenarioExtraTokens.has(id)).toBe(false);
  }));

it("writes the candidate's CLI credentials under its own HOME and purges with rm --force", () =>
  withScratch("m63-setup", async (root) => {
    const home = join(root, "home");
    const { calls, argv, session } = fake(0, home);
    const evidence: Schema.Json[] = [];
    const { m63 } = await provisionM63(
      session,
      { ...options, role: "candidate" },
      { root, home },
    );
    // The Owner is the CLI's own login; no Session is made over HTTP on this build.
    expect(calls.map(({ path }) => path)).toEqual(
      Array(4).fill("/auth/tokens"),
    );
    expect(calls.map(({ headers }) => headers.get("authorization"))).toEqual(
      Array(4).fill("Bearer OWNER-FILE"),
    );
    expect(m63.credentials.get("owner")).toBe("OWNER-FILE");
    const files = readdirSync(join(home, ".todo-cli")).sort();
    expect(files).toEqual([
      "session_m63-other.json",
      "session_m63-owner.json",
      "session_m63-reader.json",
      "session_m63-unscoped.json",
      "session_m63-writer.json",
    ]);
    expect(
      JSON.parse(
        readFileSync(
          join(home, ".todo-cli", "session_m63-writer.json"),
          "utf8",
        ),
      ),
    ).toEqual({ token: "TOKEN-m63-writer" });
    expect(argv.map(({ argv: a }) => a[0])).toEqual(["init", "login"]);
    expect(argv[0]?.stdin).toBeUndefined();
    expect(argv[1]).toEqual({
      argv: [
        "login",
        "--profile",
        "m63-a",
        "--credential-profile",
        "m63-owner",
        "--password-stdin",
        "--format",
        "json",
      ],
      stdin: "fixture passphrase\n",
    });
    const reply = await m63.purge({
      mode: "preview",
      alias: "unscoped",
      profile: "m63-a",
      task: "task-1",
      version: 7,
      signal,
      recordEvidence: (raw) => evidence.push(raw),
    });
    expect(argv.at(-1)?.argv).toEqual([
      "rm",
      "task-1",
      "--force",
      "--dry-run",
      "--profile",
      "m63-a",
      "--credential-profile",
      "m63-unscoped",
      "--expected-version",
      "7",
      "--direct",
      "--format",
      "json",
    ]);
    expect(reply).toEqual({
      dry_run: true,
      generated_at: "2026-11-22T01:02:03.000Z",
      status: "would_purge",
    });
    expect(evidence).toEqual([
      {
        via: "cli",
        exitCode: 0,
        stdout:
          '{"dry_run":true,"generated_at":"2026-11-22T01:02:03.000Z","status":"would_purge"}',
      },
    ]);
    await m63.purge({
      mode: "apply",
      alias: "writer",
      profile: "m63-a",
      task: "task-1",
      version: 7,
      signal,
      recordEvidence: undefined,
    });
    expect(argv.at(-1)?.argv).not.toContain("--dry-run");
  }));

it("stops when the second Profile cannot be created, and a candidate without a HOME cannot be provisioned", () =>
  withScratch("m63-setup", async (root) => {
    await expect(
      provisionM63(fake(2).session, { ...options, role: "rewrite" }, { root }),
    ).rejects.toThrow("Second Profile init exited 2: refused");
    await expect(
      provisionM63(fake().session, { ...options, role: "candidate" }, { root }),
    ).rejects.toThrow("scratch HOME");
    await expect(
      provisionM63(
        fake(0, join(root, "home")).session,
        { ...options, role: "candidate" },
        { root },
      ),
    ).rejects.toThrow("scratch HOME");
  }));

it("gives the rewrite's CLI one private credential file per alias, named by the hash of its credential Profile", () =>
  withScratch("m63-setup", async (root) => {
    const database = join(root, "home", "t.db");
    const { session } = fake();
    await provisionM63(
      session,
      { ...options, role: "rewrite" },
      { root, database },
    );
    const directory = `${database}.credentials`;
    const hash = (name: string) =>
      `session-${createHash("sha256").update(name).digest("hex")}`;
    expect(readdirSync(directory).sort()).toEqual(
      ["owner", "writer", "reader", "other", "unscoped"]
        .map((alias) => hash(`m63-${alias}`))
        .sort(),
    );
    // Windows has no mode bits; the CLI's own session files carry an access list there (ADR-0031).
    const mode = (path: string, bits: number) =>
      hasPosixTools ? statSync(path).mode & 0o777 : bits;
    expect(mode(directory, 0o700)).toBe(0o700);
    expect(readFileSync(join(directory, hash("m63-writer")), "utf8")).toBe(
      "TOKEN-m63-writer",
    );
    expect(readFileSync(join(directory, hash("m63-owner")), "utf8")).toBe(
      "OWNER",
    );
    expect(mode(join(directory, hash("m63-owner")), 0o600)).toBe(0o600);
    // Without a database the setup writes nothing for the rewrite's CLI.
    await withScratch("m63-setup", async (other) => {
      await provisionM63(
        fake().session,
        { ...options, role: "rewrite" },
        { root: other },
      );
      expect(readdirSync(other).sort()).toEqual(["home", "tmp"]);
    });
  }));
