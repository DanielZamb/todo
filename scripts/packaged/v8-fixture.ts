// Recipe for the committed schema-8 database, packages/store/test/fixtures/v8-store.
//
//   bun scripts/packaged/v8-fixture.ts --out <directory> [--root <checkout>]
//
// It extracts the commit that shipped schema 8 (M6-2's merge, ec91035d), builds
// that server, runs it under the section 5 profile on a scratch home and an
// ephemeral port, provisions one Profile, signs in, creates two Tasks and one
// import, stops the server, and copies the database files to <directory>. The
// gate never runs this. It is kept so the fixture's provenance can be checked.
// Every run makes new random keys, so the committed files, not a rerun, are the
// identity: provenance.json records their bytes and SHA-256.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { createScratchDirectory } from "../scratch-directory.ts";
import { renderProfile, sha256 } from "./isolation.ts";
import { childEnvironment } from "./process.ts";

export const SCHEMA_8_COMMIT = "ec91035d1fbf58db73765c325462eaae8543aa54";

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
};
const out = option("--out");
const root = resolve(option("--root") ?? join(import.meta.dirname, "../.."));
if (!out)
  throw new Error("usage: v8-fixture.ts --out <directory> [--root <checkout>]");

const scratch = createScratchDirectory("todo-v8fix-");
const log = (text: string) => console.log(`v8-fixture: ${text}`);

function must(
  command: string,
  commandArgs: string[],
  cwd: string,
  env = process.env,
) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    env,
    encoding: "utf8",
  });
  if (result.status !== 0)
    throw new Error(
      `${command} ${commandArgs.join(" ")} exit ${result.status}: ${result.stderr}`,
    );
  return result.stdout;
}

/** One framed exchange on the provisioning socket: 4-byte big-endian length, then JSON. */
function provision(socketPath: string, request: unknown) {
  return new Promise<{ kind: string }>((resolveReply, reject) => {
    const socket = createConnection(socketPath);
    const body = Buffer.from(JSON.stringify(request));
    const frame = Buffer.alloc(4 + body.length);
    frame.writeUInt32BE(body.length, 0);
    body.copy(frame, 4);
    const parts: Buffer[] = [];
    socket.setTimeout(8000, () =>
      socket.destroy(new Error("provisioning deadline")),
    );
    socket.on("data", (chunk: Buffer) => parts.push(chunk));
    socket.once("error", reject);
    socket.once("end", () => {
      try {
        resolveReply(
          JSON.parse(Buffer.concat(parts).subarray(4).toString("utf8")),
        );
      } catch (error) {
        reject(error);
      }
    });
    socket.end(frame);
  });
}

function files(directory: string, base = directory): string[] {
  return readdirSync(directory)
    .sort()
    .flatMap((name) => {
      const path = join(directory, name);
      return statSync(path).isDirectory()
        ? files(path, base)
        : [relative(base, path)];
    });
}

