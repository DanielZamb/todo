import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { ManagedServerConfiguration } from "@todo/contract/lifecycle";
import { engineSidecarName } from "@todo/store";
import { Effect } from "effect";
import { install } from "../../src/lifecycle/install.ts";
import type { Launchctl, LaunchResult } from "../../src/lifecycle/launchctl.ts";
import { service } from "../../src/lifecycle/service.ts";
import { status } from "../../src/lifecycle/status.ts";
import { uninstall } from "../../src/lifecycle/uninstall.ts";

// Every scenario runs on an INJECTED launchctl (the fake below, in this
// process) and a scratch HOME; no real launchctl is reachable from here, and
// plutil is only ever asked to read a file under the scratch folder.
const root = process.argv[2];
if (!root) throw new Error("Expected a scratch directory");
const uid = 501;
const label = "com.todo.server.t1";
const c15Label = "com.todo-cli.server";
const ok: LaunchResult = { code: 0, stdout: "", stderr: "" };

/** launchd as the lifecycle sees it: what it has loaded, and the faults a test asks for. */
function launchd() {
  const calls: string[][] = [];
  const state = {
    loaded: false,
    // Prints after a bootout that still see the service.
    stopLingers: 0,
    lingering: 0,
    // Bootstraps that answer 5 before one succeeds.
    busy: 0,
    print: undefined as LaunchResult | undefined,
    bootstrap: undefined as LaunchResult | undefined,
  };
  const run: Launchctl = (args) => {
    calls.push([...args]);
    const [verb] = args;
    const answer = (): LaunchResult => {
      if (verb === "print") {
        if (state.print) return state.print;
        if (state.lingering > 0) {
          state.lingering--;
          return ok;
        }
        return state.loaded
          ? ok
          : {
              code: 113,
              stdout: "",
              stderr: `Could not find service "${label}" in domain for user gui: ${uid}`,
            };
      }
      if (verb === "bootout") {
        if (!state.loaded)
          return { code: 113, stdout: "", stderr: "No such process" };
        state.loaded = false;
        state.lingering = state.stopLingers;
        return ok;
      }
      if (verb === "bootstrap") {
        if (state.bootstrap) return state.bootstrap;
        if (state.busy > 0) {
          state.busy--;
          return {
            code: 5,
            stdout: "",
            stderr: "Bootstrap failed: 5: Input/output error",
          };
        }
        state.loaded = true;
        return ok;
      }
      return { code: 64, stdout: "", stderr: "UNEXPECTED" };
    };
    return Effect.succeed(answer());
  };
  return { run, calls, state };
}

function home(name: string) {
  const path = join(root ?? "", name);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

function managed(name: string, as = label) {
  const fake = launchd();
  const where = home(name);
  const subject = service({
    home: where,
    uid,
    label: as,
    run: fake.run,
    build: "test-build",
    contract: "test-contract",
  });
  return { ...fake, home: where, service: subject };
}

/** A program with its Engine beside it, where a service could be installed from. */
function program(where: string, name = "bin", sidecar = true) {
  const folder = join(where, name);
  mkdirSync(folder, { recursive: true });
  const executable = join(folder, "todo-server");
  writeFileSync(executable, "program");
  if (sidecar) writeFileSync(join(folder, engineSidecarName), "engine");
  return executable;
}

const configurationOf = (
  where: string,
  port = 4311,
  executable = program(where),
): ManagedServerConfiguration => ({
  executable,
  database: join(where, "data", "todo.db"),
  port,
});

const outcome = <A>(effect: Effect.Effect<A, Error>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.map((value) => ({ ok: true as const, value })),
      Effect.catch((error) =>
        Effect.succeed({ ok: false as const, message: error.message }),
      ),
    ),
  );

// A copy of the calls so far: a later step clears the live list.
const snapshot = (list: string[][]) => list.map((call) => [...call]);

const thrown = (run: () => unknown) => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const digest = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const mode = (path: string) => statSync(path).mode & 0o777;
const names = (path: string) =>
  existsSync(path) ? readdirSync(path).sort() : null;

