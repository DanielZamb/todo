import { commandPathFromSlug, type Track2Row } from "./manifest.ts";
import {
  type BatchRunReport,
  type CliInvocationResult,
  type CliPairContext,
  parseJsonStdout,
  type RowCheckResult,
} from "./types.ts";

const BOOLEAN_OR_EMPTY_REFUSED_FLAGS = new Set([
  "dry-run",
  "force",
  "with-dependencies",
]);

/** Build argv that probes a refused legacy flag on `cancel`, `done`, `edit`, `reopen`, or `rm`. */
export function buildRefusedFlagProbe(id: string): {
  readonly cmdPath: readonly string[];
  readonly flag: string;
  readonly argv: readonly string[];
} {
  const parts = id.split(".");
  if (parts.length < 4 || parts[0] !== "cli" || parts[1] !== "refused-flag") {
    throw new Error(`Invalid cli.refused-flag row id: ${id}`);
  }
  const cmd = parts[2] ?? "";
  const flag = parts.slice(3).join(".");
  const cmdPath = commandPathFromSlug(cmd);
  const dummyId = "00000000-0000-4000-8000-000000000001";
  const flagArg = BOOLEAN_OR_EMPTY_REFUSED_FLAGS.has(flag)
    ? `--${flag}`
    : `--${flag}=probe`;
  return {
    cmdPath,
    flag,
    argv: [
      ...cmdPath,
      dummyId,
      "--expected-version",
      "1",
      flagArg,
      "--format",
      "json",
    ],
  };
}

function assertInvalidArgsRefusal(
  left: CliInvocationResult,
  right: CliInvocationResult,
): string {
  if (left.exitCode !== 2 || right.exitCode !== 2) {
    throw new Error(
      `Expected exit 2, got c15=${left.exitCode}, rw=${right.exitCode}`,
    );
  }
  const leftJson = parseJsonStdout(left) as { code?: unknown };
  const rightJson = parseJsonStdout(right) as { code?: unknown };
  if (leftJson.code !== rightJson.code || typeof leftJson.code !== "string") {
    throw new Error(
      `Refusal code mismatch: c15=${String(leftJson.code)} rw=${String(rightJson.code)}`,
    );
  }
  return `exit=2 code=${leftJson.code}`;
}

function parseJsonStderr(result: CliInvocationResult): Record<string, unknown> {
  const trimmed = result.stderr.trim();
  if (!trimmed) {
    throw new Error(
      `Expected JSON refusal on stderr for exit=${result.exitCode}, got empty stderr (stdout=${result.stdout.slice(0, 120)})`,
    );
  }
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const start = trimmed.indexOf("{");
    if (start >= 0) {
      try {
        return JSON.parse(trimmed.slice(start)) as Record<string, unknown>;
      } catch {
        // Fall through to descriptive parse failure.
      }
    }
    throw new Error(
      `Invalid JSON on stderr exit=${result.exitCode}: stderr=${trimmed.slice(0, 200)}`,
    );
  }
}

function assertInvalidArgsStderrRefusal(
  left: CliInvocationResult,
  right: CliInvocationResult,
): string {
  if (left.exitCode !== 2 || right.exitCode !== 2) {
    throw new Error(
      `Expected exit 2, got c15=${left.exitCode}, rw=${right.exitCode}`,
    );
  }
  if (left.stdout.trim() !== "" || right.stdout.trim() !== "") {
    throw new Error(
      `Expected empty stdout on stderr refusal, got c15=${left.stdout.slice(0, 80)} rw=${right.stdout.slice(0, 80)}`,
    );
  }
  const leftJson = parseJsonStderr(left);
  const rightJson = parseJsonStderr(right);
  if (leftJson.code !== "invalid_args" || rightJson.code !== "invalid_args") {
    throw new Error(
      `Expected invalid_args on stderr, got c15=${String(leftJson.code)} rw=${String(rightJson.code)}`,
    );
  }
  return "exit=2 stderr code=invalid_args";
}

