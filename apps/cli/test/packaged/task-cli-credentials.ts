import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Invoke } from "./task-cli-types.ts";

export async function proveCredentials({
  invoke,
  a,
  b,
  login,
  stdin,
  start,
  sessionPath,
  file,
  bearer,
  servers,
  root,
  secret,
}: {
  invoke: Invoke;
  a: string;
  b: string;
  login: readonly string[];
  stdin: string;
  start(database: string): Promise<number>;
  sessionPath(database: string, profile: string): string;
  file: string;
  bearer: string;
  servers: readonly {
    readonly pgid: number | undefined;
    readonly stdout: string;
    readonly stderr: string;
  }[];
  root: string;
  secret: string;
}) {
  const missing = await invoke(a, ["list", "--credential-profile", "missing"]);
  assert.deepEqual(
    [missing.exitCode, missing.value.code, missing.value.message],
    [
      3,
      "auth_required",
      'No stored credential for credential Profile "missing". Run todo login with --credential-profile.',
    ],
  );
  const blank = await invoke(
    a,
    [...login, "--credential-profile="],
    "json",
    "\n",
  );
  assert.deepEqual(
    [blank.exitCode, blank.value.code, blank.value.message],
    [2, "invalid_args", "--credential-profile must name a Profile"],
  );
  const noPass = await invoke(a, login, "json", " \r\nignored\n");
  assert.deepEqual(
    [noPass.exitCode, noPass.value.code, noPass.value.message],
    [2, "invalid_args", "no password provided on stdin"],
  );
  const wrong = await invoke(
    a,
    [
      ...login,
      "--profile",
      "x".repeat(201),
      "--credential-profile",
      "../refused",
    ],
    "json",
    "wrong inert fixture\n",
  );
  assert.deepEqual(
    [wrong.exitCode, wrong.value.code, wrong.value.message],
    [3, "auth_required", "incorrect owner passphrase"],
  );
  const refused = await invoke(
    a,
    [
      ...login,
      "--profile",
      "x".repeat(201),
      "--credential-profile",
      "../refused",
    ],
    "json",
    stdin,
  );
  assert.deepEqual(
    [refused.exitCode, refused.value.code, refused.value.message],
    [2, "invalid_args", "Profile names have at most 200 characters."],
  );
  assert(!existsSync(sessionPath(a, "../refused")));
  assert.equal(readFileSync(file, "utf8"), bearer);

  await start(b);
  const isolated = await invoke(b, ["list"]);
  assert.deepEqual(
    [isolated.exitCode, isolated.value.code, isolated.value.message],
    [3, "auth_required", "run todo login --profile default"],
  );
  assert(!existsSync(sessionPath(b, "default")));
  assert.equal(
    (await invoke(b, ["init", "--password-stdin"], "json", stdin)).exitCode,
    0,
  );
  const signedB = await invoke(b, login, "table", stdin);
  assert.match(
    signedB.stdout,
    /^logged in as owner \(expires \d{4}-\d{2}-\d{2}T[^\n]+Z\)\n$/u,
  );
  const fileB = sessionPath(b, "default");
  assert.notEqual(readFileSync(fileB, "utf8"), bearer);
  const named = "../same credential 中文";
  assert.equal(
    (
      await invoke(
        a,
        [...login, "--profile", "by-name", "--credential-profile", named],
        "json",
        stdin,
      )
    ).exitCode,
    0,
  );
  assert.equal(statSync(sessionPath(a, named)).mode & 0o777, 0o600);
  assert.equal(
    (
      await invoke(a, [
        "list",
        "--profile",
        "by-name",
        "--credential-profile",
        named,
      ])
    ).exitCode,
    0,
  );
  assert.equal(
    (await invoke(a, ["list", "--profile", "by-name"])).value.message,
    "run todo login --profile by-name",
  );
  const namedLogout = await invoke(
    a,
    ["logout", "--profile", "not-the-target", "--credential-profile", named],
    "table",
  );
  assert.deepEqual(
    [namedLogout.exitCode, namedLogout.stdout, namedLogout.stderr],
    [0, "logged out\n", ""],
  );
  assert(!existsSync(sessionPath(a, named)));
  assert.equal((await invoke(b, ["logout"])).value.status, "logged_out");
  assert(!existsSync(fileB));
  const implicit = await invoke(b, ["logout"], "md");
  assert.deepEqual(
    [implicit.exitCode, implicit.stdout, implicit.stderr],
    [0, "logged out\n", ""],
  );
  const explicit = await invoke(b, [
    "logout",
    "--credential-profile",
    "default",
  ]);
  assert.deepEqual(
    [explicit.exitCode, explicit.value.code],
    [3, "auth_required"],
  );
  writeFileSync(fileB, bearer, { mode: 0o600 });
  const failed = await invoke(b, ["logout"]);
  assert.deepEqual(
    [failed.exitCode, failed.value.code, failed.value.message],
    [
      3,
      "auth_required",
      "invalid or expired session; run todo login --profile default",
    ],
  );
  assert(existsSync(fileB), "failed sign-out removed the credential file");
  assert.equal(readFileSync(fileB, "utf8"), bearer);
  assert.equal((await invoke(a, ["list"])).exitCode, 0);
  for (const server of servers) {
    assert(server.pgid);
    const argvEnv = execFileSync(
      "/bin/ps",
      ["eww", "-p", String(server.pgid), "-o", "command="],
      { encoding: "utf8", timeout: 1500 },
    );
    assert(
      !argvEnv.includes(secret) &&
        !server.stdout.includes(secret) &&
        !server.stderr.includes(secret),
    );
  }
  const scan = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) scan(join(dir, entry.name));
      if (entry.isFile())
        assert(
          !readFileSync(join(dir, entry.name)).includes(secret),
          "passphrase bytes persisted",
        );
    }
  };
  scan(root);
  console.log(
    JSON.stringify({
      secretInFiles: false,
      secretInServerArgvEnvOrOutput: false,
      twoDatabases: true,
    }),
  );
}
