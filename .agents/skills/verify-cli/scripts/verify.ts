#!/usr/bin/env bun

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

const SYNTHETIC_PASSPHRASE = "verify-cli-scratch-passphrase-2026";
const SECRET_PATTERN = /(?:ses|tok)_[\da-f]{64}/gu;

interface TranscriptEntry {
  readonly step: string;
  readonly argv: readonly string[];
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly durationMs: number;
  readonly stdout: string;
  readonly stderr: string;
}

function usage(): string {
  return [
    "Usage: verify.ts [--bin-dir <dir>] [--evidence-dir <dir>] [--help]",
    "",
    "Runs an isolated scratch CLI + on-demand todo-server verification drive under §5 sandbox-exec.",
    "Requires an exclusive PORT 14310 lease for the §5 preflight isolation controls.",
    "",
    "Options:",
    "  --bin-dir <dir>       Directory containing todo, todo-server, libtodo-sqlite3.dylib",
    "                        (defaults to $TODO_BIN_DIR or <repo>/.scratch/bin)",
    "  --evidence-dir <dir>  Durable evidence output dir outside scratch temp",
    "                        (defaults to <repo>/.scratch/evidence/verify-cli-<utc>)",
    "  --help                Show this help and exit 0",
  ].join("\n");
}

function parseArgs(argv: readonly string[]) {
  let binDir: string | undefined;
  let evidenceDir: string | undefined;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--bin-dir") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--bin-dir requires a directory argument");
      }
      binDir = next;
      i += 1;
    } else if (arg?.startsWith("--bin-dir=")) {
      binDir = arg.slice("--bin-dir=".length);
    } else if (arg === "--evidence-dir") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("--evidence-dir requires a directory argument");
      }
      evidenceDir = next;
      i += 1;
    } else if (arg?.startsWith("--evidence-dir=")) {
      evidenceDir = arg.slice("--evidence-dir=".length);
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  return { binDir, evidenceDir, help };
}

function utcStamp(): string {
  return new Date()
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "Z");
}

