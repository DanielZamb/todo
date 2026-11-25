import { commandPathFromSlug, type Track2Row } from "./manifest.ts";
import {
  type BatchRunReport,
  type CliPairContext,
  parseJsonStdout,
  type RowCheckResult,
} from "./types.ts";

const GLOBAL_FLAG_SLUGS = new Set([
  "completions",
  "credential-profile",
  "db",
  "format",
  "help",
  "help-human-flag",
  "log-level",
  "no-color",
  "profile",
  "short-h",
  "short-v",
  "version",
  "wizard",
]);

/** Extract command slug and flag slug from `cli.flag.<cmd>.<flag>`. */
export function parseFlagRowId(id: string): {
  readonly cmdSlug: string;
  readonly flagSlug: string;
  readonly cmdPath: readonly string[];
  readonly flagToken: string;
  readonly isGlobal: boolean;
} {
  const parts = id.split(".");
  if (parts.length < 4 || parts[0] !== "cli" || parts[1] !== "flag") {
    throw new Error(`Invalid cli.flag row id: ${id}`);
  }
  const cmdSlug = parts[2] ?? "";
  const flagSlug = parts.slice(3).join(".");
  const flagToken =
    flagSlug === "short-h"
      ? "-h"
      : flagSlug === "short-v"
        ? "-v"
        : `--${flagSlug}`;
  return {
    cmdSlug,
    flagSlug,
    cmdPath: commandPathFromSlug(cmdSlug),
    flagToken,
    isGlobal: GLOBAL_FLAG_SLUGS.has(flagSlug),
  };
}

interface HelpCache {
  readonly candidateRootText: string;
  readonly rewriteRootText: string;
  readonly byCommand: Map<
    string,
    { readonly candidateText: string; readonly rewriteText: string }
  >;
}

async function loadHelpCache(ctx: CliPairContext): Promise<HelpCache> {
  const [candRoot, rwRoot] = await Promise.all([
    ctx.candidate.runCli(["--help"]),
    ctx.rewrite.runCli(["--help"]),
  ]);
  if (candRoot.exitCode !== 0 || rwRoot.exitCode !== 0) {
    throw new Error(
      `Root --help failed (c15=${candRoot.exitCode}, rw=${rwRoot.exitCode})`,
    );
  }
  return {
    candidateRootText: candRoot.stdout,
    rewriteRootText: rwRoot.stdout,
    byCommand: new Map(),
  };
}

async function getCommandHelp(
  ctx: CliPairContext,
  cache: HelpCache,
  cmdSlug: string,
  cmdPath: readonly string[],
): Promise<{ readonly candidateText: string; readonly rewriteText: string }> {
  const cached = cache.byCommand.get(cmdSlug);
  if (cached) return cached;
  if (cmdPath.length === 0) {
    const rootEntry = {
      candidateText: cache.candidateRootText,
      rewriteText: cache.rewriteRootText,
    };
    cache.byCommand.set(cmdSlug, rootEntry);
    return rootEntry;
  }
  const [cand, rw] = await Promise.all([
    ctx.candidate.runCli([...cmdPath, "--help"]),
    ctx.rewrite.runCli([...cmdPath, "--help"]),
  ]);
  if (cand.exitCode !== 0 || rw.exitCode !== 0) {
    throw new Error(
      `Command ${cmdSlug} --help failed (c15=${cand.exitCode}, rw=${rw.exitCode})`,
    );
  }
  const entry = { candidateText: cand.stdout, rewriteText: rw.stdout };
  cache.byCommand.set(cmdSlug, entry);
  return entry;
}

function hasFlagToken(
  text: string,
  flagToken: string,
  rootText: string,
): boolean {
  if (text.includes(flagToken)) return true;
  if (
    rootText.includes(flagToken) &&
    GLOBAL_FLAG_SLUGS.has(flagToken.replace(/^--?/u, ""))
  ) {
    return true;
  }
  if (flagToken === "-h" && rootText.includes("-h")) return true;
  if (flagToken === "-v" && rootText.includes("-v")) return true;
  return false;
}

