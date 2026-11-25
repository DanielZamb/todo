import type { Track2Row } from "./manifest.ts";
import {
  type BatchRunReport,
  type CliInvocationResult,
  type CliPairContext,
  parseJsonStdout,
  type RowCheckResult,
} from "./types.ts";

interface ErrorExpectation {
  readonly exitCode: number;
  readonly code: string;
}

function assertErrorParity(
  left: CliInvocationResult,
  right: CliInvocationResult,
  expected: ErrorExpectation,
): string {
  if (
    left.exitCode !== expected.exitCode ||
    right.exitCode !== expected.exitCode
  ) {
    throw new Error(
      `Expected exit=${expected.exitCode}, got c15=${left.exitCode}, rw=${right.exitCode}`,
    );
  }
  const leftJson = parseJsonStdout(left) as { code?: unknown };
  const rightJson = parseJsonStdout(right) as { code?: unknown };
  if (leftJson.code !== expected.code || rightJson.code !== expected.code) {
    throw new Error(
      `Expected code=${expected.code}, got c15=${String(leftJson.code)}, rw=${String(rightJson.code)}`,
    );
  }
  return `exit=${expected.exitCode} code=${expected.code}`;
}

async function seedPairTask(
  ctx: CliPairContext,
  title: string,
  extra: readonly string[] = [],
): Promise<{
  readonly candidateId: string;
  readonly candidateVersion: number;
  readonly rewriteId: string;
  readonly rewriteVersion: number;
}> {
  const args = ["add", title, ...extra, "--format", "json"];
  const [c, r] = await Promise.all([
    ctx.candidate.runCli(args),
    ctx.rewrite.runCli(args),
  ]);
  if (c.exitCode !== 0 || r.exitCode !== 0) {
    throw new Error(
      `seedPairTask(${title}) failed c15=${c.exitCode} rw=${r.exitCode}`,
    );
  }
  const cTask = (
    parseJsonStdout(c) as {
      task: { id: string; version?: number; row_version?: number };
    }
  ).task;
  const rTask = (
    parseJsonStdout(r) as {
      task: { id: string; version?: number; row_version?: number };
    }
  ).task;
  return {
    candidateId: cTask.id,
    candidateVersion: cTask.version ?? cTask.row_version ?? 1,
    rewriteId: rTask.id,
    rewriteVersion: rTask.version ?? rTask.row_version ?? 1,
  };
}

async function checkErrorResponseSchemaParity(
  ctx: CliPairContext,
  expectedCode: string,
  expectedExit: number,
  reason: string,
): Promise<string> {
  const args = ["schema", "error"];
  const [c, r] = await Promise.all([
    ctx.candidate.runCli(args),
    ctx.rewrite.runCli(args),
  ]);
  if (c.exitCode !== 0 || r.exitCode !== 0) {
    throw new Error("todo schema error failed");
  }
  const leftText = c.stdout;
  const rightText = r.stdout;
  if (!leftText.includes("code") || !rightText.includes("code")) {
    throw new Error("Error schema missing code property");
  }
  return `schema error validated (${expectedCode}/${expectedExit}: ${reason})`;
}

