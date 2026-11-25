import {
  buildE1e1341aReport,
  compareHelpOutputs,
  compareSchemaOutputs,
} from "./diff-classifier.ts";
import {
  commandPathFromSlug,
  formatCommandDisplay,
  type Track2Row,
} from "./manifest.ts";
import {
  type BatchRunReport,
  type CliPairContext,
  type E1e1341aAuditReport,
  type HelpDiffEntry,
  parseJsonStdout,
  type RowCheckResult,
  type SchemaDiffEntry,
} from "./types.ts";

interface CommandProbeSpec {
  readonly probeArgs: (helpers: {
    readonly candidateTaskId: string;
    readonly rewriteTaskId: string;
    readonly candidateFile: string;
    readonly rewriteFile: string;
  }) => readonly string[];
  readonly rewriteProbeArgs?: (helpers: {
    readonly rewriteTaskId: string;
    readonly rewriteFile: string;
  }) => readonly string[];
  readonly allowFailureParity?: boolean;
}

const PROBE_SPECS: Readonly<Record<string, CommandProbeSpec>> = {
  add: { probeArgs: () => ["add", "Cmd Probe Add", "--format", "json"] },
  catalog: { probeArgs: () => ["catalog", "--format", "json"] },
  config: { probeArgs: () => ["config", "show", "--format", "json"] },
  "config-show": { probeArgs: () => ["config", "show", "--format", "json"] },
  "config-get": {
    probeArgs: () => ["config", "get", "write-mode", "--format", "json"],
  },
  parse: {
    probeArgs: () => ["parse", "Pay rent tomorrow p1", "--format", "json"],
  },
  schema: { probeArgs: () => ["schema", "--list"] },
  profile: { probeArgs: () => ["profile", "list", "--format", "json"] },
  "profile-list": { probeArgs: () => ["profile", "list", "--format", "json"] },
  review: { probeArgs: () => ["review", "daily", "--format", "json"] },
  "review-daily": { probeArgs: () => ["review", "daily", "--format", "json"] },
  "review-weekly": {
    probeArgs: () => ["review", "weekly", "--format", "json"],
  },
  snapshot: { probeArgs: () => ["snapshot", "list", "--format", "json"] },
  "snapshot-list": {
    probeArgs: () => ["snapshot", "list", "--format", "json"],
  },
  "snapshot-create": {
    probeArgs: () => [
      "snapshot",
      "create",
      "--reason",
      "m71-probe",
      "--format",
      "json",
    ],
  },
  "diagnostics-runs": {
    probeArgs: () => ["diagnostics", "runs", "--format", "json"],
  },
  lookup: {
    probeArgs: ({ candidateTaskId }) => [
      "lookup",
      "--prefix",
      candidateTaskId.slice(0, 8),
      "--format",
      "json",
    ],
    rewriteProbeArgs: ({ rewriteTaskId }) => [
      "lookup",
      "--prefix",
      rewriteTaskId.slice(0, 8),
      "--format",
      "json",
    ],
  },
  history: {
    probeArgs: ({ candidateTaskId }) => [
      "history",
      candidateTaskId,
      "--format",
      "json",
    ],
    rewriteProbeArgs: ({ rewriteTaskId }) => [
      "history",
      rewriteTaskId,
      "--format",
      "json",
    ],
  },
  graph: {
    probeArgs: ({ candidateTaskId }) => [
      "graph",
      candidateTaskId,
      "--format",
      "json",
    ],
    rewriteProbeArgs: ({ rewriteTaskId }) => [
      "graph",
      rewriteTaskId,
      "--format",
      "json",
    ],
  },
};

function uniqueCommandSlugs(rows: readonly Track2Row[]): readonly string[] {
  const slugs = new Set<string>(["todo", "schema"]);
  for (const row of rows) {
    if (!row.id.startsWith("cli.command.")) continue;
    slugs.add(row.id.slice("cli.command.".length));
  }
  return [...slugs].sort((left, right) => left.localeCompare(right, "en"));
}

