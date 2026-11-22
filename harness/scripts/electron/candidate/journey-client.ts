import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { withCleanup } from "../../../src/cleanup-error.mjs";
import {
  chromiumPipe,
  chromiumWindow,
  decodeScenario,
  electronDriver,
  loadScenario,
  runScenario,
} from "../../../src/index.ts";
import { untilAborted } from "../../../src/process-group.ts";
import { cliDone } from "./cli-requests.ts";
import { waitForEditorCommit } from "./editor-wait.ts";
import {
  activeElementExpression,
  type Focus,
  focusMismatch,
} from "./focus-check.ts";
import {
  boundaries,
  checkboxStep,
  completeSteps,
  conflictSegments,
  dependencySegments,
  fixtureTitle,
  type Journey,
  journeys,
  type Side,
  seriesConflictSegments,
  seriesSteps,
  sessionLabels,
  signIn,
} from "./journeys.ts";

// Drives one build's Electron window through one journey with the role-and-name Driver, inside the
// supervisor's sandbox and after its go-ahead. Usage (the supervisor calls it):
//   bun journey-client.ts <side> <electron> <entry> <renderer index.html> <workspace> <evidence dir> <journey> <seed task id>
const [
  side,
  executable,
  entry,
  renderer,
  workspace,
  evidence,
  journey,
  taskId,
] = process.argv.slice(2) as [
  Side,
  string,
  string,
  string,
  string,
  string,
  Journey,
  string,
];
assert.ok(side === "candidate" || side === "rewrite");
assert.ok(journeys.includes(journey));
const candidate = side === "candidate";
const boundary = boundaries[side];
const flags = [
  "--no-sandbox",
  "--disable-gpu",
  "--remote-debugging-pipe",
  "--use-mock-keychain",
  ...(candidate
    ? ["--enable-logging=stderr", "--v=1", entry]
    : [entry, "--scratch"]),
];
const report = (event: object) =>
  console.log(JSON.stringify({ side, boundary, ...event }));

const fixture = (name: string) =>
  loadScenario(join(workspace, "harness/fixtures/m1-7", `${name}.json`));
const scenarioFor = async (rows: Readonly<Record<string, string>>) => {
  if (journey === "search")
    return decodeScenario({ ...(await fixture("search")), boundary });
  if (journey === "complete") {
    const steps = completeSteps(rows, side);
    return decodeScenario(
      steps
        ? { id: "m1-7-complete-and-reopen", boundary, normalize: [], steps }
        : { ...(await fixture("complete")), boundary },
    );
  }
  if (
    journey === "conflict" ||
    journey === "conflict-series" ||
    journey === "dependency"
  )
    throw new Error("The conflict and dependency journeys run in segments");
  return decodeScenario({
    id: `p1-${journey}-${side}`,
    boundary,
    normalize: [],
    steps: seriesSteps(side, journey, rows),
  });
};
const setup = candidate
  ? undefined
  : decodeScenario({ id: "sign-in", boundary, normalize: [], steps: signIn });

writeFileSync(
  join(evidence, "spawn.consumed"),
  "single Electron Driver launch for this side\n",
  { flag: "wx", mode: 0o600 },
);
const child = spawn(executable, flags, {
  stdio: ["ignore", "pipe", "inherit", "pipe", "pipe"],
});
report({ kind: "electron-main", pid: child.pid, argv: [executable, ...flags] });
const closed = Promise.withResolvers<{
  exitCode: number | null;
  signal: NodeJS.Signals | null;
}>();
child.once("error", closed.reject);
child.once("close", (exitCode, signal) => closed.resolve({ exitCode, signal }));
void closed.promise.catch(() => undefined);
const pipe = chromiumPipe({
  read: child.stdio[4] as never,
  write: child.stdio[3] as never,
});
const loaded = Promise.withResolvers<void>();
let loadedAt = Date.now();
createInterface({ input: child.stdout as NodeJS.ReadableStream }).on(
  "line",
  (line) => {
    process.stdout.write(`${line}\n`);
    try {
      if (JSON.parse(line).kind === "renderer-loaded") {
        loadedAt = Date.now();
        loaded.resolve();
      }
    } catch {}
  },
);
const permission = Promise.withResolvers<void>();
void permission.promise.catch(() => undefined);
// The supervisor talks to this client on its stdin, one line at a time: `go` first, then the answer to each
// request the client made (`cli-done <n>`), so a journey can wait for the world to change between two steps.
const lines = createInterface({ input: process.stdin });
const inbox: string[] = [];
const waiting: { resolve(line: string): void; reject(error: Error): void }[] =
  [];