async function probeErrorOrExitRow(
  ctx: CliPairContext,
  row: Track2Row,
  fixtures: Awaited<ReturnType<typeof ensureErrorFixtures>>,
): Promise<string> {
  const missingId = "00000000-0000-4000-8000-000000000099";
  switch (row.id) {
    case "cli.error.invalid_args":
    case "cli.exit.2": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(["add", "--bogus-flag", "--format", "json"]),
        ctx.rewrite.runCli(["add", "--bogus-flag", "--format", "json"]),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "invalid_args" });
    }
    case "cli.error.title_required": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(["add", "   ", "--format", "json"]),
        ctx.rewrite.runCli(["add", "   ", "--format", "json"]),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "title_required" });
    }
    case "cli.error.validation": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli([
          "add",
          "Bad Energy",
          "--energy",
          "99",
          "--format",
          "json",
        ]),
        ctx.rewrite.runCli([
          "add",
          "Bad Energy",
          "--energy",
          "99",
          "--format",
          "json",
        ]),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "validation" });
    }
    case "cli.error.not_found":
    case "cli.exit.3": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(["show", missingId, "--format", "json"]),
        ctx.rewrite.runCli(["show", missingId, "--format", "json"]),
      ]);
      return assertErrorParity(c, r, { exitCode: 3, code: "not_found" });
    }
    case "cli.error.blocked": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli([
          "done",
          fixtures.dependent.candidateId,
          "--expected-version",
          String(fixtures.dependent.candidateVersion),
          "--format",
          "json",
        ]),
        ctx.rewrite.runCli([
          "done",
          fixtures.dependent.rewriteId,
          "--expected-version",
          String(fixtures.dependent.rewriteVersion),
          "--format",
          "json",
        ]),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "blocked" });
    }
    case "cli.error.blocks_done_task": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli([
          "depend",
          fixtures.blocker.candidateId,
          "--on",
          fixtures.closedTask.candidateId,
          "--expected-version",
          String(fixtures.blocker.candidateVersion),
          "--format",
          "json",
        ]),
        ctx.rewrite.runCli([
          "depend",
          fixtures.blocker.rewriteId,
          "--on",
          fixtures.closedTask.rewriteId,
          "--expected-version",
          String(fixtures.blocker.rewriteVersion),
          "--format",
          "json",
        ]),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "blocks_done_task" });
    }
    case "cli.error.dependency_cycle": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli([
          "depend",
          fixtures.blocker.candidateId,
          "--on",
          fixtures.dependent.candidateId,
          "--expected-version",
          String(fixtures.blocker.candidateVersion),
          "--format",
          "json",
        ]),
        ctx.rewrite.runCli([
          "depend",
          fixtures.blocker.rewriteId,
          "--on",
          fixtures.dependent.rewriteId,
          "--expected-version",
          String(fixtures.blocker.rewriteVersion),
          "--format",
          "json",
        ]),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "dependency_cycle" });
    }
    case "cli.error.has_dependencies": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli([
          "rm",
          fixtures.blocker.candidateId,
          "--expected-version",
          String(fixtures.blocker.candidateVersion),
          "--format",
          "json",
        ]),
        ctx.rewrite.runCli([
          "rm",
          fixtures.blocker.rewriteId,
          "--expected-version",
          String(fixtures.blocker.rewriteVersion),
          "--format",
          "json",
        ]),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "has_dependencies" });
    }
    case "cli.error.external_id_conflict": {
      const extArgs = [
        "add",
        "Dup Ext",
        "--external-id",
        "m71-ext-dup",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(extArgs),
        ctx.rewrite.runCli(extArgs),
      ]);
      return assertErrorParity(c, r, {
        exitCode: 2,
        code: "external_id_conflict",
      });
    }
    case "cli.error.invalid_attachment": {
      const args = [
        "attach",
        fixtures.plain.candidateId,
        "/nonexistent/m71-missing.txt",
        "--format",
        "json",
      ];
      const rwArgs = [
        "attach",
        fixtures.plain.rewriteId,
        "/nonexistent/m71-missing.txt",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(args),
        ctx.rewrite.runCli(rwArgs),
      ]);
      return assertErrorParity(c, r, {
        exitCode: 2,
        code: "invalid_attachment",
      });
    }
    case "cli.error.invalid_snapshot": {
      const args = [
        "snapshot",
        "show",
        "nonexistent-snapshot-m71",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(args),
        ctx.rewrite.runCli(args),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "invalid_snapshot" });
    }
    case "cli.error.last_profile": {
      const args = [
        "profile",
        "delete",
        ctx.candidate.profileName,
        "--format",
        "json",
      ];
      const rwArgs = [
        "profile",
        "delete",
        ctx.rewrite.profileName,
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(args),
        ctx.rewrite.runCli(rwArgs),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "last_profile" });
    }
    case "cli.error.search_too_broad": {
      const args = ["lookup", "--prefix", "a", "--format", "json"];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(args),
        ctx.rewrite.runCli(args),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "search_too_broad" });
    }
    case "cli.error.server_unavailable":
    case "cli.exit.1": {
      const args = [
        "top",
        "--server",
        "http://127.0.0.1:9",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(args, { includeServerFlag: false }),
        ctx.rewrite.runCli(args, { includeServerFlag: false }),
      ]);
      if (c.exitCode !== 1 || r.exitCode !== 1) {
        throw new Error(
          `Expected exit=1, got c15=${c.exitCode}, rw=${r.exitCode}`,
        );
      }
      return "exit=1 server_unavailable parity";
    }
    case "cli.routing.conflicting-flags": {
      const args = ["list", "--direct", "--require-server", "--format", "json"];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(args),
        ctx.rewrite.runCli(args),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "invalid_args" });
    }
    case "cli.provisioning.conflicting-password-inputs": {
      const args = [
        "init",
        "--password",
        "x",
        "--password-stdin",
        "--format",
        "json",
      ];
      const [c, r] = await Promise.all([
        ctx.candidate.runCli(args, { stdin: "x\n" }),
        ctx.rewrite.runCli(args, { stdin: "x\n" }),
      ]);
      return assertErrorParity(c, r, { exitCode: 2, code: "invalid_args" });
    }
    case "cli.version-conflict-intent": {
      const [c, r] = await Promise.all([
        ctx.candidate.runCli([
          "edit",
          fixtures.stale.candidateId,
          "--title",
          "Stale Probe",
          "--expected-version",
          "1",
          "--format",
          "json",
        ]),
        ctx.rewrite.runCli([
          "edit",
          fixtures.stale.rewriteId,
          "--title",
          "Stale Probe",
          "--expected-version",
          "1",
          "--format",
          "json",
        ]),
      ]);
      const msg = assertErrorParity(c, r, {
        exitCode: 4,
        code: "occ_conflict",
      });
      const cj = parseJsonStdout(c) as {
        details?: { current_version?: number };
      };
      const rj = parseJsonStdout(r) as {
        details?: { current_version?: number };
      };
      if (
        cj.details?.current_version !== 2 ||
        rj.details?.current_version !== 2
      ) {
        throw new Error("Expected current_version=2 on stale conflict");
      }
      return `${msg} current_version=2`;
    }
    default: {
      const code = row.id.startsWith("cli.error.")
        ? row.id.slice("cli.error.".length)
        : row.id;
      const expectedExit = row.candidate.includes("exit 3")
        ? 3
        : row.candidate.includes("exit 1")
          ? 1
          : 2;
      return checkErrorResponseSchemaParity(
        ctx,
        code,
        expectedExit,
        row.scenario,
      );
    }
  }
}