async function main() {
  const source = join(scratch.path, "src");
  mkdirSync(source);
  const archive = spawnSync(
    "/bin/sh",
    [
      "-c",
      `git -C '${root}' archive ${SCHEMA_8_COMMIT} -- . ':(exclude)design' ':(exclude)docs' | tar -x -C '${source}'`,
    ],
    { encoding: "utf8" },
  );
  if (archive.status !== 0) throw new Error(`archive: ${archive.stderr}`);
  const env = { ...process.env, TMPDIR: scratch.path };
  must(
    "pnpm",
    [
      "install",
      "--frozen-lockfile",
      "--offline",
      "--reporter=silent",
      "--filter",
      "@todo/server...",
    ],
    source,
    env,
  );
  must(
    "pnpm",
    ["--dir", join(source, "apps/server"), "run", "build"],
    source,
    env,
  );
  const server = join(source, ".scratch/bin/todo-server");
  log(`server ${sha256(readFileSync(server))}`);

  const profile = renderProfile(root, scratch.path);
  if (!profile.ok) throw new Error(profile.detail);
  const home = join(scratch.path, "home");
  const data = join(scratch.path, "data");
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(data, { mode: 0o700 });
  const database = join(data, "todo.db");
  const child: ChildProcess = spawn(
    "/usr/bin/sandbox-exec",
    ["-f", profile.path, server],
    {
      cwd: scratch.path,
      env: childEnvironment({
        HOME: home,
        TODO_DB: database,
        TODO_PORT: "0",
        TODO_DIAGNOSTICS_RECORDING: "0",
      }),
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const exited = new Promise<number | null>((done) =>
    child.once("close", (code) => done(code)),
  );
  try {
    const ready = await new Promise<string>((done, reject) => {
      const deadline = setTimeout(
        () => reject(new Error("server did not announce readiness")),
        30000,
      );
      createInterface(child.stdout as NodeJS.ReadableStream).once(
        "line",
        (line) => {
          clearTimeout(deadline);
          done(line);
        },
      );
    });
    const port = (JSON.parse(ready) as { port: number }).port;
    if (port === 4310 || port === 14310) throw new Error(`unsafe port ${port}`);
    log(`ready on ${port}`);
    const passphrase = randomBytes(32).toString("base64url");
    const init = await provision(`${database}.sock`, {
      kind: "init",
      profile: "work",
      passphrase,
    });
    if (init.kind !== "initialized")
      throw new Error(`init: ${JSON.stringify(init)}`);
    const call = async (
      method: string,
      path: string,
      body: unknown,
      credential?: string,
    ) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(credential ? { authorization: `Bearer ${credential}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
      if (response.status !== 200)
        throw new Error(`${method} ${path} ${response.status}`);
      return (await response.json()) as Record<string, string>;
    };
    const { credential } = await call("POST", "/auth/sessions", { passphrase });
    const task = await call(
      "POST",
      "/profiles/work/tasks",
      {
        title: "m64 v8 task",
        description: "M64_V8_PRIVATE_MARKER description",
      },
      credential,
    );
    await call(
      "POST",
      "/profiles/work/tasks",
      { title: "m64 v8 neighbour" },
      credential,
    );
    await call(
      "POST",
      "/profiles/work/import",
      { items: [{ external_id: "m64-v8", title: "imported" }] },
      credential,
    );
    child.kill("SIGTERM");
    if ((await exited) !== 0) throw new Error("server did not stop cleanly");

    mkdirSync(out as string, { recursive: true });
    const names = ["todo.db", "todo.db.owner", "todo.db.cursor-key"];
    for (const name of names)
      copyFileSync(join(data, name), join(out as string, name));
    for (const name of files(join(data, "snapshots"))) {
      const target = join(out as string, "snapshots", name);
      mkdirSync(join(target, ".."), { recursive: true });
      if (!name.endsWith(".json")) {
        copyFileSync(join(data, "snapshots", name), target);
        continue;
      }
      // The server records the absolute path of the snapshot file in its
      // manifest. A tracked file holds no machine path, and the loader replaces
      // this field with the real path on every read, so it becomes relative.
      const manifest = JSON.parse(
        readFileSync(join(data, "snapshots", name), "utf8"),
      ) as {
        id: string;
        path: string;
      };
      manifest.path = `snapshots/${manifest.id}.sqlite`;
      // Biome formats tracked JSON, so the file ends in a newline from the start.
      writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`, {
        mode: 0o600,
      });
    }
    if (existsSync(`${database}-wal`))
      throw new Error("a WAL file survived a clean stop");
    // user_version is the big-endian integer at byte 60 of the database header.
    const version = readFileSync(database).readUInt32BE(60);
    const listing: Record<string, { bytes: number; sha256: string }> = {};
    let total = 0;
    for (const name of files(out as string)) {
      const bytes = readFileSync(join(out as string, name));
      listing[name] = { bytes: bytes.length, sha256: sha256(bytes) };
      total += bytes.length;
    }
    const provenance = {
      commit: SCHEMA_8_COMMIT,
      recipe: "scripts/packaged/v8-fixture.ts",
      userVersion: version,
      task: task.id,
      files: listing,
      totalBytes: total,
    };
    writeFileSync(
      `${out}.provenance.json`,
      `${JSON.stringify(provenance, null, 2)}\n`,
    );
    log(
      `wrote ${out} (${total} bytes, user_version ${version}, task ${task.id})`,
    );
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

try {
  await main();
} finally {
  scratch.remove();
}
