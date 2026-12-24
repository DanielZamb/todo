import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";
import {
  readBuildVersion,
  section5ProfileSha256,
  type VersionRun,
} from "../scripts/electron/candidate/receipt-version.ts";
import { withScratch } from "../src/scratch.ts";

const PINNED =
  "7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7";
const SOURCE = "a".repeat(40);
const CONTRACT = "b".repeat(64);
const VERSION_LINE = `todo 1.0.0 build=${SOURCE} contract=${CONTRACT}\n`;
const sha = (text: string | Uint8Array) =>
  createHash("sha256").update(text).digest("hex");
const userTemp = () =>
  realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
    }).trim(),
  );

type Call = {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly profile: string;
  readonly homeMode: number;
  readonly tmpMode: number;
};

const modeOf = (path: string | undefined) =>
  path === undefined ? -1 : statSync(path).mode & 0o777;

/** A `run` that records the call as the CLI would have seen it, and answers with `answer`. */
function recording(
  answer: ReturnType<VersionRun> = {
    status: 0,
    stdout: VERSION_LINE,
    stderr: "",
  },
  before: (cwd: string, env: Readonly<Record<string, string>>) => void = () =>
    undefined,
) {
  const calls: Call[] = [];
  const run: VersionRun = (command, args, options) => {
    calls.push({
      command,
      args: [...args],
      cwd: options.cwd,
      env: { ...options.env },
      profile:
        args.indexOf("-f") === -1
          ? ""
          : readFileSync(args[args.indexOf("-f") + 1] ?? "", "utf8"),
      homeMode: modeOf(options.env.HOME),
      tmpMode: modeOf(options.env.TMPDIR),
    });
    before(options.cwd, options.env);
    return answer;
  };
  return { calls, run };
}

function fakeBuild(directory: string, todo: string) {
  const write = (name: string, text: string, mode: number) => {
    const path = join(directory, name);
    writeFileSync(path, text, { mode });
    chmodSync(path, mode);
  };
  write("todo", todo, 0o755);
  write("todo-server", "server\n", 0o755);
  write("libtodo-sqlite3.dylib", "engine\n", 0o644);
}

const versionScript = `#!/bin/sh\necho "${VERSION_LINE.trim()}"\n`;

