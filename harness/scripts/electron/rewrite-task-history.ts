import assert from "node:assert/strict";
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { Schema } from "effect";
import { withCleanup } from "../../src/cleanup-error.mjs";
import { httpDriver } from "../../src/http/driver.ts";
import { sandboxExec } from "../../src/isolation.ts";
import {
  startGroup,
  stopGroup,
  untilAborted,
} from "../../src/process-group.ts";
import { digest, readRewriteBuild } from "../../src/rewrite/build.ts";
import { processText } from "../../src/rewrite/process-evidence.ts";
import { withRewriteSession } from "../../src/rewrite/session.ts";
import { loadScenario } from "../../src/scenario.ts";
import { openControlLease, waitFor } from "./control-lease.ts";
import { rewriteElectronBoundary } from "./rewrite-task-boundary.ts";
import { packageFiles, readRewriteElectron } from "./rewrite-task-package.ts";
import { withRewriteWatch } from "./rewrite-watch.ts";

const [
  mode,
  bin,
  receipt,
  runtime,
  dist,
  caller,
  packageReceipt,
  evidenceRoot,
] = process.argv.slice(2);
assert.ok(
  (mode === "--window-reserved" || mode === "--non-showing") &&
    bin &&
    receipt &&
    runtime &&
    dist &&
    caller &&
    packageReceipt &&
    evidenceRoot,
  "Usage: rewrite-task-history.ts (--window-reserved | --non-showing) <bin> <receipt> <Electron> <dist> <packed caller> <package receipt> <evidence directory>",
);
assert.ok(
  [bin, receipt, runtime, dist, caller, packageReceipt, evidenceRoot].every(
    isAbsolute,
  ),
);
assert.equal(lstatSync(evidenceRoot).mode & 0o077, 0);
const nonShowing = mode === "--non-showing";
const layouts = ["wide", "compact"] as const;
const build = readRewriteBuild(bin, receipt);
const { frozen, verify, scenarioPath } = readRewriteElectron({
  runtime,
  dist,
  driver: caller,
  receiptPath: packageReceipt,
});
const scenario = await loadScenario(scenarioPath);
const passphraseStep = scenario.steps.find(({ id }) => id === "passphrase");
const { text: passphrase } = Schema.decodeUnknownSync(
  Schema.Struct({ text: Schema.NonEmptyString }),
)(passphraseStep?.input);
const profileName = "m48-electron";
const editedTitle = "M48 History card edited";
const report = (data: object) =>
  console.log(
    JSON.stringify({
      boundary: rewriteElectronBoundary,
      launchMode: mode,
      ...data,
    }),
  );
const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => controller.abort(new Error(name)));
const signal = AbortSignal.any([
  controller.signal,
  AbortSignal.timeout(180_000),
]);
const nonShowingEntry = `
const { BrowserWindow } = require("electron");
BrowserWindow.prototype.show = function () {
  process.stdout.write(JSON.stringify({
    kind: "non-showing-window",
    visible: this.isVisible(),
  }) + "\\n");
};
require("./dist/desktop/main.cjs");
`;
const decodeLine = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.String,
    line: Schema.optionalKey(Schema.String),
  }),
);