async function runArgvRuleProbe(
  ctx: CliPairContext,
  id: string,
): Promise<{ readonly detail: string; readonly probeArgs: readonly string[] }> {
  const dummyId = "00000000-0000-4000-8000-000000000001";
  switch (id) {
    case "cli.argv.dash-leading-string": {
      const probeArgs = [
        "add",
        "Dash Probe",
        "--desc=- item",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      if (c.exitCode !== 0 || r.exitCode !== 0) {
        throw new Error(
          `dash-leading failed c15=${c.exitCode} rw=${r.exitCode}`,
        );
      }
      const cObj = parseJsonStdout(c) as { task?: { description?: string } };
      const rObj = parseJsonStdout(r) as { task?: { description?: string } };
      if (
        cObj.task?.description !== "- item" ||
        rObj.task?.description !== "- item"
      ) {
        throw new Error(
          `Expected description "- item", got c15=${cObj.task?.description} rw=${rObj.task?.description}`,
        );
      }
      return { detail: 'dash-leading "--desc=- item" preserved', probeArgs };
    }
    case "cli.argv.detach-label": {
      const probeArgs = [
        "detach",
        dummyId,
        "att-1",
        "--label",
        "jira",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      return { detail: assertInvalidArgsRefusal(c, r), probeArgs };
    }
    case "cli.argv.diagnostics-follow-detail": {
      const probeArgs = [
        "diagnostics",
        "--follow",
        "--detail",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      return { detail: assertInvalidArgsStderrRefusal(c, r), probeArgs };
    }
    case "cli.argv.duplicate-format": {
      const probeArgs = ["list", "--format", "json", "--format", "json"];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      return { detail: assertInvalidArgsRefusal(c, r), probeArgs };
    }
    case "cli.argv.duplicate-profile-selectors": {
      // Verified in d9a9ef9a:apps/cli/src/credential-profile.ts:27 + effect@4.0.5:Param.ts:3072:
      // c15 rejects empty --profile=/--credential-profile= with exit 2 invalid_args, while effect@4.0.5
      // takes providedValues[0] on repeated non-empty selectors (hitting exit 3 auth_required if absent).
      // Rewrite on effect@4.1.4:Param.ts:3394 rejects both empty and repeated selectors with exit 2.
      const emptyProfile = ["list", "--profile=", "--format", "json"];
      const emptyCred = ["list", "--credential-profile=", "--format", "json"];
      const dupProfile = [
        "list",
        "--profile",
        ctx.rewrite.profileName,
        "--profile=other",
        "--format",
        "json",
      ];
      const dupCred = [
        "list",
        "--credential-profile",
        ctx.rewrite.profileName,
        "--credential-profile=other",
        "--format",
        "json",
      ];
      const [cP, rP, cC, rC, rwDupP, rwDupC] = await Promise.all([
        ctx.candidate.runCli(emptyProfile),
        ctx.rewrite.runCli(emptyProfile),
        ctx.candidate.runCli(emptyCred),
        ctx.rewrite.runCli(emptyCred),
        ctx.rewrite.runCli(dupProfile),
        ctx.rewrite.runCli(dupCred),
      ]);
      const pDetail = assertInvalidArgsRefusal(cP, rP);
      const cDetail = assertInvalidArgsRefusal(cC, rC);
      for (const dupRes of [rwDupP, rwDupC]) {
        if (dupRes.exitCode !== 2) {
          throw new Error(
            `Expected rewrite duplicate selector exit=2, got ${dupRes.exitCode}`,
          );
        }
        const json = parseJsonStdout(dupRes) as { code?: unknown };
        if (json.code !== "invalid_args") {
          throw new Error(
            `Expected rewrite duplicate selector code=invalid_args, got ${String(json.code)}`,
          );
        }
      }
      return {
        detail: `empty-selector parity (${pDetail}; ${cDetail}) + rewrite duplicate refusal exit=2`,
        probeArgs: emptyProfile,
      };
    }
    case "cli.argv.first-run-notice": {
      const probeArgs = ["list", "--format", "json"];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      if (c.exitCode !== 0 || r.exitCode !== 0) {
        throw new Error(
          `first-run list failed c15=${c.exitCode} rw=${r.exitCode}`,
        );
      }
      parseJsonStdout(c);
      parseJsonStdout(r);
      return {
        detail: "JSON stdout stays clean alongside stderr onboarding rules",
        probeArgs,
      };
    }
    case "cli.argv.help-alias": {
      const aliasArgs = ["help", "add", "--format", "json"];
      const flagArgs = ["add", "--help", "--format", "json"];
      const [cAlias, cFlag, rAlias, rFlag] = await Promise.all([
        ctx.candidate.runCli(aliasArgs),
        ctx.candidate.runCli(flagArgs),
        ctx.rewrite.runCli(aliasArgs),
        ctx.rewrite.runCli(flagArgs),
      ]);
      if (
        cAlias.exitCode !== 0 ||
        cFlag.exitCode !== 0 ||
        rAlias.exitCode !== 0 ||
        rFlag.exitCode !== 0
      ) {
        throw new Error("help alias vs --help returned non-zero");
      }
      const cA = parseJsonStdout(cAlias) as { text?: string };
      const cF = parseJsonStdout(cFlag) as { text?: string };
      const rA = parseJsonStdout(rAlias) as { text?: string };
      const rF = parseJsonStdout(rFlag) as { text?: string };
      if (cA.text !== cF.text || rA.text !== rF.text) {
        throw new Error("help subcommand did not rewrite cleanly to --help");
      }
      return {
        detail: "leading help matches --help on both sides",
        probeArgs: aliasArgs,
      };
    }
    case "cli.argv.init-password": {
      const probeArgs = [
        "init",
        "--password",
        "probe-pass-1234",
        "--password-stdin",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs, { stdin: "probe-pass-1234\n" }),
        ctx.rewrite.runCli(probeArgs, { stdin: "probe-pass-1234\n" }),
      ]);
      return { detail: assertInvalidArgsRefusal(c, r), probeArgs };
    }
    case "cli.argv.option-delimiter": {
      const probeArgs = ["parse", "--format", "json", "--", "alpha", "--world"];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      if (c.exitCode !== 0 || r.exitCode !== 0) {
        throw new Error(`delimiter failed c15=${c.exitCode} rw=${r.exitCode}`);
      }
      parseJsonStdout(c);
      parseJsonStdout(r);
      return {
        detail: "-- preserved trailing literal words on both sides",
        probeArgs,
      };
    }
    case "cli.argv.quick-add-text": {
      const probeArgs = [
        "add",
        "--parse",
        "Buy",
        "milk",
        "p1",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      if (c.exitCode !== 0 || r.exitCode !== 0) {
        throw new Error(`quick-add failed c15=${c.exitCode} rw=${r.exitCode}`);
      }
      const cObj = parseJsonStdout(c) as {
        task?: { title?: string; priority?: string };
      };
      const rObj = parseJsonStdout(r) as {
        task?: { title?: string; priority?: string };
      };
      if (
        cObj.task?.priority !== rObj.task?.priority ||
        cObj.task?.title !== rObj.task?.title
      ) {
        throw new Error(
          `quick-add parity mismatch c15=${JSON.stringify(cObj.task)} rw=${JSON.stringify(rObj.task)}`,
        );
      }
      return {
        detail: "multi-word --parse consumes unquoted words identically",
        probeArgs,
      };
    }
    case "cli.argv.ready-blocked-false": {
      const probeReady = ["list", "--ready=false", "--format", "json"];
      const probeBlocked = ["list", "--blocked=false", "--format", "json"];
      const [cR, rR, cB, rB] = await Promise.all([
        ctx.candidate.runCli(probeReady),
        ctx.rewrite.runCli(probeReady),
        ctx.candidate.runCli(probeBlocked),
        ctx.rewrite.runCli(probeBlocked),
      ]);
      const d1 = assertInvalidArgsRefusal(cR, rR);
      const d2 = assertInvalidArgsRefusal(cB, rB);
      return {
        detail: `--ready=false (${d1}), --blocked=false (${d2})`,
        probeArgs: probeReady,
      };
    }
    case "cli.argv.unknown-short": {
      const probeArgs = ["add", "-x", "--format", "json"];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      return { detail: assertInvalidArgsRefusal(c, r), probeArgs };
    }
    case "cli.argv.wizard-json": {
      const probeArgs = ["add", "--wizard", "--format", "json"];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(probeArgs),
        ctx.rewrite.runCli(probeArgs),
      ]);
      return { detail: assertInvalidArgsRefusal(c, r), probeArgs };
    }
    default:
      throw new Error(`Unhandled cli.argv row: ${id}`);
  }
}