async function runSingleCommandProbe(
  ctx: CliPairContext,
  slug: string,
  cmdPath: readonly string[],
  helpers: {
    readonly candidateTaskId: string;
    readonly rewriteTaskId: string;
    readonly candidateFile: string;
    readonly rewriteFile: string;
  },
): Promise<{ readonly detail: string; readonly probeArgs: readonly string[] }> {
  const spec = PROBE_SPECS[slug];
  if (spec) {
    const cArgs = spec.probeArgs(helpers);
    const rArgs = spec.rewriteProbeArgs
      ? spec.rewriteProbeArgs(helpers)
      : cArgs;
    const [cRes, rRes] = await Promise.all([
      ctx.candidate.runCli(cArgs),
      ctx.rewrite.runCli(rArgs),
    ]);
    if (
      cRes.exitCode !== rRes.exitCode ||
      (!spec.allowFailureParity && cRes.exitCode !== 0)
    ) {
      const detail = rRes.stderr || cRes.stderr || rRes.stdout || cRes.stdout;
      throw new Error(
        `Command ${slug} failed (c15=${cRes.exitCode}, rw=${rRes.exitCode}): ${detail}`,
      );
    }
    parseJsonStdout(cRes);
    parseJsonStdout(rRes);
    return {
      detail: `paired execution exit=${cRes.exitCode} + JSON valid`,
      probeArgs: cArgs,
    };
  }

  const helpArgs = [...cmdPath, "--help", "--format", "json"];
  const [cHelp, rHelp] = await Promise.all([
    ctx.candidate.runCli(helpArgs),
    ctx.rewrite.runCli(helpArgs),
  ]);
  if (cHelp.exitCode !== 0 || rHelp.exitCode !== 0) {
    throw new Error(
      `Command ${slug} --help failed (c15=${cHelp.exitCode}, rw=${rHelp.exitCode})`,
    );
  }
  const cJson = parseJsonStdout(cHelp) as { text?: string };
  const rJson = parseJsonStdout(rHelp) as { text?: string };
  if (typeof cJson.text !== "string" || typeof rJson.text !== "string") {
    throw new Error(`Command ${slug} --help --format json missing text`);
  }
  return {
    detail: `paired --help --format json exit=0 on ${formatCommandDisplay(cmdPath)}`,
    probeArgs: helpArgs,
  };
}

