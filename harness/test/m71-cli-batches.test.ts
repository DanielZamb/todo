import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { loadInventory, withEvidence } from "../ledger/inventory.ts";
import { readLedger } from "../ledger/query.ts";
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
  isTrack2CliParityRow,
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
const KNOWN_SCHEMAS = new Set(
  "add,error,history,list,config get,profile list,schema".split(","),
);
const ALLOWED_MUT = new Set(
  "--expected-version,--format,--external-id,--title,--dependency-fingerprint,--with-dependencies,--dry-run,--force".split(
    ",",
  ),
);
const BAD_ARGS = new Set(
  "--bogus-flag,-x,--wizard,--ready=false,--blocked=false,--profile=,--credential-profile=".split(
    ",",
  ),
);
const arg = (args: readonly string[], flag: string) =>
  args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
const sel = (args: readonly string[], f: string) =>
  args.filter((a) => a === f || a.startsWith(`${f}=`)).length;

type MockTask = {
  id: string;
  title: string;
  version: number;
  ext: string | null;
  description?: string;
  deleted?: boolean;
};
type MockHist = {
  seq: number;
  outcome: string;
  event: {
    kind: string;
    task?: unknown;
    before?: unknown;
    after?: unknown;
    prevExt?: string;
  };
};

function badArgs(
  side: "candidate" | "rewrite",
  cmd: string,
  args: readonly string[],
): boolean {
  if (
    args.some((a) => BAD_ARGS.has(a)) ||
    args.filter((a) => a === "--format").length > 1
  )
    return true;
  if (
    side === "rewrite" &&
    (sel(args, "--profile") > 1 || sel(args, "--credential-profile") > 1)
  )
    return true;
  if (
    (args.includes("--direct") && args.includes("--require-server")) ||
    (cmd === "detach" && args.includes("--label"))
  )
    return true;
  if (
    cmd === "init" &&
    args.includes("--password") &&
    args.includes("--password-stdin")
  )
    return true;
  if (!["cancel", "done", "edit", "reopen", "rm"].includes(cmd)) return false;
  if (args.some((a) => a.startsWith("--") && !ALLOWED_MUT.has(a))) return true;
  return (
    (cmd !== "rm" &&
      args.some((a) => /^--(?:force|dry-run|with-dependencies)/u.test(a))) ||
    (cmd !== "edit" && args.some((a) => a.startsWith("--title")))
  );
}