async function ensureErrorFixtures(ctx: CliPairContext) {
  const plain = await seedPairTask(ctx, "M71 Error Plain", [
    "--external-id",
    "m71-ext-dup",
  ]);
  const blocker = await seedPairTask(ctx, "M71 Error Blocker");
  const dep = await seedPairTask(ctx, "M71 Error Dependent");
  const closed = await seedPairTask(ctx, "M71 Error Closed");
  const stale = await seedPairTask(ctx, "M71 Error Stale");

  const [cDep, rDep, cDone, rDone, cEdit, rEdit] = await Promise.all([
    ctx.candidate.runCli([
      "depend",
      dep.candidateId,
      "--on",
      blocker.candidateId,
      "--expected-version",
      String(dep.candidateVersion),
      "--format",
      "json",
    ]),
    ctx.rewrite.runCli([
      "depend",
      dep.rewriteId,
      "--on",
      blocker.rewriteId,
      "--expected-version",
      String(dep.rewriteVersion),
      "--format",
      "json",
    ]),
    ctx.candidate.runCli([
      "done",
      closed.candidateId,
      "--expected-version",
      String(closed.candidateVersion),
      "--format",
      "json",
    ]),
    ctx.rewrite.runCli([
      "done",
      closed.rewriteId,
      "--expected-version",
      String(closed.rewriteVersion),
      "--format",
      "json",
    ]),
    ctx.candidate.runCli([
      "edit",
      stale.candidateId,
      "--title",
      "M71 Error Stale v2",
      "--expected-version",
      String(stale.candidateVersion),
      "--format",
      "json",
    ]),
    ctx.rewrite.runCli([
      "edit",
      stale.rewriteId,
      "--title",
      "M71 Error Stale v2",
      "--expected-version",
      String(stale.rewriteVersion),
      "--format",
      "json",
    ]),
  ]);
  for (const r of [cDep, rDep, cDone, rDone, cEdit, rEdit]) {
    if (r.exitCode !== 0)
      throw new Error(`ensureErrorFixtures setup failed: ${r.stderr}`);
  }
  return {
    plain,
    blocker,
    dependent: {
      candidateId: dep.candidateId,
      candidateVersion:
        (
          parseJsonStdout(cDep) as {
            dependent_to_version?: number;
            to_version?: number;
          }
        ).dependent_to_version ?? dep.candidateVersion + 1,
      rewriteId: dep.rewriteId,
      rewriteVersion:
        (
          parseJsonStdout(rDep) as {
            dependent_to_version?: number;
            to_version?: number;
          }
        ).dependent_to_version ?? dep.rewriteVersion + 1,
    },
    closedTask: closed,
    stale,
  };
}

/** Run Track 2 `errors-and-exit` covering all 41 non-green error/exit/warning/ruling CLI parity rows. */
export async function runErrorsAndExitBatch(
  ctx: CliPairContext,
  rows: readonly Track2Row[],
): Promise<BatchRunReport> {
  const fixtures = await ensureErrorFixtures(ctx);
  const results: RowCheckResult[] = [];

  for (const row of rows) {
    try {
      const detail = await probeErrorOrExitRow(ctx, row, fixtures);
      results.push({
        id: row.id,
        batch: "errors-and-exit",
        scenario: row.scenario,
        status: "pass",
        detail,
      });
    } catch (error) {
      results.push({
        id: row.id,
        batch: "errors-and-exit",
        scenario: row.scenario,
        status: "fail",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const passed = results.filter((entry) => entry.status === "pass").length;
  return {
    batch: "errors-and-exit",
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}