/** Run Track 2 `commands-and-help` covering all Track 2 `cli.command.*` rows + P2 `e1e1341a` diff audit. */
export async function runCommandsAndHelpBatch(
  ctx: CliPairContext,
  rows: readonly Track2Row[],
): Promise<{
  readonly batchReport: BatchRunReport;
  readonly e1e1341aReport: E1e1341aAuditReport;
}> {
  const [cSeed, rSeed] = await Promise.all([
    ctx.candidate.runCli(["add", "M71 Cmd Seed", "--format", "json"]),
    ctx.rewrite.runCli(["add", "M71 Cmd Seed", "--format", "json"]),
  ]);
  if (cSeed.exitCode !== 0 || rSeed.exitCode !== 0) {
    throw new Error(
      `commands-and-help seed failed (c15=${cSeed.exitCode}, rw=${rSeed.exitCode})`,
    );
  }
  const cId = (parseJsonStdout(cSeed) as { task: { id: string } }).task.id;
  const rId = (parseJsonStdout(rSeed) as { task: { id: string } }).task.id;
  const candidateFile = ctx.candidate.writeTempFile("m71-cmd.json", "[]\n");
  const rewriteFile = ctx.rewrite.writeTempFile("m71-cmd.json", "[]\n");
  const helpers = {
    candidateTaskId: cId,
    rewriteTaskId: rId,
    candidateFile,
    rewriteFile,
  };

  const results: RowCheckResult[] = [];
  for (const row of rows) {
    const slug = row.id.slice("cli.command.".length);
    const cmdPath = commandPathFromSlug(slug);
    try {
      const outcome = await runSingleCommandProbe(ctx, slug, cmdPath, helpers);
      results.push({
        id: row.id,
        batch: "commands-and-help",
        scenario: row.scenario,
        status: "pass",
        detail: outcome.detail,
        probeArgs: outcome.probeArgs,
      });
    } catch (error) {
      results.push({
        id: row.id,
        batch: "commands-and-help",
        scenario: row.scenario,
        status: "fail",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const auditSlugs = uniqueCommandSlugs(rows);
  const helpEntries: HelpDiffEntry[] = [];
  const schemaEntries: SchemaDiffEntry[] = [];
  const [cSchemaListRes, rSchemaListRes] = await Promise.all([
    ctx.candidate.runCli(["schema", "--list"]),
    ctx.rewrite.runCli(["schema", "--list"]),
  ]);
  const candidateSchemaNames = new Set<string>(["error"]);
  const rewriteSchemaNames = new Set<string>(["error"]);
  for (const [targetSet, listRes] of [
    [candidateSchemaNames, cSchemaListRes],
    [rewriteSchemaNames, rSchemaListRes],
  ] as const) {
    if (listRes.exitCode !== 0) continue;
    try {
      const parsed = JSON.parse(listRes.stdout) as { commands?: unknown };
      if (Array.isArray(parsed.commands)) {
        for (const cmd of parsed.commands) {
          if (typeof cmd === "string" && cmd.trim()) targetSet.add(cmd.trim());
        }
      }
    } catch {
      // Schema list failure is reflected when auditing individual schemas.
    }
  }

  for (const slug of auditSlugs) {
    const path = commandPathFromSlug(slug);
    const display = formatCommandDisplay(path);
    const [[cTxt, rTxt], [cJson, rJson]] = await Promise.all([
      Promise.all([
        ctx.candidate.runCli([...path, "--help"]),
        ctx.rewrite.runCli([...path, "--help"]),
      ]),
      Promise.all([
        ctx.candidate.runCli([...path, "--help", "--format", "json"]),
        ctx.rewrite.runCli([...path, "--help", "--format", "json"]),
      ]),
    ]);
    helpEntries.push(
      compareHelpOutputs({
        command: display,
        format: "text",
        candidateExit: cTxt.exitCode,
        rewriteExit: rTxt.exitCode,
        candidateText: cTxt.stdout,
        rewriteText: rTxt.stdout,
      }),
      compareHelpOutputs({
        command: display,
        format: "json",
        candidateExit: cJson.exitCode,
        rewriteExit: rJson.exitCode,
        candidateText: cJson.stdout,
        rewriteText: rJson.stdout,
      }),
    );
    if (
      path.length > 0 &&
      candidateSchemaNames.has(display) &&
      rewriteSchemaNames.has(display)
    ) {
      const [cSch, rSch] = await Promise.all([
        ctx.candidate.runCli(["schema", display]),
        ctx.rewrite.runCli(["schema", display]),
      ]);
      schemaEntries.push(
        compareSchemaOutputs({
          command: display,
          candidateExit: cSch.exitCode,
          rewriteExit: rSch.exitCode,
          candidateText: cSch.stdout,
          rewriteText: rSch.stdout,
        }),
      );
    }
  }

  const [cErrSch, rErrSch] = await Promise.all([
    ctx.candidate.runCli(["schema", "error"]),
    ctx.rewrite.runCli(["schema", "error"]),
  ]);
  schemaEntries.push(
    compareSchemaOutputs({
      command: "error",
      candidateExit: cErrSch.exitCode,
      rewriteExit: rErrSch.exitCode,
      candidateText: cErrSch.stdout,
      rewriteText: rErrSch.stdout,
    }),
  );

  const passed = results.filter((entry) => entry.status === "pass").length;
  return {
    batchReport: {
      batch: "commands-and-help",
      total: results.length,
      passed,
      failed: results.length - passed,
      results,
    },
    e1e1341aReport: buildE1e1341aReport(
      helpEntries,
      schemaEntries,
      auditSlugs.length,
    ),
  };
}
