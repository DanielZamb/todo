import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, join, sep } from "node:path";

// Every lifecycle test runs a todo-server with a fake `launchctl` and a scratch
// HOME. This file is the one place that builds that process's environment: from
// nothing (never from process.env), with PATH holding the fake's folder and
// nothing else, HOME under the user temp folder, and only the TODO_* variables
// the test names. It refuses to spawn when any of that does not hold.

export interface FakeLaunchd {
  /** The one folder on PATH: it holds the fake `launchctl`. */
  readonly bin: string;
  /** The fake's state and its calls.log. */
  readonly dir: string;
  readonly home: string;
  readonly label: string;
  readonly uid: number;
}

const script = join(import.meta.dirname, "fake-launchctl.sh");

/** The user temp folder, canonical: where every scratch HOME must live. */
export function temporaryRoot() {
  const path = realpathSync(
    spawnSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
    }).stdout.trimEnd(),
  );
  return path;
}

/** A fake launchd with its own scratch HOME and a throwaway label inside `scratch`. */
export function fakeLaunchd(scratch: string, name: string): FakeLaunchd {
  const bin = join(scratch, `${name}-bin`);
  const dir = join(scratch, `${name}-launchd`);
  const home = join(scratch, `${name}-home`);
  for (const path of [bin, dir, home]) mkdirSync(path, { mode: 0o700 });
  mkdirSync(join(home, "tmp"), { mode: 0o700 });
  copyFileSync(script, join(bin, "launchctl"));
  chmodSync(join(bin, "launchctl"), 0o755);
  writeFileSync(join(dir, "calls.log"), "");
  const fake = {
    bin,
    dir,
    home,
    label: `com.todo.server.t${name.replaceAll(/[^a-z0-9]/gu, "")}`,
    uid: process.getuid?.() ?? -1,
  };
  created.push(fake);
  return fake;
}

// The fakes made since the last flush, for `flushCalls`.
const created: FakeLaunchd[] = [];

const allowed =
  /^(PATH|HOME|USERPROFILE|TMPDIR|FAKE_LAUNCHCTL_[A-Z]+|TODO_[A-Z_]+)$/u;

/**
 * Throws unless this environment is safe to spawn a todo-server in: only the
 * allowed names, PATH is exactly the fake's folder, and HOME and TMPDIR are
 * inside the user temp folder.
 */
export function assertSafeEnvironment(
  env: Record<string, string | undefined>,
  fake: Pick<FakeLaunchd, "bin">,
  temporary = temporaryRoot(),
) {
  for (const name of Object.keys(env))
    if (!allowed.test(name))
      throw new Error(`Unsafe child environment: ${name} is not allowed`);
  if (env.PATH !== fake.bin || fake.bin.includes(":"))
    throw new Error(
      "Unsafe child environment: PATH is not the fake's folder alone",
    );
  for (const name of ["HOME", "USERPROFILE", "TMPDIR"] as const) {
    const value = env[name];
    if (value !== undefined && !value.startsWith(`${temporary}${sep}`))
      throw new Error(
        `Unsafe child environment: ${name} is outside the temp folder`,
      );
  }
  if (env.HOME === undefined)
    throw new Error("Unsafe child environment: HOME is not set");
}

/** The environment for one run: built from scratch, named variables only. */
export function childEnvironment(
  fake: FakeLaunchd,
  variables: Record<string, string> = {},
) {
  for (const name of Object.keys(variables))
    if (!name.startsWith("TODO_"))
      throw new Error(`Only TODO_* variables may be passed: ${name}`);
  const env: Record<string, string> = {
    PATH: fake.bin,
    HOME: fake.home,
    USERPROFILE: fake.home,
    TMPDIR: join(fake.home, "tmp"),
    FAKE_LAUNCHCTL_DIR: fake.dir,
    FAKE_LAUNCHCTL_UID: String(fake.uid),
    FAKE_LAUNCHCTL_LABEL: fake.label,
    FAKE_LAUNCHCTL_HOME: fake.home,
    ...variables,
  };
  assertSafeEnvironment(env, fake);
  return env;
}

/** Runs the binary with the checked environment; the run is refused before it starts if the environment is not safe. */
export function runServer(
  binary: string,
  args: readonly string[],
  fake: FakeLaunchd,
  variables: Record<string, string> = {},
) {
  const env = childEnvironment(fake, variables);
  const run = spawnSync(binary, [...args], {
    cwd: fake.home,
    env,
    encoding: "utf8",
    timeout: 20_000,
  });
  return {
    status: run.status,
    stdout: run.stdout,
    stderr: run.stderr,
    error: run.error,
  };
}

/**
 * A test removes its scratch folder when it ends, even when it failed halfway.
 * Called from each test's `finally`, this copies what every fake saw (its whole
 * calls.log) to the run's evidence folder (the git-ignored .scratch of the
 * checkout), when that exists, so a reviewer can read every call afterwards.
 */
export function flushCalls() {
  const evidence = join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "..",
    ".scratch",
    "m67",
    "evidence",
  );
  for (const fake of created.splice(0)) {
    if (!existsSync(evidence) || !existsSync(join(fake.dir, "calls.log")))
      continue;
    const folder = join(evidence, "calls");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, `${basename(fake.dir)}.log`),
      `--- label ${fake.label}\n${readFileSync(join(fake.dir, "calls.log"), "utf8")}`,
    );
  }
}

/** The calls the fake has seen, in order, each as its arguments. */
export function calls(fake: FakeLaunchd) {
  const text = readFileSync(join(fake.dir, "calls.log"), "utf8");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

/** Clears the call log (the file stays), and sets what the fake does next. */
export function arrange(
  fake: FakeLaunchd,
  settings: { stopLingers?: number; busy?: number; clear?: boolean },
) {
  if (settings.clear) writeFileSync(join(fake.dir, "calls.log"), "");
  if (settings.stopLingers !== undefined)
    writeFileSync(join(fake.dir, "stop-lingers"), `${settings.stopLingers}\n`);
  if (settings.busy !== undefined)
    writeFileSync(join(fake.dir, "busy"), `${settings.busy}\n`);
}