report({
  kind: "build-receipt",
  electronSource: frozen.source,
  electronHash: frozen.runtime,
  serverSource: build.source,
  dist: frozen.dist,
  driver: frozen.driver,
  scenario: frozen.scenario,
});
await withRewriteSession(
  { build, profileName, passphrase, signal, report },
  async (session) => {
    const root = session.root;
    const app = join(root, "app");
    cpSync(dist, join(app, "dist"), { recursive: true });
    assert.deepEqual(packageFiles(join(app, "dist")), frozen.dist);
    const nonShowingHost = join(app, "non-showing.cjs");
    if (nonShowing) {
      writeFileSync(nonShowingHost, nonShowingEntry, {
        mode: 0o600,
        flag: "wx",
      });
      report({ kind: "non-showing-host", sha256: digest(nonShowingHost) });
    }
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({
        name: "todo-rewrite-harness",
        main: nonShowing ? "non-showing.cjs" : "dist/desktop/main.cjs",
      }),
      { mode: 0o600, flag: "wx" },
    );
    const node = Bun.which("node");
    assert.ok(node);
    const lease = await openControlLease(
      root,
      session.env,
      session.groupEvidence,
    );
    let callerOutput = "";
    function records(kind: string) {
      return callerOutput
        .split("\n")
        .filter((line) => line.endsWith("}"))
        .flatMap((line) => {
          const parsed: unknown = JSON.parse(line);
          const record = decodeLine(parsed);
          if (record.kind === kind) return [parsed];
          if (record.kind === "electron-main" && record.line) {
            const main: unknown = JSON.parse(record.line);
            if (decodeLine(main).kind === kind) return [main];
          }
          return [];
        });
    }
    await withCleanup(
      () =>
        withRewriteWatch({
          session,
          signal,
          report,
          run({ owned, voided }) {
            let child: ReturnType<typeof startGroup> | undefined;
            return {
              async use() {
                child = startGroup(
                  [
                    sandboxExec,
                    "-f",
                    lease.profile,
                    node,
                    caller,
                    runtime,
                    app,
                    scenarioPath,
                  ],
                  {
                    cwd: root,
                    streamStdin: true,
                    env: {
                      ...session.env,
                      CFFIXED_USER_HOME: session.env.HOME ?? "",
                      TODO_ELECTRON_CONTROLS: lease.config,
                      TODO_ELECTRON_SCRATCH_PORT: String(session.port),
                    },
                  },
                );
                const driver = child;
                const pgid = driver.pgid;
                assert.ok(pgid);
                owned.add(pgid);
                const finished = () => !driver.running || voided();
                const untilRecord = async (kind: string, deadline: number) => {
                  await waitFor(
                    () => {
                      callerOutput = driver.stdout;
                      return records(kind).length > 0 || finished();
                    },
                    AbortSignal.any([signal, AbortSignal.timeout(deadline)]),
                  );
                  assert.equal(
                    voided(),
                    false,
                    "Keychain watch voided Electron",
                  );
                  assert.equal(
                    records(kind).length,
                    1,
                    `Expected one ${kind} record`,
                  );
                  return records(kind)[0];
                };
                const controls = Schema.decodeUnknownSync(
                  Schema.Struct({
                    pid: Schema.Int,
                    home: Schema.String,
                    userData: Schema.String,
                    port: Schema.Int,
                    controls: Schema.String,
                  }),
                )(await untilRecord("electron-main-controls", 25_000));
                assert.equal(processText(controls.pid, "comm="), runtime);
                assert.equal(Number(processText(controls.pid, "pgid=")), pgid);
                assert.equal(controls.home, session.env.HOME);
                assert.equal(
                  controls.userData,
                  join(controls.home, "user-data"),
                );
                assert.equal(controls.port, session.port);
                assert.match(
                  controls.controls,
                  /reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM/u,
                );
                assert.match(
                  controls.controls,
                  /inherited: all four controls reproduced/u,
                );
                report({
                  kind: "outside-control-lease",
                  ...(await lease.close()),
                });
                await untilRecord("renderer-loaded", 120_000);
                driver.stdinStream?.end("go\n");
                await waitFor(
                  finished,
                  AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
                );
                assert.equal(voided(), false, "Keychain watch voided Electron");
                const status = await untilAborted(signal, () => driver.exited);
                callerOutput = driver.stdout;
                report({ kind: "caller-exit", ...status });
                assert.equal(status.exitCode, 0, driver.stderr);
                assert.equal(records("external-navigation-refused").length, 1);
                assert.equal(records("history-presentation").length, 2);
                if (nonShowing)
                  assert.deepEqual(records("non-showing-window"), [
                    { kind: "non-showing-window", visible: false },
                  ]);
                assert.equal(
                  readdirSync(controls.userData).some((name) =>
                    name.startsWith("credential-"),
                  ),
                  false,
                );
              },
              async drain() {
                await stopGroup(child?.pgid, session.groupEvidence);
                if (child) {
                  callerOutput = child.stdout;
                  assert.equal(
                    callerOutput.includes(passphrase),
                    false,
                    "Passphrase appeared in window receipt",
                  );
                  assert.doesNotMatch(
                    callerOutput + child.stderr,
                    /(?:ses|tok)_[\da-f]{64}/u,
                  );
                  const home = session.env.HOME;
                  assert.ok(home);
                  for (const layout of layouts) {
                    const source = join(home, `history-${layout}.png`);
                    if (!existsSync(source)) continue;
                    const capture = join(
                      evidenceRoot,
                      `rewrite-harness-mode-history-${layout}.png`,
                    );
                    copyFileSync(source, capture);
                    report({
                      kind: "capture-receipt",
                      layout,
                      path: capture,
                      sha256: digest(capture),
                    });
                  }
                  writeFileSync(
                    join(evidenceRoot, "electron-driver.jsonl"),
                    callerOutput,
                    { flag: "wx", mode: 0o600 },
                  );
                  writeFileSync(
                    join(evidenceRoot, "electron-runtime.stderr"),
                    child.stderr,
                    { flag: "wx", mode: 0o600 },
                  );
                }
              },
            };
          },
        }),
      () => lease.close().then(() => undefined),
      verify,
      () => assert.deepEqual(packageFiles(join(app, "dist")), frozen.dist),
    );

    // Read back the committed Task and History through the build's served OpenAPI.
    async function request(input: Schema.Json) {
      const result = await httpDriver({ session, input, signal });
      const response = Schema.decodeUnknownSync(
        Schema.Struct({
          status: Schema.Literal(200),
          body: Schema.Json,
        }),
      )(result);
      return response.body;
    }
    const { credential } = Schema.decodeUnknownSync(
      Schema.Struct({
        credential: Schema.NonEmptyString,
      }),
    )(
      await request({
        kind: "request",
        method: "POST",
        path: "/auth/sessions",
        json: { passphrase },
      }),
    );
    const readTasks = Schema.decodeUnknownSync(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          title: Schema.String,
          status: Schema.String,
          version: Schema.Int,
        }),
      ),
    );
    const tasks = await request({
      kind: "request",
      method: "GET",
      segments: ["profiles", profileName, "tasks"],
      bearer: credential,
    });
    const task = readTasks(tasks).find(({ title }) => title === editedTitle);
    assert.ok(task);
    assert.equal(task.status, "done");
    assert.equal(task.version, 3);
    const history = await request({
      kind: "request",
      method: "GET",
      segments: ["profiles", profileName, "tasks", task.id, "history"],
      bearer: credential,
    });
    const readEntries = Schema.decodeUnknownSync(
      Schema.Array(
        Schema.Struct({
          outcome: Schema.Literal("committed"),
          event: Schema.Struct({
            kind: Schema.String,
            occurred_at: Schema.String,
          }),
        }),
      ),
    );
    const entries = readEntries(history);
    assert.deepEqual(
      entries.map(({ event }) => event.kind),
      ["TaskCreated", "TaskEdited", "TaskCompleted"],
    );
    const presentation = records("history-presentation");
    const readCards = Schema.decodeUnknownSync(
      Schema.Struct({
        cards: Schema.Array(Schema.Struct({ timestamp: Schema.String })),
      }),
    );
    const timestamps = [...entries]
      .reverse()
      .map(({ event }) => event.occurred_at);
    for (const observation of presentation) {
      assert.deepEqual(
        readCards(observation).cards.map(({ timestamp }) => timestamp),
        timestamps,
      );
    }
    report({ kind: "committed-history", task, history, presentation });
  },
);
