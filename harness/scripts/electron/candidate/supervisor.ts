import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { withCandidate15Runner } from "../../../src/candidate15.ts";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import { sandboxExec } from "../../../src/isolation.ts";
import {
  startGroup,
  stopGroup,
  untilAborted,
} from "../../../src/process-group.ts";
import { readRewriteBuild } from "../../../src/rewrite/build.ts";
import { withRewriteSession } from "../../../src/rewrite/session.ts";
import { protectScratch, withScratch } from "../../../src/scratch.ts";
import { openControlLease, waitFor } from "../control-lease.ts";
import { readProcessTable, watchMatches } from "../keychain-attribution.ts";
import { cliDone, newRequests, withTask } from "./cli-requests.ts";
import {
  type Journey,
  journeys,
  passphrase,
  type Seed,
  type Side,
  seeds,
} from "./journeys.ts";
import { assertGuardedLoad, readReceipts } from "./launch-order.ts";
import {
  type ArmProjection,
  ownSteps,
  projectTask,
  rejectedSteps,
} from "./projection.ts";
import { withKeychainWatch } from "./watch.ts";

// One arm: one build, one journey, in a fresh Profile, database and port-0 server, under the §5 controls and the
// A.6 watch, with one non-showing Electron driven by role and name (journey-client.ts) after the supervisor's
// go-ahead. It seeds through the public CLI, and afterwards reads the Task and its History back through the same
// CLI into projection.json (compare.ts compares two arms' projections). Usage:
//   bun supervisor.ts <side> <repo root> <build dir> <output dir> <retained dir> <journey>
// Its stdout is the run log (one JSON object per line): the launcher saves it as <evidence dir>/<run>.log,
// which census.ts reads after the arm.
// <build dir> holds runtime/Electron.app, c15/apps/electron/dist (candidate) and rewrite/apps/electron/dist plus
// rewrite/.scratch/bin/{todo,todo-server,libtodo-sqlite3.dylib} and rewrite-stock.json (rewrite, receipt.ts);
// <retained dir> holds candidate 15's stock todo, todo-server and receipt.json.
const [side, root, buildPath, output, retained, journey] = process.argv.slice(
  2,
) as [Side, string, string, string, string, Journey];
assert.ok(side === "candidate" || side === "rewrite");
assert.ok(journeys.includes(journey));
assert.ok(
  !(side === "candidate" && journey === "conflict-series"),
  "The Series conflict journey has no candidate 15 arm",
);
// The journey client runs in the app's scratch directory: every path it is given must be absolute.
for (const path of [root, buildPath, output, retained])
  assert.ok(isAbsolute(path), `Pass absolute paths, not ${path}`);
// Everything under the build is used by its resolved path ("/private/var/..." for "/var/..."): Electron reports
// the resolved path in a page URL, and the host compares its own paths with it.
const build = realpathSync(buildPath);
const candidate = side === "candidate";
const electron = join(build, "runtime/Electron.app/Contents/MacOS/Electron");
const dist = join(
  build,
  candidate ? "c15/apps/electron/dist" : "rewrite/apps/electron/dist",
);
const clientPath = join(
  dirname(new URL(import.meta.url).pathname),
  "journey-client.ts",
);
const report = (fields: object) =>
  console.log(JSON.stringify({ side, journey, ...fields }));
const abort = new AbortController();
for (const name of ["SIGINT", "SIGTERM"])
  process.once(name, () => abort.abort(new Error(name)));
const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(105_000)]);
const self = readProcessTable().get(process.pid);
assert.ok(self);

// The negative control: a Keychain notification attributed to this very process must void the run.
const event = `2026-11-21 00:00:00.000000 Info Electron[${self.pid}:1] [com.apple.security:keychain] Keychain notification`;
const negative = watchMatches({
  stdout: event,
  owned: new Set([self.pgid]),
  tables: new Map([[event, new Map([[self.pid, self]])]]),
});
assert.equal(negative.notification, true);
report({
  kind: "keychain-negative",
  verdict: "void",
  process: self,
  matches: negative.matches,
});