// A plist as candidate 15 wrote one (its own label and its own file name).
const c15Plist = (where: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${c15Label}</string>
<key>ProgramArguments</key><array><string>${where}/c15/todo-server</string></array>
<key>EnvironmentVariables</key><dict><key>HOME</key><string>${where}</string><key>TODO_DB</key><string>${where}/c15/todo.db</string><key>TODO_PORT</key><string>4310</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>
`;

function plant(where: string, file: string, text: string) {
  const directory = join(where, "Library", "LaunchAgents");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, file);
  writeFileSync(path, text);
  return path;
}

const result: Record<string, unknown> = {};

// 1: a service that is not there: not installed, not loaded, no configuration.
{
  const one = managed("absent");
  result.absent = {
    status: await outcome(status(one.service)),
    calls: one.calls,
    // Nothing is created by asking.
    home: names(one.home),
  };
}

// 2: install writes the plist and its logs folder, asks launchd whether the
// service is loaded, bootstraps it and reports it loaded.
const first = managed("install");
{
  const config = configurationOf(first.home);
  first.state.stopLingers = 0;
  const reported = await outcome(install(first.service, config));
  result.install = {
    reported,
    calls: snapshot(first.calls),
    plist: readFileSync(first.service.path, "utf8"),
    plistMode: mode(first.service.path),
    agentsMode: mode(first.service.directory),
    logsMode: mode(first.service.logs),
    agents: names(first.service.directory),
  };
}

// 3: installing again over a loaded service boots it out and waits until
// launchd has let go of it (two looks still see it), then bootstraps.
{
  const config = configurationOf(first.home, 4312);
  first.calls.length = 0;
  first.state.stopLingers = 2;
  const reported = await outcome(install(first.service, config));
  result.reinstall = {
    reported,
    calls: snapshot(first.calls),
    agents: names(first.service.directory),
  };
}

// 4: launchd answers 5 while it tears the old service down: the bootstrap is
// tried again until it is accepted.
{
  const one = managed("busy");
  one.state.busy = 2;
  result.busy = {
    reported: await outcome(install(one.service, configurationOf(one.home))),
    calls: one.calls,
  };
}

// 5: a bootstrap that fails for another reason is an error that says why, and
// the plist stays on disk, so the status afterwards tells the truth.
{
  const one = managed("bootstrap-fails");
  one.state.bootstrap = { code: 1, stdout: "", stderr: "boom" };
  const reported = await outcome(
    install(one.service, configurationOf(one.home)),
  );
  one.state.bootstrap = undefined;
  result.bootstrapFails = {
    reported,
    callsBefore: one.calls.length,
    after: await outcome(status(one.service)),
  };
}

// 6: a print that fails is an error, never "not loaded"; only code 113 with
// its message means launchd has never heard of the service.
{
  const one = managed("print-fails");
  one.state.print = { code: 1, stdout: "", stderr: "boom" };
  const generic = await outcome(status(one.service));
  one.state.print = { code: 113, stdout: "", stderr: "something else" };
  const other = await outcome(status(one.service));
  result.printFails = { generic, other };
}

// 7: uninstall boots the service out, removes the plist and leaves the
// database and the logs alone. Uninstalling what is not there asks launchd
// and boots nothing out.
{
  mkdirSync(join(first.home, "data"), { recursive: true });
  writeFileSync(join(first.home, "data", "todo.db"), "database");
  writeFileSync(join(first.service.logs, "stdout.log"), "log");
  first.calls.length = 0;
  first.state.stopLingers = 0;
  const removed = await outcome(uninstall(first.service));
  const callsAfterRemoval = first.calls.map((call) => [...call]);
  first.calls.length = 0;
  const again = await outcome(uninstall(first.service));
  result.uninstall = {
    removed,
    calls: callsAfterRemoval,
    agents: names(first.service.directory),
    database: readFileSync(join(first.home, "data", "todo.db"), "utf8"),
    log: readFileSync(join(first.service.logs, "stdout.log"), "utf8"),
    again,
    againCalls: snapshot(first.calls),
  };
}

// 8: a file at the plist's path that is not ours (another label, or not a
// file at all) is refused by every verb, before any call, and left as it was.
{
  const one = managed("foreign");
  const path = plant(one.home, `${label}.plist`, c15Plist(one.home));
  const before = digest(path);
  const refused = {
    status: await outcome(status(one.service)),
    install: await outcome(install(one.service, configurationOf(one.home))),
    uninstall: await outcome(uninstall(one.service)),
  };
  const folder = managed("foreign-folder");
  mkdirSync(folder.service.path, { recursive: true });
  result.foreign = {
    refused,
    unchanged: digest(path) === before,
    calls: one.calls,
    folder: await outcome(status(folder.service)),
    folderCalls: folder.calls,
  };
}

// 9: a label that is not the managed one is refused before any file or call;
// candidate 15's plist beside ours is never touched by installing ours.
{
  const one = managed("c15-beside");
  const path = plant(one.home, `${c15Label}.plist`, c15Plist(one.home));
  const before = digest(path);
  const reported = await outcome(
    install(one.service, configurationOf(one.home)),
  );
  const labels = [
    c15Label,
    "com.todo.server.T",
    "com.todo.server.",
    "",
    "x",
  ].map((as) => {
    const where = home(`label-${as.replaceAll("/", "_") || "empty"}`);
    return {
      label: as,
      message: thrown(() =>
        service({
          home: where,
          uid,
          label: as,
          run: launchd().run,
          build: "b",
          contract: "c",
        }),
      ),
      created: names(where),
    };
  });
  result.labels = {
    labels,
    relativeHome: thrown(() =>
      service({
        home: "relative",
        uid,
        label,
        run: launchd().run,
        build: "b",
        contract: "c",
      }),
    ),
    installed: reported.ok,
    c15Unchanged: digest(path) === before,
    agents: names(one.service.directory),
    calls: one.calls,
  };
}

// 10: input that cannot work is refused before anything is written.
{
  const one = managed("invalid");
  const good = configurationOf(one.home);
  const refused: Record<string, unknown> = {};
  for (const [name, config] of Object.entries({
    relativeExecutable: { ...good, executable: "todo-server" },
    relativeDatabase: { ...good, database: "todo.db" },
    port70000: { ...good, port: 70000 },
    portNegative: { ...good, port: -1 },
    portFraction: { ...good, port: 1.5 },
    port4310: { ...good, port: 4310 },
    port14310: { ...good, port: 14310 },
  }))
    refused[name] = (await outcome(install(one.service, config))).ok;
  // Only the program the test made is there: nothing was written for any of them.
  const folders = names(one.home);
  const callsRefused = one.calls.length;
  result.invalid = {
    refused,
    folders,
    callsRefused,
    // Port 0 asks the kernel for one: allowed.
    zero: (await outcome(install(one.service, { ...good, port: 0 }))).ok,
  };
}

// 11: a program with no Engine beside it is refused, naming the file.
{
  const one = managed("sidecar");
  const missing = program(one.home, "no-engine", false);
  const folderEngine = program(one.home, "folder-engine", false);
  mkdirSync(join(folderEngine, "..", engineSidecarName));
  const refused = {
    missing: await outcome(
      install(one.service, configurationOf(one.home, 4311, missing)),
    ),
    folder: await outcome(
      install(one.service, configurationOf(one.home, 4311, folderEngine)),
    ),
  };
  result.sidecar = {
    refused,
    agents: names(one.service.directory),
    calls: one.calls,
  };
}

// 12: characters XML needs escaped come back from the plist as they went in.
{
  const one = managed("escape");
  const executable = program(one.home, `bin &<>"'`);
  const reported = await outcome(
    install(one.service, configurationOf(one.home, 4311, executable)),
  );
  const text = readFileSync(one.service.path, "utf8");
  result.escape = {
    executable: executable.replace(one.home, "<HOME>"),
    roundTrip:
      reported.ok && reported.value.configuration?.executable === executable,
    escaped: text.includes("&amp;&lt;&gt;&quot;&apos;"),
  };
}

