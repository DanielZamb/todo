import assert from "node:assert/strict";
import { copyFileSync, existsSync, lstatSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type GroupEvidence,
  runGroup,
  type startGroup,
} from "../../../src/process-group.ts";
import { digest } from "../../../src/rewrite/build.ts";
import { formatWave1MarkdownTable, type Wave1Summary } from "./summary.ts";

/** Verify sandbox isolation controls before launching the scratch server. */
export async function verifySandboxedControls(options: {
  readonly sandbox: readonly string[];
  readonly leaseConfig: string;
  readonly root: string;
  readonly privateEnv: Record<string, string>;
  readonly signal: AbortSignal;
  readonly groupEvidence: GroupEvidence;
  readonly report: (event: object) => void;
}): Promise<void> {
  const preflight = JSON.parse(options.leaseConfig) as {
    command: string;
    args: string[];
  };
  const controls = await runGroup(
    [...options.sandbox, preflight.command, ...preflight.args],
    {
      cwd: options.root,
      env: options.privateEnv,
      timeoutMs: 15_000,
      signal: options.signal,
      evidence: options.groupEvidence,
    },
  );
  options.report({ kind: "server-controls", ...controls });
  assert.equal(controls.exitCode, 0);
  assert.match(
    controls.stdout,
    /direct: reserved port EPERM, external EPERM, ephemeral connected, protected marker path resolution EPERM/u,
  );
  assert.match(controls.stdout, /inherited: all four controls reproduced/u);
}

/** Validate secret redaction and write stdout/stderr logs for one child process group. */
export function saveSanitizedLogs(options: {
  readonly name: string;
  readonly child: ReturnType<typeof startGroup>;
  readonly driverOutput: readonly Buffer[];
  readonly passphrase: string;
  readonly write: (file: string, value: string | Uint8Array) => void;
}): void {
  const raw = options.child.readBytes();
  if (options.name === "driver") {
    raw.stdoutBytes = Buffer.concat(options.driverOutput);
  }
  for (const bytes of [raw.stdoutBytes, raw.stderrBytes]) {
    const text = bytes.toString("utf8");
    assert.ok(!text.includes(options.passphrase));
    assert.doesNotMatch(text, /(?:ses|tok)_[\da-f]{64}/u);
  }
  options.write(`${options.name}.stdout`, raw.stdoutBytes);
  options.write(`${options.name}.stderr`, raw.stderrBytes);
}

/** Copy diagnostic SQLite recordings out of scratch HOME into the output folder. */
export function copyDiagnosticRecordings(options: {
  readonly homeDir: string;
  readonly outDir: string;
  readonly report: (event: object) => void;
}): void {
  const dir = join(options.homeDir, "diagnostic-recordings");
  if (!existsSync(dir)) return;
  for (const file of [
    "recordings.db",
    "recordings.db-wal",
    "recordings.db-shm",
  ]) {
    const path = join(dir, file);
    if (!existsSync(path)) continue;
    const saved = join(options.outDir, file);
    copyFileSync(path, saved);
    options.report({
      kind: "recording",
      file,
      bytes: lstatSync(saved).size,
      sha256: digest(saved),
    });
  }
}

/** Write summary.json and summary.md (`0600`) and enforce Wave 1 budget gate. */
export function writeWave1SummaryFiles(options: {
  readonly outDir: string;
  readonly fixture: string;
  readonly summary: Wave1Summary | undefined;
  readonly report: (event: object) => void;
}): void {
  assert.ok(options.summary, "Missing wave1-summary from driver");
  const write = (file: string, content: string) =>
    writeFileSync(join(options.outDir, file), content, {
      mode: 0o600,
      flag: "wx",
    });
  write("summary.json", `${JSON.stringify(options.summary, null, 2)}\n`);
  write("summary.md", formatWave1MarkdownTable(options.summary));
  options.report({
    kind: "wave1-budget-result",
    fixture: options.fixture,
    allPass: options.summary.allPass,
  });
  assert.equal(
    options.summary.allPass,
    true,
    "M5-9 Wave 1 interaction budget exceeded",
  );
}