function resolveRepoRoot(): string {
  return realpathSync(
    execFileSync("/usr/bin/git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
}

function redactText(text: string): string {
  return text
    .replaceAll(SYNTHETIC_PASSPHRASE, "[REDACTED_PASSPHRASE]")
    .replace(SECRET_PATTERN, "[REDACTED_CREDENTIAL]");
}

function assertNoSecrets(text: string, label: string): void {
  if (text.includes(SYNTHETIC_PASSPHRASE)) {
    throw new Error(`Synthetic passphrase leaked in ${label}`);
  }
  if (SECRET_PATTERN.test(text)) {
    SECRET_PATTERN.lastIndex = 0;
    throw new Error(`Bearer credential pattern leaked in ${label}`);
  }
  SECRET_PATTERN.lastIndex = 0;
}

function lsofPortPids(port: number): number[] {
  const probe = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"],
    { encoding: "utf8", timeout: 5_000 },
  );
  return (probe.stdout ?? "")
    .split("\n")
    .filter((line) => /^p\d+$/u.test(line))
    .map((line) => Number(line.slice(1)));
}

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  if (process.env.TODO_PORT_TRAP === "1") {
    throw new Error(
      "Refusing verify-cli run under TODO_PORT_TRAP=1 (port-free test trap prohibits §5 isolation controls on port 14310)",
    );
  }
  if (process.env.TODO_PORT === "4310" || process.env.TODO_PORT === "14310") {
    throw new Error(`Refusing forbidden TODO_PORT=${process.env.TODO_PORT}`);
  }
  const initial14310 = lsofPortPids(14310);
  if (initial14310.length > 0) {
    throw new Error(
      `Refusing launch: port 14310 already held by PID(s) ${initial14310.join(", ")}`,
    );
  }

  const repoRoot = resolveRepoRoot();
  const binDir = resolve(
    repoRoot,
    opts.binDir ?? process.env.TODO_BIN_DIR ?? join(repoRoot, ".scratch/bin"),
  );
  const cliBin = join(binDir, "todo");
  const serverBin = join(binDir, "todo-server");
  const engineLib = join(binDir, "libtodo-sqlite3.dylib");
  for (const required of [cliBin, serverBin, engineLib]) {
    if (!existsSync(required)) {
      throw new Error(
        `Missing compiled artifact ${required}. Run pnpm compile or pass --bin-dir.`,
      );
    }
  }

  const darwinTemp = realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim(),
  );
  const evidenceDir = resolve(
    repoRoot,
    opts.evidenceDir ??
      join(repoRoot, ".scratch/evidence", `verify-cli-${utcStamp()}`),
  );
  if (evidenceDir === darwinTemp || evidenceDir.startsWith(`${darwinTemp}/`)) {
    throw new Error(
      `--evidence-dir must live outside scratch temp (${darwinTemp}), got ${evidenceDir}`,
    );
  }
  mkdirSync(evidenceDir, { recursive: true, mode: 0o700 });

  // Run read-only doctor first and persist receipt.
  const doctorScript = join(import.meta.dirname, "doctor.ts");
  const doctorRun = spawnSync(
    process.execPath,
    ["--no-install", doctorScript, "--bin-dir", binDir, "--json"],
    { cwd: repoRoot, encoding: "utf8", timeout: 15_000 },
  );
  writeFileSync(
    join(evidenceDir, "doctor.json"),
    doctorRun.stdout || `${JSON.stringify({ exitCode: doctorRun.status })}\n`,
    { mode: 0o600 },
  );
  if (doctorRun.status !== 0) {
    throw new Error(
      `verify-cli doctor failed (exit ${String(doctorRun.status)}): ${doctorRun.stderr || doctorRun.stdout}`,
    );
  }

  const [
    { openControlLease },
    { sandboxExec },
    { withScratch, protectScratch },
    { runGroup },
    { launchIdentity, ownsGroup, stopDetachedGroups },
    { databaseHolders, stopSessionServers },
    { loopbackPort },
    { requireEmptyGroup, requireReleasedListener },
    { withCleanup },
  ] = await Promise.all([
    import("../../../../harness/scripts/electron/control-lease.ts"),
    import("../../../../harness/src/isolation.ts"),
    import("../../../../harness/src/scratch.ts"),
    import("../../../../harness/src/process-group.ts"),
    import("../../../../harness/src/cli/owned-groups.ts"),
    import("../../../../harness/src/cli/session-servers.ts"),
    import("../../../../harness/src/listener.ts"),
    import("../../../../harness/src/rewrite/process-evidence.ts"),
    import("../../../../harness/src/cleanup-error.mjs"),
  ]);

  const controller = new AbortController();
  const onSignal = (sig: NodeJS.Signals) => {
    controller.abort(new Error(`Interrupted by ${sig}`));
  };
  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(120_000),
  ]);

  let capturedScratchRoot = "";
  let capturedServerPort = 0;
  const ownedGroups = new Set<number>();
  const transcript: TranscriptEntry[] = [];
  const receipts: Record<string, unknown> = {};

  await withScratch("verify-cli", async (scratchRoot, scratchEnv, cleanup) => {
    capturedScratchRoot = scratchRoot;
    const dbPath = join(scratchRoot, "t.db");
    assert.ok(
      Buffer.byteLength(`${dbPath}.sock`) < 104,
      `Unix socket path exceeds 103 bytes: ${dbPath}.sock`,
    );
    const cliEnv: Record<string, string> = {
      ...scratchEnv,
      TODO_DB: dbPath,
      TODO_PORT: "0",
    };

    const groupEvidence = (
      pgid: number,
      remaining: number,
      unreaped: number,
    ) => {
      ownedGroups.add(pgid);
      assert.equal(
        remaining + unreaped,
        0,
        `Owned process group ${pgid} retained ${remaining} live and ${unreaped} unreaped processes`,
      );
    };

    const lease = await openControlLease(
      scratchRoot,
      cliEnv,
      groupEvidence,
      "outside-electron",
    );
    const launches: ReturnType<typeof launchIdentity>[] = [];

    await withCleanup(
      async () => {
        const controls = JSON.parse(lease.config) as {
          readonly command: string;
          readonly args: readonly string[];
        };
        const preflight = await runGroup(
          [
            sandboxExec,
            "-f",
            lease.profile,
            controls.command,
            ...controls.args,
          ],
          {
            cwd: scratchRoot,
            env: scratchEnv,
            timeoutMs: 15_000,
            signal,
            evidence: groupEvidence,
          },
        );
        assert.equal(preflight.exitCode, 0, preflight.stderr);
        assert.match(
          preflight.stdout,
          /direct: reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM/u,
        );
        assert.match(
          preflight.stdout,
          /inherited: all four controls reproduced/u,
        );
        await lease.close();

        const runCli = async (
          step: string,
          argv: readonly string[],
          stdin?: string,
        ) => {
          const launch = launchIdentity(cleanup, launches.length);
          launches.push(launch);
          const started = performance.now();
          let promise: ReturnType<typeof runGroup>;
          try {
            promise = runGroup(
              [sandboxExec, "-f", lease.profile, cliBin, ...argv],
              {
                cwd: scratchRoot,
                env: cliEnv,
                timeoutMs: 25_000,
                signal,
                launchFd: launch.fd,
                owns: (pgid) => ownsGroup(launch, pgid),
                evidence: groupEvidence,
                ...(stdin !== undefined ? { stdin } : {}),
                onStopFailure: (pgid) => {
                  launch.unverified.add(pgid);
                },
              },
            );
          } finally {
            launch.close();
          }
          const result = await promise;
          const durationMs = Math.round(performance.now() - started);
          transcript.push({
            step,
            argv,
            exitCode: result.exitCode,
            signal: result.signal,
            durationMs,
            stdout: redactText(result.stdout),
            stderr: redactText(result.stderr),
          });
          return { result, launch };
        };

        const parseJson = (
          raw: string,
          label: string,
        ): Record<string, unknown> => {
          const trimmed = raw.trim();
          assert.ok(trimmed.length > 0, `Empty JSON stdout for ${label}`);
          return JSON.parse(trimmed) as Record<string, unknown>;
        };

        // 1. --version
        const ver = await runCli("version", ["--version"]);
        assert.equal(ver.result.exitCode, 0, ver.result.stderr);
        assert.match(
          ver.result.stdout.trim(),
          /^todo 0\.1\.0 build=\S+ contract=[0-9a-f]{64}$/u,
        );

        // 2. init (auto-starts sibling todo-server)
        const init = await runCli(
          "init",
          [
            "init",
            "--profile",
            "default",
            "--password-stdin",
            "--format",
            "json",
          ],
          `${SYNTHETIC_PASSPHRASE}\n`,
        );
        assert.equal(init.result.exitCode, 0, init.result.stderr);
        const initJson = parseJson(init.result.stdout, "init");
        assert.equal(initJson.status, "initialized");
        receipts.init = initJson;

        for (const pgid of databaseHolders(dbPath).keys()) {
          ownedGroups.add(pgid);
          const port = loopbackPort(pgid);
          if (port !== undefined) {
            assert.notEqual(port, 4310);
            assert.notEqual(port, 14310);
            capturedServerPort = port;
          }
        }
        assert.ok(
          capturedServerPort > 0,
          "Expected auto-started sibling todo-server ephemeral loopback port",
        );

        // 3. login
        const login = await runCli(
          "login",
          [
            "login",
            "--profile",
            "default",
            "--password-stdin",
            "--format",
            "json",
          ],
          `${SYNTHETIC_PASSPHRASE}\n`,
        );
        assert.equal(login.result.exitCode, 0, login.result.stderr);
        const loginJson = parseJson(login.result.stdout, "login");
        assert.equal(loginJson.profile, "default");
        receipts.login = loginJson;

        // 4. whoami
        const whoami = await runCli("whoami", [
          "whoami",
          "--profile",
          "default",
          "--format",
          "json",
        ]);
        assert.equal(whoami.result.exitCode, 0, whoami.result.stderr);
        const whoamiJson = parseJson(whoami.result.stdout, "whoami");
        assert.equal(whoamiJson.profile, "default");
        receipts.whoami = whoamiJson;

        // 5. add
        const add = await runCli("add", [
          "add",
          "Verify CLI anchor task",
          "--priority",
          "P2",
          "--energy",
          "2",
          "--project",
          "VerifyAlpha",
          "--tag",
          "smoke",
          "--format",
          "json",
        ]);
        assert.equal(add.result.exitCode, 0, add.result.stderr);
        const addJson = parseJson(add.result.stdout, "add");
        const taskObj = (addJson.task ?? addJson) as Record<string, unknown>;
        const taskId = String(taskObj.id ?? "");
        assert.ok(
          isAbsolute(`/${taskId}`) && taskId.length > 0,
          "Missing task id",
        );
        assert.equal(taskObj.version, 1);
        receipts.add = addJson;

        // 6. list with filters + text search
        const list = await runCli("list", [
          "list",
          "--profile",
          "default",
          "--project",
          "VerifyAlpha",
          "--tag",
          "smoke",
          "--text",
          "anchor",
          "--format",
          "json",
        ]);
        assert.equal(list.result.exitCode, 0, list.result.stderr);
        const listJson = parseJson(list.result.stdout, "list");
        const listTasks = (listJson.tasks ?? []) as Array<
          Record<string, unknown>
        >;
        assert.equal(
          listTasks.some((t) => String(t.id) === taskId),
          true,
          "Created task missing from filtered list output",
        );
        receipts.list = listJson;

        // 7. edit at Version 1 -> Version 2
        const edit = await runCli("edit", [
          "edit",
          taskId,
          "--title",
          "Verify CLI edited task",
          "--expected-version",
          "1",
          "--format",
          "json",
        ]);
        assert.equal(edit.result.exitCode, 0, edit.result.stderr);
        const editJson = parseJson(edit.result.stdout, "edit");
        const editedTask = (editJson.task ?? editJson) as Record<
          string,
          unknown
        >;
        assert.equal(editedTask.version, 2);
        receipts.edit = editJson;

        // 8. stale OCC edit -> exit 4
        const stale = await runCli("edit-stale-conflict", [
          "edit",
          taskId,
          "--title",
          "Stale edit should conflict",
          "--expected-version",
          "1",
          "--format",
          "json",
        ]);
        assert.equal(
          stale.result.exitCode,
          4,
          `Expected exit 4, got ${String(stale.result.exitCode)}`,
        );
        const staleJson = parseJson(
          stale.result.stdout.trim()
            ? stale.result.stdout
            : stale.result.stderr,
          "edit-stale-conflict",
        );
        assert.equal(staleJson.code, "occ_conflict");
        receipts.staleConflict = staleJson;

        // 9. done at Version 2 -> Version 3
        const done = await runCli("done", [
          "done",
          taskId,
          "--expected-version",
          "2",
          "--format",
          "json",
        ]);
        assert.equal(done.result.exitCode, 0, done.result.stderr);
        const doneJson = parseJson(done.result.stdout, "done");
        const doneTask = (doneJson.task ?? doneJson) as Record<string, unknown>;
        assert.equal(doneTask.status, "done");
        assert.equal(doneTask.version, 3);
        receipts.done = doneJson;

        // 10. show readback
        const show = await runCli("show", ["show", taskId, "--format", "json"]);
        assert.equal(show.result.exitCode, 0, show.result.stderr);
        const showJson = parseJson(show.result.stdout, "show");
        const showTask = (showJson.task ?? showJson) as Record<string, unknown>;
        assert.equal(showTask.title, "Verify CLI edited task");
        assert.equal(showTask.status, "done");
        assert.equal(showTask.version, 3);
        receipts.show = showJson;

        // 11. history readback (verifies SQLite op_log projection)
        const history = await runCli("history", [
          "history",
          taskId,
          "--format",
          "json",
        ]);
        assert.equal(history.result.exitCode, 0, history.result.stderr);
        const historyJson = parseJson(history.result.stdout, "history");
        const entries = (historyJson.entries ?? []) as Array<
          Record<string, unknown>
        >;
        const committedKinds = entries
          .filter((entry) => entry.outcome === "committed")
          .map(
            (entry) =>
              (entry.event as Record<string, unknown> | undefined)?.kind,
          );
        assert.ok(committedKinds.includes("TaskCreated"));
        assert.ok(committedKinds.includes("TaskEdited"));
        assert.ok(committedKinds.includes("TaskCompleted"));
        assert.equal(
          entries.some((entry) => entry.outcome === "rejected"),
          true,
          "Expected rejected OCC conflict entry in History",
        );
        receipts.history = historyJson;

        const transcriptText = `${transcript.map((e) => JSON.stringify(e)).join("\n")}\n`;
        const receiptsText = `${JSON.stringify(receipts, null, 2)}\n`;
        assertNoSecrets(transcriptText, "transcript.jsonl");
        assertNoSecrets(receiptsText, "receipts.json");

        writeFileSync(join(evidenceDir, "transcript.jsonl"), transcriptText, {
          mode: 0o600,
        });
        writeFileSync(join(evidenceDir, "receipts.json"), receiptsText, {
          mode: 0o600,
        });
      },
      () => lease.close().then(() => undefined),
      () => stopDetachedGroups(cleanup, launches, groupEvidence),
      () => stopSessionServers(cleanup, dbPath, groupEvidence),
      () =>
        protectScratch(scratchRoot, () => {
          for (const pgid of ownedGroups) {
            requireEmptyGroup(pgid);
          }
          if (capturedServerPort > 0) {
            requireReleasedListener(capturedServerPort);
          }
          assert.deepEqual(
            lsofPortPids(14310),
            [],
            "Port 14310 remained bound after verify-cli teardown",
          );
        }),
    );
  });

  // Verify scratch cleaned up and durable evidence survived.
  assert.equal(
    existsSync(capturedScratchRoot),
    false,
    `Scratch root survived cleanup: ${capturedScratchRoot}`,
  );
  const expectedArtifacts = [
    "doctor.json",
    "transcript.jsonl",
    "receipts.json",
  ];
  const artifactStats: Record<string, number> = {};
  for (const name of expectedArtifacts) {
    const full = join(evidenceDir, name);
    assert.equal(existsSync(full), true, `Missing durable artifact ${full}`);
    const info = statSync(full);
    assert.ok(info.size > 0, `Empty durable artifact ${full}`);
    artifactStats[name] = info.size;
  }

  const summary = {
    skill: "verify-cli",
    status: "pass",
    binDir,
    evidenceDir,
    serverPort: capturedServerPort,
    ownedGroups: [...ownedGroups],
    stepsExecuted: transcript.length,
    scratchCleaned: !existsSync(capturedScratchRoot),
    artifacts: artifactStats,
    port14310Free: lsofPortPids(14310).length === 0,
  };
  const summaryPath = join(evidenceDir, "summary.json");
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, {
    mode: 0o600,
  });
  assert.equal(existsSync(summaryPath), true);
  assert.ok(lstatSync(dirname(evidenceDir)).isDirectory());

  process.stdout.write(`PASS; evidence survived cleanup (${evidenceDir})\n`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    const message =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`verify-cli failed: ${message}\n`);
    process.exitCode = 1;
  },
);