// 13: a plist that carries our label but not a configuration we wrote is an
// error that says so, never a half-read configuration.
{
  const body = (program: string, db: string, port: string) =>
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${program}</array>
<key>EnvironmentVariables</key><dict><key>TODO_DB</key><string>${db}</string><key>TODO_PORT</key><string>${port}</string></dict>
</dict></plist>
`;
  const bad: Record<string, unknown> = {};
  for (const [name, text] of Object.entries({
    twoArguments: body("<string>/a</string><string>/b</string>", "/db", "4311"),
    relativeProgram: body("<string>todo-server</string>", "/db", "4311"),
    relativeDatabase: body("<string>/a</string>", "db", "4311"),
    portText: body("<string>/a</string>", "/db", "43x1"),
    portTooBig: body("<string>/a</string>", "/db", "70000"),
  })) {
    const one = managed(`bad-${name}`);
    plant(one.home, `${label}.plist`, text);
    const read = await outcome(status(one.service));
    bad[name] = read.ok ? "decoded" : read.message;
  }
  const good = managed("good-plist");
  plant(good.home, `${label}.plist`, body("<string>/a</string>", "/db", "0"));
  bad.portZero = await outcome(status(good.service));
  result.badConfiguration = bad;
}

console.log(JSON.stringify(result).replaceAll(root, "<ROOT>"));