const command = (file: string, args: string[]) =>
  execFileSync(file, args, { encoding: "utf8", timeout: 2500 }).trim();
function quiet(phase: string) {
  const id = command("/usr/bin/lsappinfo", ["front"]);
  const info = command("/usr/bin/lsappinfo", [
    "info",
    "-only",
    "bundleID",
    "-only",
    "pid",
    id,
  ]);
  const hid = command("/usr/sbin/ioreg", ["-c", "IOHIDSystem", "-d", "4"]);
  const idle = Number(/"HIDIdleTime" = (\d+)/u.exec(hid)?.[1]) / 1e9;
  // The frontmost app is what the owner's focus rests on: it must not change. The idle time is
  // recorded for the record only; a functional arm does not need the machine to be idle (the
  // five-minute rule belongs to M4-9's timing intervals).
  assert.ok(id && info.includes("CFBundleIdentifier"), "No frontmost app");
  report({ kind: "quiet", phase, id, info, idle });
  return { id, info };
}
const front = quiet("before");

type Session = {
  readonly root: string;
  readonly env: Record<string, string>;
  readonly profile: string;
  readonly port: number;
  cliBytes(
    args: readonly string[],
    options?: { signal?: AbortSignal; stdin?: string },
  ): Promise<{
    exitCode: number | null;
    stdoutBytes: Buffer;
    stderrBytes: Buffer;
  }>;
};