function createMockCliSide(
  side: "candidate" | "rewrite",
  flagsByCmd: ReadonlyMap<string, readonly string[]>,
  scratch: string,
): CliSideRunner {
  let seq = 0,
    opSeq = 0,
    snapSeq = 0;
  const tasks = new Map<string, MockTask>(),
    extIds = new Set<string>(),
    blockers = new Map<string, Set<string>>(),
    dependents = new Map<string, Set<string>>(),
    closed = new Set<string>(),
    hist = new Map<string, MockHist[]>(),
    snaps = new Map<string, { id: string; path: string; expected: string }>();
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
    stderrOnly = false,
  ): CliInvocationResult => {
    const line = `${JSON.stringify({ generated_at: "2026-11-24T00:00:00Z", code, message: code, ...(details ? { details } : {}) })}\n`;
    return {
      exitCode,
      signal: null,
      stdout: stderrOnly ? "" : line,
      stderr: stderrOnly ? line : "",
    };
  };
  const nextId = () =>
    `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  const touchVer = (id: string, title: string) => {
    const t = tasks.get(id);
    const next = t
      ? { ...t, version: t.version + 1 }
      : { id, title, version: 2, ext: null };
    if (t) tasks.set(id, { ...t, version: t.version + 1 });
    return ok({ task: next });
  };

  return {
    side,
    home: join(scratch, `${side}-home`),
    database: join(scratch, `${side}.db`),
    port: side === "candidate" ? 50001 : 50002,
    serverUrl: `http://127.0.0.1:${side === "candidate" ? 50001 : 50002}`,
    profileName: "bench",
    writeTempFile(name, text) {
      const p = join(scratch, `${side}-${name}`);
      writeFileSync(p, text, "utf8");
      return p;
    },
    async runCli(args) {
      const cmd = args[0] ?? "";
      if (args.includes("--help") || cmd === "help") {
        const sub =
          cmd === "help"
            ? (args[1] ?? "todo")
            : args.slice(0, args.indexOf("--help")).join("-") || "todo";
        const body = `Purpose: ${sub}\nDefaults and flags:\n${(flagsByCmd.get(sub) ?? flagsByCmd.get("todo") ?? []).join("\n")}\nGlobal flags: todo --help`;
        return arg(args, "--format") === "json"
          ? ok({ generated_at: "2026-11-24T00:00:00Z", text: body })
          : { exitCode: 0, signal: null, stdout: `${body}\n`, stderr: "" };
      }
      if (cmd === "--version" || cmd === "-v")
        return {
          exitCode: 0,
          signal: null,
          stdout: "todo 0.1.0\n",
          stderr: "",
        };
      if (cmd === "--completions")
        return { exitCode: 0, signal: null, stdout: "# bash\n", stderr: "" };
      if (cmd === "schema") {
        if (args[1] === "--list")
          return ok({
            commands: ["add", "history", "list", "config get", "profile list"],
          });
        if (args.length > 2 || !KNOWN_SCHEMAS.has(args[1] ?? ""))
          return err(2, "invalid_args");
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
      if (
        cmd === "diagnostics" &&
        args.includes("--follow") &&
        args.includes("--detail")
      )
        return err(2, "invalid_args", undefined, true);
      if (cmd === "top" && args.includes("http://127.0.0.1:9"))
        return err(1, "server_unavailable");
      if (badArgs(side, cmd, args)) return err(2, "invalid_args");
      if (cmd === "edit") {
        if (args.some((a) => a.startsWith("--dependency-fingerprint")))
          return err(2, "invalid_args");
        const id = args[1] ?? "",
          cur = tasks.get(id);
        if (!cur) return err(3, "not_found");
        if (cur.version !== Number(arg(args, "--expected-version")))
          return err(4, "occ_conflict", { current_version: cur.version });
        const prevExt =
          arg(args, "--external-id") === "" && cur.ext ? cur.ext : undefined;
        if (prevExt) extIds.delete(prevExt);
        const next = {
          ...cur,
          version: cur.version + 1,
          ext: prevExt ? null : cur.ext,
        };
        tasks.set(id, next);
        hist.set(id, [
          ...(hist.get(id) ?? []),
          {
            seq: ++opSeq,
            outcome: "committed",
            event: {
              kind: "TaskEdited",
              before: cur,
              after: next,
              ...(prevExt ? { prevExt } : {}),
            },
          },
        ]);
        return ok({ task: next });
      }
      if (cmd === "revert") {
        const s = Number(args[1]);
        for (const list of hist.values())
          if (
            list.some(
              (e) =>
                e.seq === s && e.event.prevExt && extIds.has(e.event.prevExt),
            )
          )
            return err(2, "external_id_conflict");
        return ok({ task: { id: "reverted", version: 2 } });
      }
      if (cmd === "add") {
        const title = args[1] ?? "";
        if (!title.trim()) return err(2, "title_required");
        const ext = arg(args, "--external-id") ?? null;
        if (ext) {
          if (extIds.has(ext)) return err(2, "external_id_conflict");
          extIds.add(ext);
        }
        const desc = args.find((a) => a.startsWith("--desc="))?.slice(7),
          id = nextId();
        const task: MockTask = {
          id,
          title: args.includes("--parse") ? "Buy milk" : title,
          version: 1,
          ext,
          ...(desc !== undefined ? { description: desc } : {}),
        };
        tasks.set(id, task);
        hist.set(id, [
          {
            seq: ++opSeq,
            outcome: "committed",
            event: { kind: "TaskCreated", task },
          },
        ]);
        return ok({
          task: { ...task, priority: args.includes("p1") ? "P1" : "P2" },
        });
      }
      if (cmd === "import") {
        const raw = JSON.parse(readFileSync(args[1] ?? "", "utf8")) as {
          external_id?: string;
          title?: string;
          description?: string;
          attachments?: { path?: string }[];
        }[];
        const items = raw.map((it) => {
          if (!it.title)
            return {
              external_id: it.external_id ?? "",
              outcome: "rejected",
              error: { exit_code: 2, code: "title_required" },
            };
          if (it.attachments?.some((a) => a.path?.startsWith("/nonexistent/")))
            return {
              external_id: it.external_id ?? "",
              outcome: "rejected",
              error: { exit_code: 2, code: "invalid_attachment" },
            };
          const id = nextId();
          if (!args.includes("--dry-run"))
            tasks.set(id, {
              id,
              title: it.title,
              version: 1,
              ext: it.external_id ?? null,
              ...(it.description ? { description: it.description } : {}),
            });
          return {
            external_id: it.external_id ?? "",
            outcome: "created",
            task_id: id,
          };
        });
        const rejected = items.filter((i) => i.outcome === "rejected").length;
        return {
          exitCode: rejected > 0 ? 2 : 0,
          signal: null,
          stdout: `${JSON.stringify({ generated_at: "2026-11-24T00:00:00Z", items, totals: { rejected } })}\n`,
          stderr: "",
        };
      }
      if (cmd === "copy")
        return arg(args, "--to") === "bench"
          ? {
              exitCode: 2,
              signal: null,
              stdout: `${JSON.stringify({ dry_run: true, code: "invalid_args", results: [{ outcome: "validation" }] })}\n`,
              stderr: "",
            }
          : ok({ results: [{ outcome: "copied" }] });
      if (cmd === "depend") {
        const [depId, blockerId] = [args[1] ?? "", arg(args, "--on") ?? ""],
          dep = tasks.get(depId);
        if (blockers.get(blockerId)?.has(depId))
          return err(2, "dependency_cycle");
        if (!dep) return err(3, "not_found");
        blockers.set(
          depId,
          (blockers.get(depId) ?? new Set<string>()).add(blockerId),
        );
        dependents.set(
          blockerId,
          (dependents.get(blockerId) ?? new Set<string>()).add(depId),
        );
        const next = { ...dep, version: dep.version + 1 };
        tasks.set(depId, next);
        return ok({ dependent_to_version: next.version });
      }
      if (cmd === "done") {
        const id = args[1] ?? "";
        if ([...(blockers.get(id) ?? [])].some((b) => !closed.has(b)))
          return err(2, "blocked");
        closed.add(id);
        return touchVer(id, "done");
      }
      if (cmd === "reopen") {
        const id = args[1] ?? "",
          doneDep = [...(dependents.get(id) ?? [])].find((d) => closed.has(d));
        if (doneDep)
          return err(2, "blocks_done_task", {
            task_id: id,
            done_dependents: [{ id: doneDep }],
            follow_up_depends_on: doneDep,
          });
        closed.delete(id);
        return touchVer(id, "reopen");
      }
      if (cmd === "rm") {
        const id = args[1] ?? "",
          t = tasks.get(id);
        if ((dependents.get(id)?.size ?? 0) > 0)
          return err(2, "has_dependencies");
        if (t) tasks.set(id, { ...t, deleted: true });
        return ok({ removed: true });
      }
      if (cmd === "snapshot") {
        if (args[1] === "create") {
          const id = `snap-${++snapSeq}`,
            path = join(scratch, `${side}-${id}.sqlite`);
          writeFileSync(path, "ok", "utf8");
          snaps.set(id, { id, path, expected: "ok" });
          return ok({ snapshot: { id, path } });
        }
        if (args[1] === "show") {
          const s = snaps.get(args[2] ?? "");
          return s ? ok({ snapshot: s }) : err(3, "not_found");
        }
        if (args[1] === "restore") {
          const s = snaps.get(args[2] ?? "");
          return !s || readFileSync(s.path, "utf8") !== s.expected
            ? err(2, "invalid_snapshot")
            : ok({ restore: { id: s.id } });
        }
        return ok({ snapshots: [] });
      }
      if (cmd === "profile" && args[1] === "delete")
        return err(2, "last_profile");
      if (cmd === "show") {
        const t = tasks.get(args[1] ?? "");
        return t && !t.deleted ? ok({ task: t }) : err(3, "not_found");
      }
      if (cmd === "history")
        return ok({
          entries: hist.get(args[1] ?? "") ?? [
            {
              seq: ++opSeq,
              outcome: "committed",
              event: { kind: "TaskCreated", task: { version: 1 } },
            },
            {
              seq: ++opSeq,
              outcome: "committed",
              event: {
                kind: "TaskEdited",
                before: { version: 1 },
                after: { version: 2 },
              },
            },
          ],
        });
      if (cmd === "list")
        return args.includes("--text") &&
          [...tasks.values()].some(
            (t) => !t.deleted && (t.description?.length ?? 0) >= 100_000,
          )
          ? err(2, "search_too_broad")
          : ok({ tasks: [...tasks.values()].filter((t) => !t.deleted) });
      return cmd === "parse"
        ? ok({ title: "alpha --world" })
        : ok({ ok: true, commands: ["add", "history", "list"] });
    },
  };
}

