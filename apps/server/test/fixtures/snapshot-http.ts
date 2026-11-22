import { Database } from "bun:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  copyFileSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect } from "@effect/vitest";
import { createScratchDirectory } from "../../../../scripts/scratch-directory.ts";
import { provision } from "./discover-http.ts";
import { caller } from "./packaged-http.ts";
import { launchServer } from "./packaged-process.ts";

export const binary = process.env.TODO_HTTP_TEST_SERVER ?? "";
export const absent = "00000000-0000-4000-8000-000000000000";

export type Http = ReturnType<typeof caller>;
export type Manifest = {
  readonly id: string;
  readonly created_at: string;
  readonly schema_version: number;
  readonly seq: number;
  readonly size: number;
  readonly reason: string;
  readonly sha256: string;
  readonly path: string;
  readonly task_counts: readonly {
    readonly profile: string;
    readonly name: string;
    readonly count: number;
  }[];
};

export const sha = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
export const sqlite = (file: string) =>
  new Database(file, { readonly: true, strict: true });

/** A server on a fresh database with Profiles `work` and `play`. */
export async function snapshotFixture(
  run: (fixture: {
    http: Http;
    home: string;
    database: string;
    snapshots: string;
    passphrase: string;
    owner: string;
    port: number;
    restart: (
      between?: () => void,
    ) => Promise<{ http: Http; port: number; stopped: string }>;
  }) => Promise<void>,
) {
  const home = createScratchDirectory("m64-http-");
  const database = join(home.path, "todo.db");
  let server = launchServer(binary, home.path, { TODO_DB: database });
  try {
    let ready = await server.ready;
    expect(ready.engine.version).toBe("3.54.1");
    let http = caller(ready.port);
    const passphrase = randomBytes(24).toString("base64url");
    await provision(`${database}.sock`, {
      kind: "init",
      profile: "work",
      passphrase,
    });
    await provision(`${database}.sock`, { kind: "init", profile: "play" });
    const owner = await http.login(passphrase);
    await run({
      get http() {
        return http;
      },
      home: home.path,
      database,
      snapshots: join(home.path, "snapshots"),
      passphrase,
      owner,
      get port() {
        return ready.port;
      },
      async restart(between) {
        // `stopped` is what the stopped server wrote to its stderr.
        const { stderr: stopped } = await server.stop();
        between?.();
        server = launchServer(binary, home.path, { TODO_DB: database });
        ready = await server.ready;
        http = caller(ready.port);
        await http.login(passphrase);
        return { http, port: ready.port, stopped };
      },
    });
  } finally {
    try {
      await server.stop();
    } finally {
      home.remove();
    }
  }
}

/**
 * A stored Snapshot written outside the server, as a backup copied back, a
 * crash or a test would leave it: the copy of `from` is changed, then its
 * manifest describes the changed file.
 */
export function plant(
  snapshots: string,
  from: Manifest,
  reason: string,
  change?: (file: string) => void,
  overrides: Partial<Manifest> = {},
) {
  const id = randomUUID();
  const path = join(snapshots, `${id}.sqlite`);
  copyFileSync(from.path, path);
  change?.(path);
  let schema_version = from.schema_version;
  try {
    const copy = new Database(path, { readonly: true, strict: true });
    try {
      schema_version = Number(
        copy.query("PRAGMA user_version").values()[0]?.[0],
      );
    } finally {
      copy.close(true);
    }
  } catch {
    // A file that is not a database keeps the manifest of its source.
  }
  const manifest: Manifest = {
    ...from,
    id,
    reason,
    path,
    size: statSync(path).size,
    sha256: sha(path),
    schema_version,
    ...overrides,
  };
  writeFileSync(
    join(snapshots, `${id}.json`),
    JSON.stringify(manifest, null, 2),
    { mode: 0o600 },
  );
  return manifest;
}

export const manifestFiles = (snapshots: string) =>
  readdirSync(snapshots).filter((name) => name.endsWith(".json"));

/** The text a legacy event stream sends in `ms`. */
export async function streamText(
  port: number,
  profile: string,
  credential: string,
  options: { lastEventId?: number; ms?: number } = {},
) {
  const controller = new AbortController();
  const response = await fetch(
    `http://127.0.0.1:${port}/profiles/${profile}/events`,
    {
      headers: {
        authorization: `Bearer ${credential}`,
        ...(options.lastEventId === undefined
          ? {}
          : { "last-event-id": String(options.lastEventId) }),
      },
      signal: controller.signal,
    },
  );
  expect(response.status).toBe(200);
  let text = "";
  const timer = setTimeout(() => controller.abort(), options.ms ?? 1200);
  try {
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const chunk = await reader?.read();
      if (!chunk || chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  } finally {
    clearTimeout(timer);
  }
  return text;
}

/** The sqlite_schema rows as a sorted set: Restore recreates triggers last. */
export const schemaRows = (file: string) =>
  sqlite(file)
    .query(
      "SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name",
    )
    .all();
