import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { verifyGroup } from "../../../../harness/src/cli/owned-groups.ts";
import {
  proveIsolation,
  sandboxExec,
} from "../../../../harness/src/isolation.ts";
import { runGroup, stopGroup } from "../../../../harness/src/process-group.ts";
import { withScratch } from "../../../../harness/src/scratch.ts";
import { readOpenApiOperationCount } from "./openapi-operations.ts";

const bin = resolve(process.argv[2] ?? ".scratch/bin");
const cli = process.argv[3] ? resolve(process.argv[3]) : join(bin, "todo");
const server = join(bin, "todo-server");
const legacyFixture = join(bin, "m41-legacy");
const node = Bun.which("node");
assert(node);
const client = join(import.meta.dirname, "socket-client.ts");
const openapi = resolve(
  import.meta.dirname,
  "../../../../packages/contract/openapi.json",
);
const digest = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

function inspect(command: string, args: string[]) {
  return execFileSync(command, args, {
    timeout: 3000,
    encoding: "utf8",
  }).trim();
}

function databaseOwners(database: string, executable: string) {
  const pids = inspect("/usr/sbin/lsof", ["-t", database])
    .split("\n")
    .map(Number);
  assert.equal(pids.length, 1);
  const owner = inspect("/bin/ps", [
    "-p",
    pids.join(","),
    "-o",
    "pid=,pgid=,comm=",
  ]).match(/^(\d+)\s+(\d+)\s+(.*)$/u);
  assert(owner);
  assert.equal(owner[3], executable);
  assert.equal(Number(owner[1]), Number(owner[2]));
  return Number(owner[1]);
}

async function stopOwned(database: string, group: number) {
  await stopGroup(group, evidence, (pgid) => {
    const rows = inspect("/bin/ps", ["-ax", "-o", "pid=,pgid="])
      .split("\n")
      .map((line) => line.trim().split(/\s+/u).map(Number));
    const members = rows
      .filter(([, group]) => group === pgid)
      .map(([pid]) => Number(pid));
    const own = rows.find(([pid]) => pid === process.pid)?.[1];
    assert(own);
    if (members.length === 0) return false;
    const serverPid = databaseOwners(database, server);
    return verifyGroup(pgid, own, members, new Set([serverPid]));
  });
}

function evidence(pgid: number, remaining: number, unreaped: number) {
  assert.equal(remaining + unreaped, 0);
  console.log(JSON.stringify({ pgid, remaining, unreaped }));
}