let inputClosed = false;
lines.on("line", (line) => {
  const next = waiting.shift();
  if (next) next.resolve(line);
  else inbox.push(line);
});
lines.once("close", () => {
  inputClosed = true;
  permission.reject(new Error("Driver permission pipe closed"));
  for (const next of waiting.splice(0))
    next.reject(new Error("The supervisor's pipe closed"));
});
const nextLine = () =>
  new Promise<string>((resolve, reject) => {
    const queued = inbox.shift();
    if (queued !== undefined) resolve(queued);
    else if (inputClosed) reject(new Error("The supervisor's pipe closed"));
    else waiting.push({ resolve, reject });
  });
void nextLine().then((line) => {
  if (line === "go") permission.resolve();
  else permission.reject(new Error("Driver permission withheld"));
});
let requests = 0;
// Ask the supervisor to run a public CLI call and wait until it has (it stops the arm if the call fails).
async function external(argv: readonly string[]) {
  requests += 1;
  report({ kind: "cli-request", n: requests, argv });
  const reply = await untilAborted(AbortSignal.timeout(20_000), nextLine);
  assert.equal(reply, cliDone(requests), `The reply to request ${requests}`);
}

await withCleanup(
  async () => {
    const readiness = AbortSignal.timeout(30_000);
    await untilAborted(readiness, () =>
      Promise.race([
        loaded.promise,
        closed.promise.then(() => {
          throw new Error("Electron ended before renderer-loaded");
        }),
      ]),
    );
    await untilAborted(readiness, () => permission.promise);
    const signal = AbortSignal.timeout(35_000);
    const send = (
      method: string,
      params: never,
      active: AbortSignal,
      sessionId?: string,
    ) =>
      pipe.send(
        method,
        params,
        AbortSignal.any([active, AbortSignal.timeout(5000)]),
        sessionId,
      );
    const page = await chromiumWindow(
      send as never,
      pathToFileURL(renderer),
      signal,
    );
    const desktop = electronDriver(6000);
    const driver = (context: { input?: { kind?: string } }) =>
      context.input?.kind === "editor-version"
        ? waitForEditorCommit({
            context: context as never,
            page: page as never,
            driver: desktop as never,
            taskId,
          })
        : desktop(context as never);
    async function capture(name: string) {
      const result = (await page.command(
        "Page.captureScreenshot",
        { format: "png" },
        signal,
      )) as { data: string };
      const bytes = Buffer.from(result.data, "base64");
      assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      writeFileSync(join(evidence, `${name}.png`), bytes, { mode: 0o600 });
      report({
        kind: "capture",
        name,
        width: bytes.readUInt32BE(16),
        height: bytes.readUInt32BE(20),
      });
    }
    const checked = async (scenario: ReturnType<typeof decodeScenario>) => {
      const result = await runScenario(
        { ...scenario, boundary },
        {
          signal,
          drivers: { electron: driver as never },
          withSession: (use) => use({ window: page } as never),
        },
      );
      writeFileSync(
        join(evidence, `${scenario.id}.json`),
        `${JSON.stringify(result, null, 2)}\n`,
        { mode: 0o600 },
      );
      report({
        kind: "scenario",
        id: scenario.id,
        status: result.kind,
        steps: result.steps.length,
      });
      if (result.kind !== "passed") {
        const elements = await page.elements(signal);
        writeFileSync(
          join(evidence, `${scenario.id}.ax.json`),
          `${JSON.stringify(
            elements.map(({ role, name }) => ({ role, name })),
            null,
            2,
          )}\n`,
          { mode: 0o600 },
        );
        await capture(`${scenario.id}-failed`);
        return false;
      }
      await capture(scenario.id);
      return true;
    };
    if (setup && !(await checked(setup))) {
      process.exitCode = 2;
      return;
    }
    // Candidate 15's row buttons have no label: their name is their content, resolved here by the Task's title.
    // The list is drawn after the first read, so the row is waited for (candidate only; the rewrite's rows are
    // named `Open <title>`).
    const wanted =
      journey === "search" || journey === "complete"
        ? fixtureTitle
        : sessionLabels.title(journey);
    const resolveRows = async () => {
      const elements = await page.elements(signal);
      const found: Record<string, string> = {};
      for (const title of [fixtureTitle, sessionLabels.title(journey)]) {
        const names = elements
          .filter(
            (e) =>
              e.role === "button" &&
              e.name.includes(title) &&
              !/^(Complete|Reopen|Open|Task actions for) /u.test(e.name),
          )
          .map((e) => e.name);
        if (names.length === 1) found[title] = names[0] as string;
      }
      return found;
    };
    let rows = await resolveRows();
    const listed = Date.now() + 10_000;
    let polls = 1;
    while (candidate && !rows[wanted] && Date.now() < listed) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      rows = await resolveRows();
      polls += 1;
    }
    // When the row was found, in ms after the host's renderer-loaded receipt (the evidence for the list-renders-late reading).
    report({
      kind: "row-timing",
      wanted,
      found: rows[wanted] !== undefined,
      polls,
      afterRendererLoadedMs: Date.now() - loadedAt,
    });
    report({ kind: "rows", rows });
    if (
      journey === "conflict" ||
      journey === "conflict-series" ||
      journey === "dependency"
    ) {
      let part = 0;
      const segments =
        journey === "conflict-series"
          ? seriesConflictSegments(side, rows)
          : journey === "dependency"
            ? dependencySegments(side, rows)
            : conflictSegments(side, rows);
      for (const segment of segments) {
        if ("cli" in segment) {
          await external(segment.cli);
          continue;
        }
        if ("checkbox" in segment) {
          // The row is drawn after a search and a render: look for it for a moment, and take the one whose name starts with the title.
          const until = Date.now() + 4000;
          let names: string[] = [];
          do {
            names = (await page.elements(signal))
              .filter(
                (element) =>
                  element.role === "checkbox" &&
                  element.name.startsWith(segment.checkbox),
              )
              .map((element) => element.name);
            if (names.length !== 1)
              await new Promise((resolve) => setTimeout(resolve, 100));
          } while (names.length !== 1 && Date.now() < until);
          report({ kind: "checkbox", title: segment.checkbox, names });
          part += 1;
          const scenario = decodeScenario({
            id: `p1-${journey}-${side}-${part}`,
            boundary,
            normalize: [],
            steps: [
              checkboxStep(`check-${part}`, names[0] ?? segment.checkbox),
            ],
          });
          if (names.length !== 1 || !(await checked(scenario))) {
            process.exitCode = 2;
            break;
          }
          continue;
        }
        if ("key" in segment) {
          for (const type of ["keyDown", "keyUp"])
            await page.command(
              "Input.dispatchKeyEvent",
              {
                type,
                key: "Escape",
                code: "Escape",
                windowsVirtualKeyCode: 27,
              },
              signal,
            );
          report({ kind: "key", key: segment.key });
          continue;
        }
        if ("focus" in segment) {
          // Focus lands after the render that moved it: look for it for a moment before saying it is elsewhere.
          const until = Date.now() + 2000;
          let actual: Focus | undefined;
          let why: string | undefined;
          do {
            const read = (await page.command(
              "Runtime.evaluate",
              { expression: activeElementExpression, returnByValue: true },
              signal,
            )) as { result?: { value?: Focus } };
            actual = read.result?.value;
            why = focusMismatch(actual, segment.focus);
            if (why) await new Promise((resolve) => setTimeout(resolve, 50));
          } while (why && Date.now() < until);
          report({
            kind: "focus",
            expected: segment.focus,
            actual,
            held: !why,
          });
          if (why) {
            await capture(`p1-conflict-${side}-focus-failed`);
            process.exitCode = 2;
            break;
          }
          continue;
        }
        part += 1;
        const scenario = decodeScenario({
          id: `p1-${journey}-${side}-${part}`,
          boundary,
          normalize: [],
          steps: segment.steps,
        });
        if (!(await checked(scenario))) {
          process.exitCode = 2;
          break;
        }
      }
    } else if (!(await checked(await scenarioFor(rows)))) process.exitCode = 2;
  },
  () => pipe.close(),
  () => (child.stdio[3] as unknown as { end(): void }).end(),
  () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  },
  async () =>
    report({
      kind: "electron-exit",
      ...(await untilAborted(AbortSignal.timeout(4000), () => closed.promise)),
    }),
  () => {
    lines.close();
    process.stdin.pause();
  },
);