function preTrack2EvidenceJson(): string {
  const raw = JSON.parse(
    readFileSync(new URL("../ledger/evidence.json", import.meta.url), "utf8"),
  ) as Record<string, { rewrite?: { citation?: string } }>;
  const stripped: Record<string, unknown> = {};
  for (const [id, entry] of Object.entries(raw)) {
    const isMergedTrack2 =
      id.startsWith("cli.") &&
      !id.startsWith("cli.server.") &&
      typeof entry?.rewrite?.citation === "string" &&
      entry.rewrite.citation.startsWith("M7-1 Track 2 (");
    if (!isMergedTrack2) stripped[id] = entry;
  }
  return JSON.stringify(stripped);
}

function dynamicExpectedTrack2(evidenceJson: string = preTrack2EvidenceJson()) {
  const expectedAll = readLedger(loadInventory(), evidenceJson).filter((e) =>
    isTrack2CliParityRow(e, e.evidence.rewrite?.result),
  );
  const counts = Object.fromEntries(BATCH_NAMES.map((n) => [n, 0])) as Record<
    (typeof BATCH_NAMES)[number],
    number
  >;
  for (const row of expectedAll) counts[classifyTrack2Batch(row.id)] += 1;
  return { expectedAll, counts };
}

describe("m7-1 Track 2 CLI parity batches and P2 e1e1341a classifier", () => {
  it("partitions 100% of all non-green non-server CLI parity rows dynamically from inventory with zero gaps", () => {
    const preTrack2 = preTrack2EvidenceJson();
    const { expectedAll, counts } = dynamicExpectedTrack2(preTrack2);
    const partition = loadTrack2Partition(loadInventory(), preTrack2);
    verifyPartitionCompleteness(partition);
    expect(partition.all.length).toBe(expectedAll.length);
    expect(partition.all.length).toBeGreaterThan(1000);
    expect(partition.counts).toEqual(counts);
    expect(partition.counts["commands-and-help"]).toBeGreaterThanOrEqual(44);
    expect(loadTrack2Partition().all).toEqual([]);
    for (const row of partition.all)
      expect(
        row.id.startsWith("cli.") &&
          !row.id.startsWith("cli.server.") &&
          row.policy === "parity",
      ).toBe(true);
    expect(commandPathFromSlug("todo")).toEqual([]);
    expect(commandPathFromSlug("diagnostics-runs")).toEqual([
      "diagnostics",
      "runs",
    ]);
    expect(commandPathFromSlug("sync-obsidian")).toEqual(["sync", "obsidian"]);
    expect(() => classifyTrack2Batch("http.operation.reads.catalog")).toThrow();
  });

  it("executes all 5 consolidated batches cleanly over a paired CLI mock and builds validated Track 2 evidence", async () => {
    const partition = loadTrack2Partition(
      loadInventory(),
      preTrack2EvidenceJson(),
    );
    const flagMap = new Map<string, string[]>();
    for (const row of partition.byBatch["flag-matrix"]) {
      const parsed = parseFlagRowId(row.id);
      flagMap.set(parsed.cmdSlug, [
        ...(flagMap.get(parsed.cmdSlug) ?? []),
        parsed.flagToken,
      ]);
    }
    const scratch = mkdtempSync(join(tmpdir(), "m71-mock-"));
    try {
      const ctx: CliPairContext = {
        candidate: createMockCliSide("candidate", flagMap, scratch),
        rewrite: createMockCliSide("rewrite", flagMap, scratch),
        outDir: join(scratch, "out"),
      };
      const reports = [
        await runFlagMatrixBatch(ctx, partition.byBatch["flag-matrix"]),
        await runArgvRefusalsBatch(ctx, partition.byBatch["argv-refusals"]),
        (
          await runCommandsAndHelpBatch(
            ctx,
            partition.byBatch["commands-and-help"],
          )
        ).batchReport,
        await runErrorsAndExitBatch(ctx, partition.byBatch["errors-and-exit"]),
        await runTaskVersionParityBatch(
          ctx,
          partition.byBatch["task-version-parity"],
        ),
      ];
      for (const report of reports)
        expect(
          report.failed,
          `${report.batch}: ${JSON.stringify(report.results.filter((r) => r.status === "fail"))}`,
        ).toBe(0);
      const allResults = reports.flatMap((r) => r.results);
      expect(allResults).toHaveLength(partition.all.length);
      const fragment = buildTrack2EvidenceFragment(
        partition.all,
        allResults,
        (row, res) => `${res.batch} verified ${row.scenario}`,
      );
      expect(Object.keys(fragment)).toHaveLength(partition.all.length);
      const firstRow = partition.all[0];
      if (firstRow)
        expect(withEvidence(firstRow, fragment[firstRow.id]).proof).toBe(
          "green-rewrite",
        );
      const diagRow = partition.byBatch["argv-refusals"].find(
        (r) => r.id === "cli.argv.diagnostics-follow-detail",
      );
      expect(diagRow).toBeDefined();
      if (diagRow) {
        const badSide: CliSideRunner = {
          ...ctx.rewrite,
          async runCli() {
            return {
              exitCode: 2,
              signal: null,
              stdout: `${JSON.stringify({ code: "invalid_args" })}\n`,
              stderr: "",
            };
          },
        };
        expect(
          (await runArgvRefusalsBatch({ ...ctx, rewrite: badSide }, [diagRow]))
            .failed,
        ).toBe(1);
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("classifies P2 e1e1341a --help and todo schema diffs accurately without false positives", () => {
    const help = (
      command: string,
      candidateText: string,
      rewriteText: string,
      format: "text" | "json" = "text",
    ) =>
      compareHelpOutputs({
        command,
        format,
        candidateExit: 0,
        rewriteExit: 0,
        candidateText,
        rewriteText,
      });
    const schema = (
      command: string,
      candidateExit: number,
      rewriteExit: number,
      cObj: unknown,
      rObj: unknown,
    ) =>
      compareSchemaOutputs({
        command,
        candidateExit,
        rewriteExit,
        candidateText: JSON.stringify(cObj),
        rewriteText: JSON.stringify(rObj),
      });
    expect(
      help(
        "add",
        "Usage: todo add\nFlags: --due\n",
        "Usage: todo add\nFlags: --due\n",
      ).classification,
    ).toBe("exact-byte-match");
    expect(
      help(
        "add",
        JSON.stringify({ generated_at: "1", text: "Help --due" }),
        JSON.stringify({ generated_at: "2", text: "Help --due" }),
        "json",
      ).classification,
    ).toBe("volatile-only-match");
    expect(
      help(
        "list",
        "Usage: todo list --due --format",
        "Usage: todo list --due\nSee todo --help for global flags.",
      ),
    ).toMatchObject({
      classification: "approved-difference-candidate",
      reason: "help-global-flag-layout",
    });
    expect(
      help(
        "list",
        "Usage: todo list --due --overdue",
        "Usage: todo list --due",
      ),
    ).toMatchObject({
      classification: "regression",
      reason: "help-missing-local-flag",
    });
    expect(
      help(
        "todo",
        "DESCRIPTION\nDefaults and flags:\n--format md|json\nExamples:\ntodo init --password-stdin\ntodo add 'x' --priority P1\nOPTIONS\n  --format  out\nCOMMANDS\n  add  create (--desc)",
        "DESCRIPTION\nDefaults and flags:\n--format md|json\nExamples:\ntodo list\nOPTIONS\n  --format  out\nCOMMANDS\n  add  create",
      ).classification,
    ).toBe("approved-difference-candidate");
    expect(
      help(
        "todo",
        "OPTIONS\n  --format  out\n  --direct  mode",
        "OPTIONS\n  --format  out",
      ),
    ).toMatchObject({
      classification: "regression",
      reason: "help-missing-local-flag",
    });
    expect(
      schema(
        "config get",
        2,
        2,
        { code: "invalid_args" },
        { code: "invalid_args" },
      ),
    ).toMatchObject({
      classification: "exact-byte-match",
      reason: "schema-both-exit-2",
    });
    expect(
      schema(
        "config get",
        2,
        2,
        { code: "invalid_args", a: 1 },
        { code: "invalid_args", a: 2 },
      ),
    ).toMatchObject({
      classification: "approved-difference-candidate",
      reason: "schema-both-exit-2",
    });
    const metaOnly = schema(
      "add",
      0,
      0,
      {
        generated_at: "1",
        $comment: "old",
        type: "object",
        required: ["id", "title"],
        properties: { title: { type: "string" }, id: { type: "string" } },
      },
      {
        generated_at: "2",
        $comment: "new",
        type: "object",
        required: ["title", "id"],
        properties: { id: { type: "string" }, title: { type: "string" } },
      },
    );
    expect(metaOnly.reason).toBe("schema-metadata-only");
    expect(
      schema(
        "edit",
        0,
        0,
        { type: "object", properties: { version: { type: "integer" } } },
        { type: "object", properties: { version: { type: "string" } } },
      ),
    ).toMatchObject({
      classification: "regression",
      reason: "schema-semantic-drift",
    });
    const md = formatE1e1341aMarkdown(
      buildE1e1341aReport(
        [help("list", "todo list --due --overdue", "todo list --due")],
        [metaOnly],
        2,
      ),
    );
    expect(md).toContain("Approved-difference candidates: 1");
    expect(md).toContain("Regressions: 1");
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
    expect(
      readFileSync(join(repoRoot, "docs/units/M7-1-track2-cli.md"), "utf8"),
    ).not.toMatch(/\/Users\/|\/home\//u);
  });
});