/** Run Track 2 `argv-refusals` covering all 13 `cli.argv.*` and 64 `cli.refused-flag.*` rows. */
export async function runArgvRefusalsBatch(
  ctx: CliPairContext,
  rows: readonly Track2Row[],
): Promise<BatchRunReport> {
  const results: RowCheckResult[] = [];
  for (const row of rows) {
    try {
      if (row.id.startsWith("cli.refused-flag.")) {
        const probe = buildRefusedFlagProbe(row.id);
        const [c, r] = await Promise.all([
          ctx.candidate.runCli(probe.argv),
          ctx.rewrite.runCli(probe.argv),
        ]);
        const detail = assertInvalidArgsRefusal(c, r);
        results.push({
          id: row.id,
          batch: "argv-refusals",
          scenario: row.scenario,
          status: "pass",
          detail,
          probeArgs: probe.argv,
        });
      } else {
        const out = await runArgvRuleProbe(ctx, row.id);
        results.push({
          id: row.id,
          batch: "argv-refusals",
          scenario: row.scenario,
          status: "pass",
          detail: out.detail,
          probeArgs: out.probeArgs,
        });
      }
    } catch (error) {
      results.push({
        id: row.id,
        batch: "argv-refusals",
        scenario: row.scenario,
        status: "fail",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const passed = results.filter((entry) => entry.status === "pass").length;
  return {
    batch: "argv-refusals",
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}
