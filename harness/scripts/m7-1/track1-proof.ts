import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as osTmpdir } from "node:os";
import { join, resolve } from "node:path";

export type Track1ProofOptions = {
  readonly cliBin: string;
  readonly serverBin: string;
  readonly outPath?: string;
};

type JsonObject = Record<string, unknown>;

export function parseTrack1ProofArgs(
  argv: readonly string[],
): Track1ProofOptions {
  let cliBin: string | undefined;
  let serverBin: string | undefined;
  let outPath: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--cli") {
      cliBin = argv[++i];
    } else if (arg === "--server") {
      serverBin = argv[++i];
    } else if (arg === "--out") {
      outPath = argv[++i];
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!cliBin || !serverBin) {
    throw new Error(
      "Usage: track1-proof.ts --cli <path/to/todo> --server <path/to/todo-server> [--out <report.json>]",
    );
  }
  return {
    cliBin: resolve(cliBin),
    serverBin: resolve(serverBin),
    ...(outPath !== undefined ? { outPath: resolve(outPath) } : {}),
  };
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertLiveTaskVersionShape(
  task: unknown,
  expectedVersion?: number,
): void {
  if (!isRecord(task)) {
    throw new Error("Expected a Task object in CLI JSON payload.");
  }
  if (typeof task.version !== "number" || !Number.isInteger(task.version)) {
    throw new Error(
      `Expected integer live Task version, received ${JSON.stringify(task.version)}`,
    );
  }
  if ("entity_version" in task) {
    throw new Error("Live Task payload unexpectedly contains entity_version.");
  }
  if ("row_version" in task) {
    throw new Error("Live Task payload unexpectedly contains row_version.");
  }
  if (expectedVersion !== undefined && task.version !== expectedVersion) {
    throw new Error(
      `Expected Task version ${expectedVersion}, received ${task.version}.`,
    );
  }
}

export function assertSchemaHasOnlyLiveVersion(
  schemaDoc: unknown,
  label: string,
): void {
  const serialized = JSON.stringify(schemaDoc);
  if (serialized.includes('"entity_version"')) {
    throw new Error(
      `${label}: CLI live schema unexpectedly advertises entity_version`,
    );
  }
  if (serialized.includes('"row_version"')) {
    throw new Error(
      `${label}: CLI live schema unexpectedly advertises row_version`,
    );
  }
  if (!serialized.includes('"version"')) {
    throw new Error(`${label}: CLI live schema does not advertise version`);
  }
}

function runCliCommand(
  cliBin: string,
  env: NodeJS.ProcessEnv,
  args: readonly string[],
  stdin?: string,
) {
  const res = spawnSync(cliBin, args, {
    env,
    encoding: "utf8",
    ...(stdin !== undefined ? { input: stdin } : {}),
    timeout: 30_000,
  });
  if (res.error) throw res.error;
  return {
    exitCode: res.status ?? -1,
    stdout: res.stdout,
    stderr: res.stderr,
  };
}