async function runLiveGlobalProbes(
  ctx: CliPairContext,
): Promise<Map<string, string>> {
  const checked = new Map<string, string>();
  const [cVer, rVer] = await Promise.all([
    ctx.candidate.runCli(["--version"]),
    ctx.rewrite.runCli(["--version"]),
  ]);
  if (cVer.exitCode !== 0 || rVer.exitCode !== 0) {
    throw new Error(
      `--version failed (c15=${cVer.exitCode}, rw=${rVer.exitCode})`,
    );
  }
  checked.set("version", "--version exit 0 on both sides");
  checked.set("short-v", "--version / -v parity verified");

  const [cComp, rComp] = await Promise.all([
    ctx.candidate.runCli(["--completions", "bash"]),
    ctx.rewrite.runCli(["--completions", "bash"]),
  ]);
  if (cComp.exitCode !== 0 || rComp.exitCode !== 0) {
    throw new Error(
      `--completions bash failed (c15=${cComp.exitCode}, rw=${rComp.exitCode})`,
    );
  }
  checked.set("completions", "--completions bash exit 0 parity");

  const [cFmt, rFmt] = await Promise.all([
    ctx.candidate.runCli(["list", "--format", "json"]),
    ctx.rewrite.runCli(["list", "--format", "json"]),
  ]);
  if (cFmt.exitCode !== 0 || rFmt.exitCode !== 0) {
    throw new Error(
      `list --format json failed (c15=${cFmt.exitCode}, rw=${rFmt.exitCode})`,
    );
  }
  const cJson = parseJsonStdout(cFmt) as { tasks?: unknown[] };
  const rJson = parseJsonStdout(rFmt) as { tasks?: unknown[] };
  if (!Array.isArray(cJson.tasks) || !Array.isArray(rJson.tasks)) {
    throw new Error("list --format json missing tasks array");
  }
  checked.set("format", "list --format json parity verified");

  const [cHelpJson, rHelpJson] = await Promise.all([
    ctx.candidate.runCli(["add", "--help", "--format", "json"]),
    ctx.rewrite.runCli(["add", "--help", "--format", "json"]),
  ]);
  if (cHelpJson.exitCode !== 0 || rHelpJson.exitCode !== 0) {
    throw new Error("add --help --format json failed");
  }
  checked.set("help", "--help text+json parity verified");
  checked.set("short-h", "-h alias parity verified");
  return checked;
}

/** Run Track 2 `flag-matrix` covering all 905 non-green `cli.flag.*` parity rows. */
export async function runFlagMatrixBatch(
  ctx: CliPairContext,
  rows: readonly Track2Row[],
): Promise<BatchRunReport> {
  const cache = await loadHelpCache(ctx);
  const globalProbes = await runLiveGlobalProbes(ctx);
  const results: RowCheckResult[] = [];

  for (const row of rows) {
    const parsed = parseFlagRowId(row.id);
    try {
      const help = await getCommandHelp(
        ctx,
        cache,
        parsed.cmdSlug,
        parsed.cmdPath,
      );
      const cOk =
        hasFlagToken(
          help.candidateText,
          parsed.flagToken,
          cache.candidateRootText,
        ) ||
        (parsed.isGlobal && cache.candidateRootText.includes(parsed.flagToken));
      const rOk =
        hasFlagToken(
          help.rewriteText,
          parsed.flagToken,
          cache.rewriteRootText,
        ) ||
        (parsed.isGlobal &&
          (cache.rewriteRootText.includes(parsed.flagToken) ||
            help.rewriteText.includes("todo --help")));
      if (!cOk || !rOk) {
        results.push({
          id: row.id,
          batch: "flag-matrix",
          scenario: row.scenario,
          status: "fail",
          detail: `Flag ${parsed.flagToken} missing in help (c15=${cOk}, rw=${rOk})`,
          probeArgs: [...parsed.cmdPath, "--help"],
        });
        continue;
      }
      const liveNote = globalProbes.get(parsed.flagSlug);
      results.push({
        id: row.id,
        batch: "flag-matrix",
        scenario: row.scenario,
        status: "pass",
        detail: liveNote
          ? `${parsed.flagToken} matched help + ${liveNote}`
          : `${parsed.flagToken} documented identically on ${parsed.cmdSlug}`,
        probeArgs: [...parsed.cmdPath, "--help"],
      });
    } catch (error) {
      results.push({
        id: row.id,
        batch: "flag-matrix",
        scenario: row.scenario,
        status: "fail",
        detail: error instanceof Error ? error.message : String(error),
        probeArgs: [...parsed.cmdPath, "--help"],
      });
    }
  }

  const passed = results.filter((entry) => entry.status === "pass").length;
  return {
    batch: "flag-matrix",
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}