it("runs `todo --version` under sandbox-exec with the scratch HOME, TMPDIR and PATH and nothing else", async () => {
  const { calls, run } = recording();
  const output = await readBuildVersion("/build/bin", { run });
  expect(output).toBe(VERSION_LINE);
  expect(calls).toHaveLength(1);
  const [call] = calls;
  if (call === undefined) throw new Error("No call");
  // The call is sandboxed, with the profile written beside the scratch folders, and runs the build's own CLI.
  expect(call.command).toBe("/usr/bin/sandbox-exec");
  expect(call.args).toEqual([
    "-f",
    join(call.cwd, "isolation.sb"),
    "/build/bin/todo",
    "--version",
  ]);
  // The environment is exactly four variables, all pointing into the scratch root.
  expect(Object.keys(call.env).sort()).toEqual([
    "HOME",
    "PATH",
    "TMPDIR",
    "USERPROFILE",
  ]);
  expect(call.env.HOME).toBe(join(call.cwd, "home"));
  expect(call.env.USERPROFILE).toBe(join(call.cwd, "home"));
  expect(call.env.TMPDIR).toBe(join(call.cwd, "tmp"));
  expect(call.env.PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
  // The scratch root is a private folder of its own under the user temp folder.
  expect(dirname(call.cwd)).toBe(userTemp());
  expect(basename(call.cwd)).toMatch(/^todo-receipt-version-/u);
  expect([call.homeMode, call.tmpMode]).toEqual([0o700, 0o700]);
});

it("never passes the real account home, in the environment, the arguments or the working directory", async () => {
  const { calls, run } = recording();
  await readBuildVersion("/build/bin", { run });
  // The profile text is left out: it names the real home on purpose, in the two folders it denies.
  const seen = calls.map(({ profile: _profile, ...call }) => call);
  expect(JSON.stringify(seen)).not.toContain(userInfo().homedir);
});

it("writes the section 5 profile, whose hash is the one scripts/packaged/isolation.ts pins", async () => {
  const { calls, run } = recording();
  await readBuildVersion("/build/bin", { run });
  const [call] = calls;
  if (call === undefined) throw new Error("No call");
  expect(sha(call.profile)).toBe(PINNED);
  expect(call.profile).not.toContain("@HOME@");
  // The harness may not import scripts/packaged/isolation.ts, so its constant is read as text and compared.
  const other = readFileSync(
    new URL("../../scripts/packaged/isolation.ts", import.meta.url),
    "utf8",
  );
  expect(/PROFILE_SHA256 =\s*"([0-9a-f]{64})"/u.exec(other)?.[1]).toBe(PINNED);
  expect(section5ProfileSha256).toBe(PINNED);
});

it("refuses a profile whose hash differs, and runs nothing", async () => {
  const { calls, run } = recording();
  let root = "";
  await expect(
    readBuildVersion("/build/bin", {
      run,
      prepare: async (scratch) => {
        root = scratch;
        const profile = join(scratch, "isolation.sb");
        writeFileSync(profile, "(version 1)\n(allow default)\n", {
          mode: 0o600,
        });
        return { profile };
      },
    }),
  ).rejects.toThrow(
    `isolation profile sha256 ${sha("(version 1)\n(allow default)\n")}, expected ${PINNED}`,
  );
  expect(calls).toHaveLength(0);
  expect(existsSync(root)).toBe(false);
});

it("removes its scratch root after a run, and after a failed one", async () => {
  const done = recording();
  await readBuildVersion("/build/bin", { run: done.run });
  const failed = recording({ status: 3, stdout: "", stderr: "boom" });
  await expect(
    readBuildVersion("/build/bin", { run: failed.run }),
  ).rejects.toThrow("todo --version exited 3: boom");
  for (const call of [...done.calls, ...failed.calls])
    expect(existsSync(call.cwd)).toBe(false);
});

it.each([
  ["home/x", (cwd: string) => join(cwd, "home", "x")],
  ["tmp/y", (cwd: string) => join(cwd, "tmp", "y")],
  ["z", (cwd: string) => join(cwd, "z")],
])(
  "names %s when the CLI wrote it, and keeps the scratch root for inspection",
  async (name, path) => {
    const { run } = recording(undefined, (cwd) =>
      writeFileSync(path(cwd), "left"),
    );
    const error = await readBuildVersion("/build/bin", { run }).then(
      () => undefined,
      (cause: unknown) => cause,
    );
    const message = error instanceof Error ? error.message : "";
    const root = /^Preserved scratch root (\S+):/u.exec(message)?.[1] ?? "";
    try {
      expect(message).toContain(`the CLI wrote into its scratch: ${name}`);
      expect(existsSync(root)).toBe(true);
    } finally {
      // Only a folder this test's own call just made, found by its prefix under the user temp folder.
      if (
        dirname(root) === userTemp() &&
        basename(root).startsWith("todo-receipt-version-")
      )
        rmSync(root, { recursive: true });
    }
  },
);

it("runs the real CLI call sandboxed, in a scratch HOME, with nothing inherited", async () => {
  // The fake `todo` first tries to apply a sandbox of its own: a process that already runs under a profile cannot
  // (section 5: a sandbox cannot be nested), so 71 with "Operation not permitted" shows that the call ran sandboxed,
  // and 0 shows it did not. The probe resolves no path and uses no network, so it never goes near an owner folder.
  // It proves the call is sandboxed; that the profile's own denials hold stays with the pinned hash above and the
  // section 5 controls.
  await withScratch("receipt-version-test", async (root) => {
    const bin = join(root, "bin");
    mkdirSync(bin, { mode: 0o700 });
    fakeBuild(
      bin,
      `#!/bin/sh
nested=$(/usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>&1)
echo "nested rc=$? $nested"
echo "home=$HOME tmp=$TMPDIR probe=\${TODO_RECEIPT_PROBE-unset}"
echo "${VERSION_LINE.trim()}"
`,
    );
    process.env.TODO_RECEIPT_PROBE = "inherited";
    let output: string;
    try {
      output = await readBuildVersion(bin);
    } finally {
      delete process.env.TODO_RECEIPT_PROBE;
    }
    expect(output).toContain(
      "nested rc=71 sandbox-exec: sandbox_apply: Operation not permitted\n",
    );
    expect(output).toContain("probe=unset");
    const where = /home=(\S+) tmp=(\S+) /u.exec(output);
    expect(where, output).not.toBeNull();
    expect(where?.[1]).toMatch(/\/todo-receipt-version-[A-Za-z0-9]+\/home$/u);
    expect(where?.[2]).toMatch(/\/todo-receipt-version-[A-Za-z0-9]+\/tmp$/u);
    expect(output).not.toContain(userInfo().homedir);
    expect(output.endsWith(VERSION_LINE)).toBe(true);
  });
});

const receiptScript = new URL(
  "../scripts/electron/candidate/receipt.ts",
  import.meta.url,
).pathname;

function writeReceipt(bin: string, out: string, env: Record<string, string>) {
  return spawnSync(process.execPath, [receiptScript, bin, out], {
    encoding: "utf8",
    env,
    timeout: 60_000,
  });
}

it("writes the receipt with the version line's source and contract and the three digests, once", async () => {
  await withScratch("receipt-version-test", async (root, env) => {
    const bin = join(root, "bin");
    mkdirSync(bin, { mode: 0o700 });
    fakeBuild(bin, versionScript);
    const out = join(root, "receipt.json");
    const parent = { ...env, PATH: process.env.PATH ?? env.PATH };
    const first = writeReceipt(bin, out, parent);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({
      source: SOURCE,
      major: 1,
      contract: CONTRACT,
      sha256: {
        cli: "4a8b62b825469a213e412c3042c2d82a2236e593af3768bf16af1ae07ec56950",
        server:
          "4ad28e4a6461bd64b920f72f86c0d16edc544c4a1f26060518ebb900025d496a",
        engine:
          "a16e8c2cd3405c77a8c367c72f2adcf7dc6989937926386189826cac9980f671",
      },
    });
    expect(statSync(out).mode & 0o777).toBe(0o600);
    // A receipt that exists is never overwritten.
    const before = readFileSync(out, "utf8");
    const second = writeReceipt(bin, out, parent);
    expect(second.status).not.toBe(0);
    expect(readFileSync(out, "utf8")).toBe(before);
  });
});

it("writes no receipt for a version line it cannot read", async () => {
  await withScratch("receipt-version-test", async (root, env) => {
    const bin = join(root, "bin");
    mkdirSync(bin, { mode: 0o700 });
    fakeBuild(bin, "#!/bin/sh\necho 'todo 1.0.0 no build'\n");
    const out = join(root, "receipt.json");
    const result = writeReceipt(bin, out, {
      ...env,
      PATH: process.env.PATH ?? env.PATH,
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Unexpected version line");
    expect(existsSync(out)).toBe(false);
  });
});