export async function runTrack1Proof(options: Track1ProofOptions) {
  const root = mkdtempSync(join(osTmpdir(), "todo-m71-track1-"));
  const home = join(root, "home");
  const tmpdir = join(root, "tmp");
  const dbPath = join(root, "todo.db");
  const badDbPath = join(root, "missing-server", "todo.db");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(tmpdir, { recursive: true, mode: 0o700 });

  const env: NodeJS.ProcessEnv = {
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmpdir,
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    TODO_DB: dbPath,
    TODO_PORT: "0",
    NO_COLOR: "1",
  };

  try {
    const init = runCliCommand(
      options.cliBin,
      env,
      ["init", "--profile", "work", "--password-stdin", "--format", "json"],
      "track1-passphrase-123\n",
    );
    assert.equal(init.exitCode, 0, init.stderr || init.stdout);

    const login = runCliCommand(
      options.cliBin,
      env,
      ["login", "--profile", "work", "--password-stdin", "--format", "json"],
      "track1-passphrase-123\n",
    );
    assert.equal(login.exitCode, 0, login.stderr || login.stdout);

    for (const mode of ["automatic", "direct", "server"] as const) {
      const setMode = runCliCommand(options.cliBin, env, [
        "config",
        "set",
        "write-mode",
        mode,
        "--format",
        "json",
      ]);
      assert.equal(setMode.exitCode, 0);
      const got = runCliCommand(options.cliBin, env, [
        "config",
        "get",
        "write-mode",
        "--format",
        "json",
      ]);
      assert.equal(got.exitCode, 0);
      assert.ok(got.stdout.includes(mode));
    }

    const badMode = runCliCommand(options.cliBin, env, [
      "config",
      "set",
      "write-mode",
      "invalid-mode",
      "--format",
      "json",
    ]);
    assert.equal(badMode.exitCode, 2);

    const directList = runCliCommand(options.cliBin, env, [
      "list",
      "--direct",
      "--format",
      "json",
    ]);
    assert.equal(directList.exitCode, 0);
    assert.ok(directList.stderr.includes("Notice: --direct"));

    const reqServerList = runCliCommand(options.cliBin, env, [
      "list",
      "--require-server",
      "--format",
      "json",
    ]);
    assert.equal(reqServerList.exitCode, 0);
    assert.ok(reqServerList.stderr.includes("Notice: --require-server"));

    const bothFlags = runCliCommand(options.cliBin, env, [
      "list",
      "--direct",
      "--require-server",
      "--format",
      "json",
    ]);
    assert.equal(bothFlags.exitCode, 2);

    const add = runCliCommand(options.cliBin, env, [
      "add",
      "Track 1 Version Task",
      "--format",
      "json",
    ]);
    assert.equal(add.exitCode, 0);
    const addedJson = JSON.parse(add.stdout) as { task: JsonObject };
    assertLiveTaskVersionShape(addedJson.task, 1);
    const taskId = String(addedJson.task.id);

    const edit = runCliCommand(options.cliBin, env, [
      "edit",
      taskId,
      "--title",
      "Track 1 Version Task v2",
      "--expected-version",
      "1",
      "--format",
      "json",
    ]);
    assert.equal(edit.exitCode, 0);
    const editedJson = JSON.parse(edit.stdout) as { task: JsonObject };
    assertLiveTaskVersionShape(editedJson.task, 2);

    const show = runCliCommand(options.cliBin, env, [
      "show",
      taskId,
      "--format",
      "json",
    ]);
    assert.equal(show.exitCode, 0);
    assertLiveTaskVersionShape(
      (JSON.parse(show.stdout) as { task: unknown }).task,
      2,
    );

    const list = runCliCommand(options.cliBin, env, [
      "list",
      "--format",
      "json",
    ]);
    assert.equal(list.exitCode, 0);
    const listJson = JSON.parse(list.stdout) as { tasks: unknown[] };
    for (const item of listJson.tasks) assertLiveTaskVersionShape(item);

    for (const cmd of ["error", "copy", "move", "batch-depend"] as const) {
      const schemaRes = runCliCommand(options.cliBin, env, [
        "schema",
        cmd,
        "--format",
        "json",
      ]);
      assert.equal(schemaRes.exitCode, 0);
      assertSchemaHasOnlyLiveVersion(
        JSON.parse(schemaRes.stdout),
        `schema ${cmd}`,
      );
    }

    const noServerEnv = {
      ...env,
      TODO_DB: badDbPath,
      PATH: join(root, "empty-bin"),
    };
    const missingServer = runCliCommand(options.cliBin, noServerEnv, [
      "list",
      "--format",
      "json",
    ]);
    assert.equal(missingServer.exitCode, 1);
    assert.ok(missingServer.stdout.includes("server_required"));
    assert.ok(!missingServer.stdout.includes("server_unverified"));

    const report = {
      ok: true,
      serverBin: options.serverBin,
      verifiedLiveChecks: [
        "config-write-mode",
        "direct-notice",
        "require-server-notice",
        "routing-conflict-exit-2",
        "live-task-version",
        "schema-task-version",
        "dropped-server-errors",
      ],
    };
    if (options.outPath) {
      writeFileSync(
        options.outPath,
        `${JSON.stringify(report, null, 2)}\n`,
        "utf8",
      );
    }
    return report;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const options = parseTrack1ProofArgs(process.argv.slice(2));
  const report = await runTrack1Proof(options);
  console.log(JSON.stringify(report, null, 2));
}