type Json = Record<string, unknown>;
async function drive(
  session: Session,
  owned: Set<number>,
  voided: () => boolean,
  groupEvidence: (pgid: number, remaining: number, unreaped: number) => void,
) {
  const call = async (
    args: readonly string[],
    stdin?: string,
  ): Promise<Json> => {
    const result = await session.cliBytes(
      [...args, "--profile", "work", "--format", "json"],
      { signal, ...(stdin !== undefined && { stdin }) },
    );
    const stdout = result.stdoutBytes.toString("utf8");
    if (result.exitCode !== 0)
      throw new Error(
        `Fixture ${args[0]}: ${result.exitCode} ${result.stderrBytes.toString("utf8") || stdout}`,
      );
    return JSON.parse(stdout) as Json;
  };
  if (candidate) await call(["init", "--password-stdin"], `${passphrase}\n`);
  await call(["login", "--password-stdin"], `${passphrase}\n`);
  // Seed: each call may use `{id}` for the Task the previous call of the same role returned.
  const ids: Record<string, string> = {};
  const taskOf = (reply: Json) => (reply.task ?? reply) as Json;
  for (const seed of seeds(journey) as readonly Seed[]) {
    const argv = seed.argv.map((arg) =>
      arg === "{id}" ? (ids[seed.role] as string) : arg,
    );
    const reply = taskOf(await call(argv));
    assert.equal(typeof reply.id, "string");
    ids[seed.role] = reply.id as string;
  }
  report({ kind: "fixture", roles: Object.keys(ids) });
  const seedId = Object.values(ids).at(-1) as string;
  const versionKey = candidate ? "row_version" : "version";
  const readAll = async () => {
    // Candidate 15 and the rewrite both list every status without a flag; `--all` is a usage error on c15.
    const list = (await call(["list"])) as Json;
    const tasks = (list.tasks ?? list) as unknown as Json[];
    return tasks;
  };
  const before = await readAll();
  report({
    kind: "committed-tasks",
    phase: "before",
    titles: before.map((task) => task.title),
  });
  await withScratch("p1-parity-app", async (appRoot, env) => {
    report({ kind: "app-root", root: appRoot });
    const data = join(appRoot, "todo-s01-verify-data");
    mkdirSync(data, { mode: 0o700 });
    const lease = await openControlLease(appRoot, env, groupEvidence);
    const runtimeEnv = candidate ? env : session.env;
    // CoreFoundation falls back to the real home when CFFIXED_USER_HOME is empty or missing:
    // the runtime HOME must be set and lie under the scratch root of its own side.
    const scratchRoot = candidate ? appRoot : session.root;
    const runtimeHome = runtimeEnv.HOME;
    assert.ok(
      runtimeHome &&
        isAbsolute(runtimeHome) &&
        runtimeHome.startsWith(`${scratchRoot}/`),
      `The runtime HOME must lie under the scratch root ${scratchRoot}: ${runtimeHome}`,
    );
    let entry: string;
    // The page the window loads, as Electron reports it: the resolved path ("/private/var/..." for a folder under
    // "/var/..."), and for the rewrite the copy under the app folder that its main loads. The client matches the
    // owned renderer by this exact URL.
    let page: string;
    if (candidate) {
      entry = join(dist, "verification/write-host.mjs");
      page = realpathSync(join(dist, "renderer/index.html"));
    } else {
      // The stock rewrite main with the window kept from showing: nothing to see, nothing to steal focus.
      const app = join(appRoot, "app");
      mkdirSync(app, { mode: 0o700 });
      cpSync(dist, join(app, "dist"), { recursive: true });
      writeFileSync(
        join(app, "scratch.cjs"),
        `const {BrowserWindow} = require("electron");
BrowserWindow.prototype.show = function () {
  if (this.isVisible()) throw new Error("The native window became visible");
  console.log(JSON.stringify({kind:"non-showing-window",visible:false}));
};
require("./dist/desktop/main.cjs");
`,
        { mode: 0o600 },
      );
      writeFileSync(
        join(app, "package.json"),
        JSON.stringify({ name: "todo-parity-scratch", main: "scratch.cjs" }),
        { mode: 0o600 },
      );
      entry = app;
      page = realpathSync(join(app, "dist/renderer/index.html"));
    }
    await withCleanup(
      async () => {
        signal.throwIfAborted();
        assert.equal(voided(), false);
        assert.deepEqual(quiet("before-spawn"), front);
        const child = startGroup(
          [
            sandboxExec,
            "-f",
            lease.profile,
            process.execPath,
            clientPath,
            side,
            electron,
            entry,
            page,
            root,
            output,
            journey,
            seedId,
          ],
          {
            cwd: appRoot,
            streamStdin: true,
            env: {
              ...runtimeEnv,
              CFFIXED_USER_HOME: runtimeHome,
              TODO_ELECTRON_CONTROLS: lease.config,
              ...(candidate
                ? {
                    TODO_ELECTRON_VERIFY_HOST: "1",
                    TODO_ELECTRON_DATA: data,
                    TODO_SERVER_URL: `http://127.0.0.1:${session.port}`,
                    ELECTRON_ENABLE_LOGGING: "1",
                  }
                : { TODO_ELECTRON_SCRATCH_PORT: String(session.port) }),
            },
          },
        );
        assert.ok(child.pgid);
        owned.add(child.pgid);
        report({ kind: "app-group", pgid: child.pgid });
        await withCleanup(
          async () => {
            const ended = () => !child.running || voided();
            const deadline = AbortSignal.any([
              signal,
              AbortSignal.timeout(20_000),
            ]);
            const receipt = () =>
              child.stdout
                .split("\n")
                .find(
                  (line) =>
                    line.includes('"kind":"electron-main-controls"') &&
                    line.endsWith("}"),
                );
            await waitFor(() => receipt() !== undefined || ended(), deadline);
            const raw = receipt();
            assert.ok(raw, "Missing the Electron main isolation receipt");
            const main = JSON.parse(raw) as { pid: number; controls: string };
            assert.equal(readProcessTable().get(main.pid)?.pgid, child.pgid);
            assert.match(
              main.controls,
              /direct: reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM/u,
            );
            assert.match(
              main.controls,
              /inherited: all four controls reproduced/u,
            );
            const controls = await lease.close();
            assert.match(
              controls.stdout,
              /outside: future Todo HOME absent before controls/u,
            );
            assert.match(
              controls.stdout,
              /outside: future Todo HOME absent after controls/u,
            );
            report({ kind: "desktop-control-lease", ...controls });
            assert.equal(ended(), false);
            assert.ok(
              child.stdinStream,
              "The journey client has no go-ahead pipe",
            );
            const stdin = child.stdinStream;
            stdin.write("go\n");
            // The client may ask for a public CLI call between two of its steps (journeys.ts, Segment): run
            // it here, where the Store is, and answer. A failed call fails the arm as the caller's.
            const served = new Set<number>();
            const answer = async () => {
              for (const request of newRequests(child.stdout, served)) {
                served.add(request.n);
                report({
                  kind: "cli-served",
                  n: request.n,
                  argv: request.argv,
                });
                await call(withTask(request.argv, seedId));
                stdin.write(`${cliDone(request.n)}\n`);
              }
            };
            const until = AbortSignal.any([
              signal,
              AbortSignal.timeout(68_000),
            ]);
            while (!ended()) {
              until.throwIfAborted();
              await answer();
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            stdin.end();
            assert.equal(voided(), false);
            const driven = await untilAborted(
              AbortSignal.timeout(5000),
              () => child.exited,
            );
            report({ kind: "journey-client-exit", ...driven });
            assert.ok(driven.exitCode === 0 || driven.exitCode === 2);
            // The guarded launch order (variant B): the candidate host's receipts must show it.
            if (candidate) assertGuardedLoad(readReceipts(child.stdout));
            assert.equal(
              driven.exitCode,
              0,
              "The journey's scenario did not pass",
            );
          },
          () =>
            protectScratch(appRoot, () => stopGroup(child.pgid, groupEvidence)),
          () => {
            writeFileSync(join(output, "host.stdout.log"), child.stdout, {
              mode: 0o600,
            });
            writeFileSync(join(output, "chromium.raw.log"), child.stderr, {
              mode: 0o600,
            });
          },
        );
      },
      () => protectScratch(appRoot, () => lease.close()),
    );
  });
  // Read back through the same public CLI: every Task by title and its Task-scoped History.
  const after = await readAll();
  const history = async (id: string) =>
    ((await call(["history", id])) as Json).entries as Json[];
  const arm: {
    tasks: Record<string, ReturnType<typeof projectTask>>;
    history: Record<string, string[]>;
  } = { tasks: {}, history: {} };
  const record = async (role: string, task: Json) => {
    const shown = taskOf(await call(["show", String(task.id)]));
    const recurrence = (shown.recurrence ??
      (shown.series as Json | undefined)?.recurrence) as Json | undefined;
    arm.tasks[role] = projectTask(
      shown,
      versionKey,
      recurrence ? String(recurrence.rrule) : null,
      journey === "dependency"
        ? ((shown.depends_on ?? []) as readonly string[]).map(
            (id) =>
              (after.find((each) => each.id === id)?.title as
                | string
                | undefined) ?? id,
          )
        : undefined,
    );
    const entries = await history(String(task.id));
    arm.history[role] = [
      ...ownSteps(entries, String(task.id)),
      ...rejectedSteps(entries, String(task.id)),
    ];
  };
  // A stray duplicate Task must fail the arm, not pass unnoticed: the Store holds exactly the Tasks the
  // journey is expected to leave, and each Task a role names is found exactly once.
  const added =
    { "series-create": 1, "series-skip": 1 }[journey as string] ?? 0;
  assert.equal(
    after.length,
    before.length + added,
    `${journey} must leave ${before.length + added} Tasks, not ${after.length}`,
  );
  const byTitle = (title: string) =>
    after.filter((task) => task.title === title);
  const only = <T>(found: readonly T[], what: string): T => {
    assert.equal(
      found.length,
      1,
      `Expected exactly one ${what}, found ${found.length}`,
    );
    return found[0] as T;
  };
  if (journey === "series-create") {
    const same = byTitle("Parity create");
    assert.equal(
      same.length,
      2,
      "Expected the Task and the one Create Series made",
    );
    const original = only(
      same.filter((task) => !task.occurrence),
      "Task outside the Series",
    );
    const created = only(
      same.filter((task) => task.occurrence),
      "Task in the Series",
    );
    await record("original", original);
    await record("created", created);
  } else if (journey === "series-save") {
    await record(
      "saved",
      only(byTitle("Parity save"), "Task titled Parity save"),
    );
  } else if (journey === "dependency") {
    // The Task the dialog was opened on keeps its two edits and the one Dependency; the other two are untouched, and the one the
    // loop was refused on has its rejection in History.
    for (const [role, title] of [
      ["dependent", "Prepare launch notes"],
      ["blocker", "Write the release checklist"],
      ["other", "Publish the launch post"],
    ] as const)
      await record(role, only(byTitle(title), `Task titled ${title}`));
  } else if (journey === "conflict" || journey === "conflict-series") {
    // The Task keeps its id; its title (or its rule) is whichever side the person kept.
    await record(
      "conflict",
      only(
        after.filter((task) => task.id === seedId),
        "Task the conflict was resolved on",
      ),
    );
  } else if (journey === "series-skip") {
    const same = byTitle("Parity skip");
    assert.equal(
      same.length,
      2,
      "Expected the cancelled Task and its one successor",
    );
    const skipped = only(
      same.filter((task) => task.id === seedId),
      "cancelled Task",
    );
    const successor = only(
      same.filter((task) => task.id !== seedId),
      "successor Task",
    );
    await record("skipped", skipped);
    await record("successor", successor);
  } else {
    await record(
      "fixture",
      only(
        after.filter((task) => task.id === seedId),
        "fixture Task",
      ),
    );
  }
  const projection: ArmProjection = arm;
  writeFileSync(
    join(output, "projection.json"),
    `${JSON.stringify(projection, null, 2)}\n`,
    { mode: 0o600 },
  );
  report({ kind: "projection", projection });
}

await withCleanup(
  () =>
    withScratch("p1-parity-watch", async (watchRoot, env) => {
      report({ kind: "watch-root", root: watchRoot });
      const groups = (pgid: number, remaining: number, unreaped: number) =>
        report({ kind: "group", pgid, remaining, unreaped });
      await withKeychainWatch({
        evidence: output,
        signal,
        report,
        root: watchRoot,
        env,
        serverPid: self.pid,
        groupEvidence: groups,
        run: ({ owned, voided }) => {
          const groupEvidence = (
            pgid: number,
            remaining: number,
            unreaped: number,
          ) => {
            owned.add(pgid);
            groups(pgid, remaining, unreaped);
          };
          return {
            async use() {
              if (candidate) {
                await withCandidate15Runner(
                  {
                    binDirectory: retained,
                    onGroupExit: groupEvidence,
                    onIsolation: (controls: string) =>
                      report({ kind: "candidate-controls", controls }),
                    onListen(pgid: number, port: number) {
                      owned.add(pgid);
                      report({ kind: "listener", pgid, port });
                    },
                  },
                  async (runner) => {
                    assert.deepEqual(
                      runner.identity,
                      JSON.parse(
                        readFileSync(join(retained, "receipt.json"), "utf8"),
                      ).identity,
                    );
                    report({
                      kind: "candidate-build",
                      identity: runner.identity,
                    });
                    await runner.withSession(async (session) => {
                      report({
                        kind: "server-root",
                        root: dirname(session.home),
                      });
                      return drive(
                        session as unknown as Session,
                        owned,
                        voided,
                        groupEvidence,
                      );
                    });
                  },
                );
              } else {
                const identity = readRewriteBuild(
                  join(build, "rewrite/.scratch/bin"),
                  join(build, "rewrite-stock.json"),
                );
                await withRewriteSession(
                  {
                    build: identity,
                    profileName: "work",
                    passphrase,
                    signal,
                    report: (fields: { pgid?: unknown }) => {
                      if (Number.isSafeInteger(fields.pgid))
                        owned.add(fields.pgid as number);
                      report(fields);
                    },
                  },
                  async (session) => {
                    report({ kind: "server-root", root: session.root });
                    report({
                      kind: "listener",
                      pgid: session.serverPid,
                      port: session.port,
                    });
                    await drive(
                      session as unknown as Session,
                      owned,
                      voided,
                      groupEvidence,
                    );
                  },
                );
              }
            },
            async drain() {},
          };
        },
      });
    }),
  () => assert.deepEqual(quiet("after-drain"), front),
);
report({ kind: "arm-finished" });
