import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { loadInventory, withEvidence } from "../ledger/inventory.ts";
import { runArgvRefusalsBatch } from "../scripts/m7-1/cli/argv-refusals.ts";
import { runCommandsAndHelpBatch } from "../scripts/m7-1/cli/commands-and-help.ts";
import {
  buildE1e1341aReport,
  compareHelpOutputs,
  compareSchemaOutputs,
  formatE1e1341aMarkdown,
} from "../scripts/m7-1/cli/diff-classifier.ts";
import { runErrorsAndExitBatch } from "../scripts/m7-1/cli/errors-and-exit.ts";
import {
  parseFlagRowId,
  runFlagMatrixBatch,
} from "../scripts/m7-1/cli/flag-matrix.ts";
import {
  buildTrack2EvidenceFragment,
  classifyTrack2Batch,
  commandPathFromSlug,
  loadTrack2Partition,
  verifyPartitionCompleteness,
} from "../scripts/m7-1/cli/manifest.ts";
import { runTaskVersionParityBatch } from "../scripts/m7-1/cli/task-version-parity.ts";
import {
  BATCH_NAMES,
  type CliInvocationResult,
  type CliPairContext,
  type CliSideRunner,
} from "../scripts/m7-1/cli/types.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function createMockCliSide(
  side: "candidate" | "rewrite",
  allFlagTokensByCmd: ReadonlyMap<string, readonly string[]>,
): CliSideRunner {
  let seq = 0;
  const tasks = new Map<
    string,
    { id: string; title: string; version: number; description?: string }
  >();
  const extIds = new Set<string>();
  const blockedIds = new Set<string>();
  const blockerIds = new Set<string>();
  const closedIds = new Set<string>();

  const ok = (payload: unknown): CliInvocationResult => ({
    exitCode: 0,
    signal: null,
    stdout: `${JSON.stringify(payload)}\n`,
    stderr: "",
  });
  const err = (
    exitCode: number,
    code: string,
    details?: object,
  ): CliInvocationResult => ({
    exitCode,
    signal: null,
    stdout: `${JSON.stringify({ generated_at: "2026-11-24T00:00:00Z", code, message: code, ...(details ? { details } : {}) })}\n`,
    stderr: "",
  });

  return {
    side,
    home: `/mock/${side}/home`,
    database: `/mock/${side}/todo.db`,
    port: side === "candidate" ? 50001 : 50002,
    serverUrl: `http://127.0.0.1:${side === "candidate" ? 50001 : 50002}`,
    profileName: "bench",
    writeTempFile(relativeName) {
      return `/mock/${side}/${relativeName}`;
    },
    async runCli(args) {
      const cmd = args[0] ?? "";
      if (args.includes("--help") || cmd === "help") {
        const sub =
          cmd === "help"
            ? (args[1] ?? "todo")
            : args.slice(0, args.indexOf("--help")).join("-") || "todo";
        const tokens =
          allFlagTokensByCmd.get(sub) ?? allFlagTokensByCmd.get("todo") ?? [];
        const body = `Purpose: ${sub}\nFlags: ${tokens.join(" ")}\nGlobal: todo --help`;
        return args.includes("--format") &&
          args[args.indexOf("--format") + 1] === "json"
          ? ok({ generated_at: "2026-11-24T00:00:00Z", text: body })
          : { exitCode: 0, signal: null, stdout: `${body}\n`, stderr: "" };
      }
      if (cmd === "--version" || cmd === "-v") {
        return {
          exitCode: 0,
          signal: null,
          stdout: "todo 0.1.0\n",
          stderr: "",
        };
      }
      if (cmd === "--completions") {
        return {
          exitCode: 0,
          signal: null,
          stdout: "# bash completion\n",
          stderr: "",
        };
      }
      if (cmd === "schema") {
        if (args[1] === "--list")
          return ok({ commands: ["add", "history", "list"] });
        return ok({
          generated_at: "2026-11-24T00:00:00Z",
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            generated_at: { type: "string" },
            code: { type: "string" },
            entries: { type: "array", items: { version: { type: "integer" } } },
          },
        });
      }
      if (args.includes("--direct") && args.includes("--require-server")) {
        return err(2, "invalid_args");
      }
      if (
        cmd === "init" &&
        args.includes("--password") &&
        args.includes("--password-stdin")
      ) {
        return err(2, "invalid_args");
      }
      if (args.filter((a) => a === "--format").length > 1)
        return err(2, "invalid_args");
      if (args.filter((a) => a === "--profile").length > 1)
        return err(2, "invalid_args");
      if (cmd === "detach" && args.includes("--label"))
        return err(2, "invalid_args");
      if (
        cmd === "diagnostics" &&
        args.includes("--follow") &&
        args.includes("--detail")
      ) {
        return err(2, "invalid_args");
      }
      if (cmd === "top" && args.includes("http://127.0.0.1:9"))
        return err(1, "server_unavailable");
      if (
        args.includes("--bogus-flag") ||
        args.includes("-x") ||
        args.includes("--wizard")
      ) {
        return err(2, "invalid_args");
      }
      if (args.some((a) => a === "--ready=false" || a === "--blocked=false")) {
        return err(2, "invalid_args");
      }
      if (["cancel", "done", "edit", "reopen", "rm"].includes(cmd)) {
        const refusedArg = args.find(
          (a) =>
            a.startsWith("--") &&
            a !== "--expected-version" &&
            a !== "--format" &&
            ![
              "--title",
              "--dependency-fingerprint",
              "--with-dependencies",
              "--dry-run",
              "--force",
            ].includes(a),
        );
        if (
          refusedArg ||
          (cmd !== "rm" &&
            args.some(
              (a) =>
                a.startsWith("--force") ||
                a.startsWith("--dry-run") ||
                a.startsWith("--with-dependencies"),
            )) ||
          (cmd !== "edit" && args.some((a) => a.startsWith("--title")))
        ) {
          return err(2, "invalid_args");
        }
      }
      if (cmd === "edit") {
        if (args.some((a) => a.startsWith("--dependency-fingerprint")))
          return err(2, "invalid_args");
        const id = args[1] ?? "";
        const expectedV = Number(args[args.indexOf("--expected-version") + 1]);
        const current = tasks.get(id);
        if (!current) return err(3, "not_found");
        if (current.version !== expectedV) {
          return err(4, "occ_conflict", { current_version: current.version });
        }
        const next = { ...current, version: current.version + 1 };
        tasks.set(id, next);
        return ok({ task: next });
      }
      if (cmd === "add") {
        const title = args[1] ?? "";
        if (!title.trim()) return err(2, "title_required");
        if (
          args.includes("--energy") &&
          args[args.indexOf("--energy") + 1] === "99"
        ) {
          return err(2, "validation");
        }
        if (args.includes("--external-id")) {
          const ext = args[args.indexOf("--external-id") + 1] ?? "";
          if (extIds.has(ext)) return err(2, "external_id_conflict");
          extIds.add(ext);
        }
        const descFlag = args.find((a) => a.startsWith("--desc="));
        const description = descFlag
          ? descFlag.slice("--desc=".length)
          : undefined;
        const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
        const task = {
          id,
          title: args.includes("--parse") ? "Buy milk" : title,
          version: 1,
          priority: args.includes("p1") ? "P1" : "P2",
          ...(description !== undefined ? { description } : {}),
        };
        tasks.set(id, task);
        return ok({ task });
      }
      if (cmd === "depend") {
        const depId = args[1] ?? "";
        const blockerId = args[args.indexOf("--on") + 1] ?? "";
        const depTask = tasks.get(depId);
        if (closedIds.has(blockerId)) return err(2, "blocks_done_task");
        if (blockedIds.has(blockerId)) return err(2, "dependency_cycle");
        if (!depTask) return err(3, "not_found");
        blockedIds.add(depId);
        blockerIds.add(blockerId);
        const next = { ...depTask, version: depTask.version + 1 };
        tasks.set(depId, next);
        return ok({ dependent_to_version: next.version });
      }
      if (cmd === "done") {
        const id = args[1] ?? "";
        if (blockedIds.has(id)) return err(2, "blocked");
        closedIds.add(id);
        const task = tasks.get(id);
        if (task) {
          const next = { ...task, version: task.version + 1 };
          tasks.set(id, next);
          return ok({ task: next });
        }
        return ok({ task: { id, version: 2 } });
      }
      if (cmd === "rm") {
        const id = args[1] ?? "";
        if (blockerIds.has(id)) return err(2, "has_dependencies");
        return ok({ removed: true });
      }
      if (cmd === "attach") return err(2, "invalid_attachment");
      if (cmd === "snapshot" && args[1] === "show")
        return err(2, "invalid_snapshot");
      if (cmd === "profile" && args[1] === "delete")
        return err(2, "last_profile");
      if (cmd === "lookup" && args[args.indexOf("--prefix") + 1] === "a")
        return err(2, "search_too_broad");
      if (cmd === "show") {
        const task = tasks.get(args[1] ?? "");
        return task ? ok({ task }) : err(3, "not_found");
      }
      if (cmd === "history") {
        return ok({
          entries: [
            { event: { task: { version: 1 } } },
            { event: { before: { version: 1 }, after: { version: 2 } } },
          ],
        });
      }
      if (cmd === "list") return ok({ tasks: [...tasks.values()] });
      if (cmd === "parse") return ok({ title: "alpha --world" });
      return ok({ ok: true, commands: ["add", "history", "list"] });
    },
  };
}