console.log(JSON.stringify({ cli: digest(cli), server: digest(server) }));
const root = await withScratch("m41", async (root, env) => {
  const profile = await proveIsolation(root, env, console.log, evidence);
  const database = join(env.HOME, ".todo", "a.db");
  const owned: { database: string; pid: number }[] = [];
  const adopt = (database: string) => {
    const pid = databaseOwners(database, server);
    owned.push({ database, pid });
    return pid;
  };
  const invoke = async (
    db: string,
    args: string[],
    stdin?: string,
    binary = cli,
  ) => {
    let cliPgid: number | undefined;
    const result = await runGroup(
      [sandboxExec, "-f", profile, binary, ...args],
      {
        cwd: root,
        env: { ...env, TODO_DB: db, TODO_PORT: "0" },
        ...(stdin !== undefined && { stdin }),
        timeoutMs: 10_000,
        evidence(group, remaining, unreaped) {
          cliPgid = group;
          evidence(group, remaining, unreaped);
        },
      },
    );
    assert(cliPgid);
    return { ...result, cliPgid };
  };
  const probe = async (
    database: string,
    other: string[] = [],
    stdin?: string,
  ) => {
    const result = await runGroup(
      [
        sandboxExec,
        "-f",
        profile,
        node,
        "--experimental-strip-types",
        client,
        database,
        ...other,
      ],
      { cwd: root, env, timeoutMs: 10_000, evidence, ...(stdin && { stdin }) },
    );
    assert.equal(result.exitCode, 0, result.stderr);
    return result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  };
  const endpoint = async (database: string) => (await probe(database))[0];

  const launch = async (database: string, name: string, route?: string) => {
    const args = [
      "init",
      "--profile",
      name,
      "--format",
      "json",
      "--password-stdin",
    ];
    if (route) args.push(route);
    const result = await invoke(
      database,
      args,
      `scratch launch fixture ${name}\n`,
    );
    if (existsSync(database)) {
      adopt(database);
    }
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.status, "initialized");
    return { result, endpoint: await endpoint(database) };
  };

  try {
    assert.equal(existsSync(database), false);
    if (process.argv[3]) {
      const cold = await launch(database, "cold-probe");
      const warm = await invoke(database, [
        "init",
        "--profile",
        "cold-probe",
        "--format=json",
      ]);
      assert.equal(warm.exitCode, 0);
      const samples = (stderr: string) =>
        stderr
          .split("\n")
          .filter((line) => line.startsWith("M4-1 span "))
          .map((line) => JSON.parse(line.slice("M4-1 span ".length)));
      const coldSpans = samples(cold.result.stderr);
      const warmSpans = samples(warm.stderr);
      assert.equal(
        coldSpans.filter(({ span }) => span.stage === "server_start").length,
        1,
      );
      assert.equal(
        warmSpans.filter(({ span }) => span.stage === "server_start").length,
        0,
      );
      for (const trace of [coldSpans, warmSpans]) {
        for (const stage of [
          "command",
          "stdout",
          "ipc",
          "response_handoff",
          "body_completion",
          "decode",
        ]) {
          assert(
            trace.some(
              (entry) =>
                entry.span.stage === stage &&
                entry.span.outcome === "completed",
            ),
            stage,
          );
        }
        assert.equal(
          new Set(trace.map((entry) => entry.trace.trace_id)).size,
          1,
        );
      }
      assert.deepEqual(await endpoint(database), cold.endpoint);
      console.log(
        JSON.stringify({
          testSubscriber: true,
          coldSpans,
          warmSpans,
          endpoint: cold.endpoint,
        }),
      );
      return root;
    }
    const refused = async (
      db: string,
      args: string[],
      expected: [number, string, string],
      stdin?: string,
      binary?: string,
    ) => {
      const result = await invoke(
        db,
        ["init", "--format=json", ...args],
        stdin,
        binary,
      );
      const [exit, code, message] = expected;
      assert.equal(result.exitCode, exit, result.stdout);
      const value = JSON.parse(result.stdout);
      assert.deepEqual([value.exit_code, value.code, value.message], expected);
      assert.equal("operation_position" in value, false);
      assert(!result.stderr.includes("visible in shell history"));
      console.log(JSON.stringify({ intentional: true, exit, code, message }));
    };
    await refused(
      database,
      ["--direct=true", "--require-server"],
      [
        2,
        "invalid_args",
        "--direct and --require-server are mutually exclusive",
      ],
    );
    await refused(
      database,
      ["--profile=", "--password-stdin"],
      [2, "invalid_args", "--profile must name a Profile"],
    );
    await refused(
      "relative.db",
      [],
      [2, "invalid_args", "TODO_DB must be absolute"],
    );
    await refused(
      database,
      ["--password", "inert", "--password-stdin"],
      [2, "invalid_args", "use either --password or --password-stdin"],
    );
    await refused(
      database,
      ["--password-stdin"],
      [2, "invalid_args", "no password provided on stdin"],
      "\nignored",
    );
    assert.equal(existsSync(database), false);
    const alone = join(root, "todoonly");
    copyFileSync(cli, alone);
    await refused(
      database,
      [],
      [1, "server_required", "Could not start the Todo server."],
      undefined,
      alone,
    );
    assert.equal(existsSync(database), false);
    const first = await launch(database, "first");
    const version = await invoke(database, ["--version"]);
    assert.equal(version.exitCode, 0);
    assert.equal(
      version.stdout,
      `todo 0.1.0 build=${first.endpoint.build} contract=${first.endpoint.health.contract}\n`,
    );
    assert.equal(version.stderr, "");
    const expectedOperations = readOpenApiOperationCount(openapi);
    const published = (
      await probe(database, [
        "contract",
        String(expectedOperations),
        digest(openapi),
        first.endpoint.health.contract,
      ])
    )[1];
    assert.deepEqual(published, {
      operations: expectedOperations,
      fingerprint: first.endpoint.health.contract,
      documentDigest: digest(openapi),
    });
    const manual = await invoke(database, ["man", "init", "--format=json"]);
    assert.equal(manual.exitCode, 0);
    assert.match(JSON.parse(manual.stdout).text, /^# todo man init\n/u);
    const schema = await invoke(database, ["schema", "init"]);
    assert.equal(schema.exitCode, 0);
    assert.equal(
      JSON.parse(schema.stdout).$schema,
      "https://json-schema.org/draft/2020-12/schema",
    );
    assert(JSON.parse(schema.stdout).properties.operation_position);
    console.log(
      JSON.stringify({
        version: version.stdout.trim(),
        openapi: published,
        man: "init",
        schema: "init",
      }),
    );
    assert.deepEqual(Object.keys(JSON.parse(first.result.stdout)), [
      "generated_at",
      "status",
      "operation_position",
    ]);
    assert.deepEqual(JSON.parse(first.result.stdout).operation_position, {
      generation: "initial",
      seq: 1,
    });
    const firstPid = owned[0]?.pid;
    assert(firstPid);
    const second = await invoke(database, [
      "init",
      "--profile",
      "later",
      "--direct",
      "--format=json",
    ]);
    assert.equal(second.exitCode, 0, JSON.stringify(second));
    assert.equal(JSON.parse(second.stdout).status, "initialized");
    assert.equal("operation_position" in JSON.parse(second.stdout), false);
    assert.equal(
      second.stderr,
      "Notice: --direct is retained for compatibility. This command uses the Todo server.\n",
    );
    assert.deepEqual(await endpoint(database), first.endpoint);
    assert.equal(databaseOwners(database, server), firstPid);

    for (const writeMode of ["direct", "automatic", "server"]) {
      const changed = await invoke(database, [
        "config",
        "set",
        "write-mode",
        writeMode,
      ]);
      assert.deepEqual(
        [changed.exitCode, changed.stdout, changed.stderr],
        [0, "ok\n", ""],
      );
      const get = await invoke(database, [
        "config",
        "get",
        "write-mode",
        "--format=table",
      ]);
      assert.deepEqual(
        [get.exitCode, get.stdout, get.stderr],
        [0, `${writeMode}\n`, ""],
      );
      const show = await invoke(database, ["config", "show", "--format=json"]);
      assert.equal(show.exitCode, 0);
      assert.deepEqual(JSON.parse(show.stdout).config, {
        db_path: null,
        write_mode: writeMode,
      });
    }
    const invalidMode = await invoke(database, [
      "config",
      "set",
      "write-mode",
      "invalid",
      "--format=json",
    ]);
    assert.equal(invalidMode.exitCode, 2);
    assert.equal(
      JSON.parse(invalidMode.stdout).message,
      "write-mode must be automatic, direct or server",
    );
    assert.equal(
      (await invoke(database, ["config", "get", "write-mode"])).stdout,
      "server\n",
    );

    const separate = join(dirname(database), "b.db");
    const other = await launch(separate, "second-store", "--require-server");
    assert.equal(
      other.result.stderr,
      "Notice: --require-server is retained for compatibility. This command uses the Todo server.\n",
    );
    assert.notEqual(first.endpoint.port, other.endpoint.port);
    assert.notEqual(firstPid, owned[1]?.pid);
    assert.equal(statSync(dirname(database)).mode & 0o777, 0o700);
    for (const db of [database, separate])
      assert.equal(statSync(`${db}.sock`).mode & 0o777, 0o600);
    assert.deepEqual(
      (
        await probe(
          database,
          ["profiles", "first", "second-store"],
          "scratch launch fixture first",
        )
      )[1],
      { signIn: 200, profiles: [200, 404] },
    );
    assert.deepEqual(
      (
        await probe(
          separate,
          ["profiles", "second-store", "first"],
          "scratch launch fixture second-store",
        )
      )[1],
      { signIn: 200, profiles: [200, 404] },
    );
    await refused(
      database,
      ["--password-stdin", "--profile", "first"],
      [3, "auth_required", "invalid or expired session"],
      "scratch launch fixture first",
    );
    const retryDb = join(dirname(database), "retry.db");
    await refused(
      retryDb,
      ["--profile", "retry", "--password-stdin"],
      [3, "auth_required", "invalid or expired session"],
      "short\n",
    );
    adopt(retryDb);
    const retry = await invoke(
      retryDb,
      ["init", "--profile", "retry", "--password-stdin", "--format=json"],
      "scratch retry owner setup\n",
    );
    assert.equal(retry.exitCode, 0);
    assert.deepEqual(JSON.parse(retry.stdout).operation_position, {
      generation: "initial",
      seq: 2,
    });
    console.log(
      JSON.stringify({
        firstPosition: { generation: "initial", seq: 1 },
        afterRefusal: JSON.parse(retry.stdout).operation_position,
        profileOnlyPosition: "absent",
      }),
    );
    const profileOnlyDb = join(dirname(database), "profile.db");
    const profileOnly = await invoke(profileOnlyDb, [
      "init",
      "--profile",
      "profile-only",
      "--format=json",
    ]);
    adopt(profileOnlyDb);
    assert.equal(profileOnly.exitCode, 0);
    assert.deepEqual(Object.keys(JSON.parse(profileOnly.stdout)), [
      "generated_at",
      "status",
    ]);
    assert.equal(JSON.parse(profileOnly.stdout).status, "initialized");
    assert.deepEqual(
      (await probe(database, ["wire"], "scratch launch fixture first"))[1],
      {
        invalidRequest: 2,
        heldEndpoint: true,
        busy: true,
      },
    );

    const socketPrefixBytes = Buffer.byteLength(
      `${join(dirname(database), "é")}.sock`,
    );
    const lengthPath = (length: number) =>
      join(dirname(database), `é${"x".repeat(length - socketPrefixBytes)}`);
    const fits = lengthPath(103);
    const over = lengthPath(104);
    assert.equal(Buffer.byteLength(`${fits}.sock`), 103);
    assert.equal(Buffer.byteLength(`${over}.sock`), 104);
    assert.equal(`${over}.sock`.length, 103);
    const bounded = await launch(fits, "socket-limit");
    assert.equal(bounded.endpoint.http, 200);
    const diagnostic =
      "Provisioning socket path uses 104 UTF-8 bytes. macOS requires fewer than 104 bytes.";
    await refused(over, [], [1, "server_required", diagnostic]);
    assert.equal(existsSync(over), false);
    const startup = await runGroup([sandboxExec, "-f", profile, server], {
      cwd: root,
      env: { ...env, TODO_DB: over, TODO_PORT: "0" },
      timeoutMs: 7000,
      evidence,
    });
    assert.deepEqual(
      [startup.exitCode, startup.stdout, startup.stderr],
      [1, "", `todo-server: ${diagnostic}\n`],
    );
    assert.equal(existsSync(`${over}.sock`), false);
    console.log(
      JSON.stringify({ socketBytes: [103, 104], serverExit: 1, diagnostic }),
    );

    const orderingDb = join(dirname(database), "order.db");
    const longName = "n".repeat(201);
    const ordered = await invoke(
      orderingDb,
      ["init", "--password-stdin", "--profile", longName, "--format=json"],
      "scratch passphrase survives Profile refusal\n",
    );
    const orderedGroup = adopt(orderingDb);
    assert.equal(ordered.exitCode, 2);
    assert.deepEqual(
      [JSON.parse(ordered.stdout).code, JSON.parse(ordered.stdout).message],
      ["invalid_args", "Profile names have at most 200 characters."],
    );
    assert.equal("operation_position" in JSON.parse(ordered.stdout), false);
    const owner = await probe(
      orderingDb,
      ["profiles", longName],
      "scratch passphrase survives Profile refusal",
    );
    assert.deepEqual(owner[1], { signIn: 200, profiles: [404] });
    await stopOwned(orderingDb, orderedGroup);
    owned.splice(
      owned.findIndex(({ pid }) => pid === orderedGroup),
      1,
    );

    assert(
      existsSync(legacyFixture),
      "compile the server-owned legacy seed fixture first",
    );
    const seeded = await runGroup([sandboxExec, "-f", profile, legacyFixture], {
      cwd: root,
      env: { ...env, TODO_DB: orderingDb, TODO_PORT: "0" },
      timeoutMs: 7000,
      evidence,
    });
    assert.equal(seeded.exitCode, 0, seeded.stderr);
    const legacy = await invoke(orderingDb, [
      "init",
      "--profile",
      "L".repeat(8193),
      "--format=table",
    ]);
    adopt(orderingDb);
    assert.deepEqual(
      [legacy.exitCode, legacy.stdout, legacy.stderr],
      [0, "initialized\n", ""],
    );
    await refused(
      orderingDb,
      ["--profile", "N".repeat(8193)],
      [2, "invalid_args", "Profile names have at most 200 characters."],
    );
    console.log(
      JSON.stringify({
        ownerBeforeProfile: true,
        legacySelector: 8193,
        legacyFixture: digest(legacyFixture),
      }),
    );
    console.log(
      JSON.stringify({
        stock: true,
        cold: { pid: firstPid, result: first.result, endpoint: first.endpoint },
        reused: { pid: firstPid, result: second },
        separate: {
          pid: owned[1]?.pid,
          result: other.result,
          endpoint: other.endpoint,
        },
      }),
    );
  } finally {
    for (const { database, pid } of owned) await stopOwned(database, pid);
  }
  return root;
});
assert.equal(existsSync(root), false);
console.log("stock sibling Scenario root removed");
