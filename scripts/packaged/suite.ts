// The packaged phase of the clean-clone gate: builds every binary and fixture the
// env-gated tests need, then runs every env-gated test file under the section 5
// profile, and fails on any skip, failure or missing report.
//
//   bun scripts/packaged/suite.ts <stage> --root <clone> [--work <temp root>]
//
// Stages: check (manifest against tree, no builds), controls, build, run, all.
// Exit codes: 0 pass; 2 usage or setup; 3 DISK STOP; 4 disk hold under 30 GiB;
// 10 manifest or file list; 11 isolation profile or controls; 12 build;
// 13 a test failed, skipped or left no report; 14 a process group or listener
// survived.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildAll } from "./build.ts";
import { checkManifest } from "./check.ts";
import { contextFor, Exit } from "./context.ts";
import { missingArtifacts, resolveEnvironment } from "./env.ts";
import { renderProfile } from "./isolation.ts";
import { loadManifest, MANIFEST_PATH } from "./manifest.ts";
import { census, childEnvironment, runGroup, startedAny } from "./process.ts";
import { runFiles } from "./run.ts";
import { summarize } from "./summary.ts";

const [stage, ...rest] = process.argv.slice(2);
const option = (name: string) => {
  const at = rest.indexOf(name);
  return at < 0 ? undefined : rest[at + 1];
};
const rootArg = option("--root");
const workArg = option("--work");
const stages = ["check", "controls", "build", "run", "all"];
if (!stage || !stages.includes(stage) || !rootArg) {
  console.error(
    `usage: suite.ts <${stages.join("|")}> --root <clone> [--work <temp root>]`,
  );
  process.exit(Exit.setup);
}
const root = resolve(rootArg);
const say = (text: string) => console.log(`packaged: ${text}`);

function leftovers() {
  const left = census();
  const lines = [...left.groups, ...left.listeners];
  for (const line of lines) say(`left behind: ${line}`);
  return lines.length;
}

function stop(code: number, text: string): never {
  say(`${text}`);
  // A red run must still report what it left behind; the exit code stays code.
  if (code !== Exit.census && startedAny()) leftovers();
  process.exit(code);
}

if (!existsSync(join(root, MANIFEST_PATH)))
  stop(
    Exit.manifest,
    `${MANIFEST_PATH} is absent: this commit predates the packaged suite; merge the line that carries it, then gate again`,
  );
const manifest = loadManifest(root);

async function check() {
  const failures = checkManifest(root, manifest);
  for (const failure of failures) say(failure);
  if (failures.length > 0)
    stop(
      Exit.manifest,
      `manifest check FAILED with ${failures.length} problem(s)`,
    );
  say(
    `manifest ok: ${Object.keys(manifest.files).length} files, ${Object.keys(manifest.env).length} variables, ${Object.keys(manifest.builds).length} builds`,
  );
}

if (stage === "check") {
  await check();
  process.exit(Exit.ok);
}

if (!workArg) stop(Exit.setup, `stage ${stage} needs --work`);
const ctx = contextFor(root, resolve(workArg));
for (const directory of [ctx.home, ctx.tmp])
  mkdirSync(directory, { recursive: true, mode: 0o700 });

function diskGuard() {
  const guard = spawnSync(
    "/bin/sh",
    [join(root, "scripts/disk-guard.sh"), "batch"],
    {
      encoding: "utf8",
    },
  );
  say(guard.stdout.trim() || guard.stderr.trim());
  if (guard.status === 3) process.exit(Exit.diskStop);
  if (guard.status === 4) process.exit(Exit.diskHold);
  if (guard.status !== 0) stop(Exit.setup, `disk-guard exit ${guard.status}`);
}

const profile = renderProfile(root, ctx.work);
if (!profile.ok) stop(Exit.isolation, profile.detail);
say(`isolation profile sha256 ok: ${profile.path}`);

const node = Bun.which("node");
if (!node) stop(Exit.isolation, "node is not on PATH; the controls need it");

async function controls() {
  if (!profile.ok || !node) return;
  const log = join(ctx.logs, "controls.log");
  mkdirSync(ctx.logs, { recursive: true });
  const ended = await runGroup(
    node,
    [join(root, "scripts/packaged/controls.mjs"), profile.path, profile.home],
    { cwd: root, env: childEnvironment({}), log, timeoutMs: 120000 },
  );
  const text = await Bun.file(log).text();
  if (ended.code !== 0 || ended.timedOut) {
    console.log(text);
    stop(Exit.isolation, `isolation controls FAILED (exit ${ended.code})`);
  }
  say("isolation controls passed: 1 to 5, with node");
}

async function build() {
  const failures = await buildAll(ctx, manifest);
  for (const failure of failures) say(failure);
  if (failures.length > 0)
    stop(Exit.build, `build FAILED with ${failures.length} problem(s)`);
}

async function run() {
  if (!profile.ok || !node) return;
  const environment = resolveEnvironment(ctx, manifest, profile.path, node);
  const missing = missingArtifacts(ctx, manifest, environment);
  for (const line of missing) say(line);
  if (missing.length > 0)
    stop(
      Exit.build,
      `${missing.length} variable(s) point at an artifact no build made`,
    );
  for (const entry of Object.values(manifest.files))
    try {
      unlinkSync(join(ctx.reports, `${entry.id}.json`));
    } catch {}
  const rows = await runFiles(ctx, manifest, profile.path, environment, (row) =>
    say(
      `${row.id} passed=${row.passed} failed=${row.failed} skipped=${row.skipped} rc=${row.code}${row.problem ? ` !! ${row.problem}` : ""}`,
    ),
  );
  const summary = summarize(rows);
  for (const line of summary.lines) console.log(line);
  if (!summary.ok) stop(Exit.tests, "tests FAILED: see the !! lines above");
}

function afterwards() {
  if (leftovers() > 0)
    stop(Exit.census, "census FAILED: a process group or listener survived");
  say("census clean: no process group or listener left");
}

if (stage === "all") {
  await check();
  diskGuard();
  await controls();
  await build();
  await run();
  afterwards();
  say("PASS");
} else if (stage === "controls") await controls();
else if (stage === "build") {
  diskGuard();
  await build();
} else if (stage === "run") {
  await run();
  afterwards();
}