describe("m7-1 Track 2 CLI parity batches and P2 e1e1341a classifier", () => {
  it("partitions 100% of all 1,077 non-green non-server CLI parity rows with zero gaps or duplicates", () => {
    const partition = loadTrack2Partition();
    verifyPartitionCompleteness(partition);

    expect(partition.all.length).toBe(1077);
    expect(partition.counts).toEqual({
      "flag-matrix": 905,
      "argv-refusals": 77,
      "commands-and-help": 44,
      "errors-and-exit": 41,
      "task-version-parity": 10,
    });
    for (const row of partition.all) {
      expect(row.id.startsWith("cli.")).toBe(true);
      expect(row.id.startsWith("cli.server.")).toBe(false);
      expect(row.policy).toBe("parity");
    }
    expect(commandPathFromSlug("todo")).toEqual([]);
    expect(commandPathFromSlug("diagnostics-runs")).toEqual([
      "diagnostics",
      "runs",
    ]);
    expect(commandPathFromSlug("sync-obsidian")).toEqual(["sync", "obsidian"]);
    expect(commandPathFromSlug("attach-many")).toEqual(["attach-many"]);
    expect(commandPathFromSlug("label-attachment")).toEqual([
      "label-attachment",
    ]);
    expect(() => classifyTrack2Batch("http.operation.reads.catalog")).toThrow();
  });

  it("executes all 5 consolidated batches cleanly over a paired CLI mock and builds validated Track 2 evidence", async () => {
    const partition = loadTrack2Partition();
    const flagMap = new Map<string, string[]>();
    for (const row of partition.byBatch["flag-matrix"]) {
      const parsed = parseFlagRowId(row.id);
      const list = flagMap.get(parsed.cmdSlug) ?? [];
      list.push(parsed.flagToken);
      flagMap.set(parsed.cmdSlug, list);
    }
    const ctx: CliPairContext = {
      candidate: createMockCliSide("candidate", flagMap),
      rewrite: createMockCliSide("rewrite", flagMap),
      outDir: "/mock/out",
    };

    const flagReport = await runFlagMatrixBatch(
      ctx,
      partition.byBatch["flag-matrix"],
    );
    const argvReport = await runArgvRefusalsBatch(
      ctx,
      partition.byBatch["argv-refusals"],
    );
    const cmdOut = await runCommandsAndHelpBatch(
      ctx,
      partition.byBatch["commands-and-help"],
    );
    const errReport = await runErrorsAndExitBatch(
      ctx,
      partition.byBatch["errors-and-exit"],
    );
    const verReport = await runTaskVersionParityBatch(
      ctx,
      partition.byBatch["task-version-parity"],
    );

    const reports = [
      flagReport,
      argvReport,
      cmdOut.batchReport,
      errReport,
      verReport,
    ];
    for (const report of reports) {
      expect(
        report.failed,
        `${report.batch} failures: ${JSON.stringify(report.results.filter((r) => r.status === "fail"))}`,
      ).toBe(0);
    }
    const allResults = reports.flatMap((r) => r.results);
    expect(allResults).toHaveLength(1077);

    const fragment = buildTrack2EvidenceFragment(
      partition.all,
      allResults,
      (row, result) => `${result.batch} verified ${row.scenario}`,
    );
    expect(Object.keys(fragment)).toHaveLength(1077);

    const byId = new Map(partition.all.map((row) => [row.id, row]));
    for (const [id, entry] of Object.entries(fragment)) {
      const row = byId.get(id);
      expect(row).toBeDefined();
      if (!row) continue;
      expect(entry.rewrite.kind).toBe("differential");
      expect(entry.rewrite.result).toBe("green");
      expect(entry.rewrite.scenario).toBe(row.scenario);
      expect(withEvidence(row, entry).proof).toBe("green-rewrite");
    }

    const partial = buildTrack2EvidenceFragment(
      partition.all,
      [
        {
          id: "cli.command.catalog",
          batch: "commands-and-help",
          scenario: "catalog",
          status: "fail",
          detail: "boom",
        },
      ],
      () => "unused",
    );
    expect(partial).toEqual({});

    const serverRow = loadInventory().find((r) =>
      r.id.startsWith("cli.server."),
    );
    expect(serverRow).toBeDefined();
    if (serverRow) {
      expect(() =>
        buildTrack2EvidenceFragment(
          [serverRow],
          [
            {
              id: serverRow.id,
              batch: "commands-and-help",
              scenario: serverRow.scenario,
              status: "pass",
              detail: "bad",
            },
          ],
          () => "bad",
        ),
      ).toThrow();
    }
  });

  it("classifies P2 e1e1341a --help and todo schema diffs accurately", () => {
    expect(
      compareHelpOutputs({
        command: "add",
        format: "text",
        candidateExit: 0,
        rewriteExit: 0,
        candidateText: "Usage: todo add\nFlags: --due --format\n",
        rewriteText: "Usage: todo add\nFlags: --due --format\n",
      }).classification,
    ).toBe("exact-byte-match");

    expect(
      compareHelpOutputs({
        command: "add",
        format: "json",
        candidateExit: 0,
        rewriteExit: 0,
        candidateText: JSON.stringify({
          generated_at: "2026-01-01T00:00:00Z",
          text: "Help --due",
        }),
        rewriteText: JSON.stringify({
          generated_at: "2026-11-24T00:00:00Z",
          text: "Help --due",
        }),
      }).classification,
    ).toBe("volatile-only-match");

    expect(
      compareHelpOutputs({
        command: "list",
        format: "text",
        candidateExit: 0,
        rewriteExit: 0,
        candidateText: "Usage: todo list --due --format --no-color",
        rewriteText:
          "Usage: todo list --due\nSee todo --help for global flags.",
      }),
    ).toMatchObject({
      classification: "approved-difference-candidate",
      reason: "help-global-flag-layout",
    });

    expect(
      compareHelpOutputs({
        command: "list",
        format: "text",
        candidateExit: 0,
        rewriteExit: 0,
        candidateText: "Usage: todo list --due --overdue",
        rewriteText: "Usage: todo list --due",
      }),
    ).toMatchObject({
      classification: "regression",
      reason: "help-missing-local-flag",
    });

    const metaOnly = compareSchemaOutputs({
      command: "add",
      candidateExit: 0,
      rewriteExit: 0,
      candidateText: JSON.stringify({
        generated_at: "2026-01-01T00:00:00Z",
        $comment: "old",
        type: "object",
        required: ["id", "title"],
        properties: { title: { type: "string" }, id: { type: "string" } },
      }),
      rewriteText: JSON.stringify({
        generated_at: "2026-11-24T00:00:00Z",
        $comment: "new",
        type: "object",
        required: ["title", "id"],
        properties: { id: { type: "string" }, title: { type: "string" } },
      }),
    });
    expect(metaOnly.classification).toBe("approved-difference-candidate");
    expect(metaOnly.reason).toBe("schema-metadata-only");

    const drift = compareSchemaOutputs({
      command: "edit",
      candidateExit: 0,
      rewriteExit: 0,
      candidateText: JSON.stringify({
        type: "object",
        properties: { version: { type: "integer" } },
      }),
      rewriteText: JSON.stringify({
        type: "object",
        properties: { version: { type: "string" } },
      }),
    });
    expect(drift.classification).toBe("regression");
    expect(drift.reason).toBe("schema-semantic-drift");

    const report = buildE1e1341aReport(
      [
        compareHelpOutputs({
          command: "list",
          format: "text",
          candidateExit: 0,
          rewriteExit: 0,
          candidateText: "todo list --due --overdue",
          rewriteText: "todo list --due",
        }),
      ],
      [metaOnly],
      2,
    );
    const md = formatE1e1341aMarkdown(report);
    expect(md).toContain("Approved-difference candidates: 1");
    expect(md).toContain("Regressions: 1");
    expect(BATCH_NAMES).toHaveLength(5);
  });

  it("enforces port-free isolation, < 600 lines, ADR-0010, and zero machine path hygiene", () => {
    const cliDir = join(repoRoot, "harness/scripts/m7-1/cli");
    for (const file of readdirSync(cliDir)) {
      const content = readFileSync(join(cliDir, file), "utf8");
      expect(content).not.toMatch(/\/Users\/|\/home\//u);
      if (file.endsWith(".ts")) {
        expect(content.split("\n").length).toBeLessThan(600);
        expect(content).not.toMatch(
          /from\s+["'][^"']*(?:@todo|apps|packages)/u,
        );
      }
    }
    const thisTest = readFileSync(fileURLToPath(import.meta.url), "utf8");
    expect(thisTest).not.toMatch(/\/Users\/|\/home\//u);
    expect(thisTest).not.toMatch(
      /from\s+["'][^"']*(?:harness-exec|scripts\/m7-1\/cli\/run|src\/isolation)/u,
    );
    const doc = readFileSync(
      join(repoRoot, "docs/units/M7-1-track2-cli.md"),
      "utf8",
    );
    expect(doc).not.toMatch(/\/Users\/|\/home\//u);
  });
});
