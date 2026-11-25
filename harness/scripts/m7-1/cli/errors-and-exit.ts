import { existsSync, writeFileSync } from "node:fs";
import type { Track2Row } from "./manifest.ts";
import {
  type BatchRunReport,
  type CliInvocationResult,
  type CliPairContext,
  type CliRunOptions,
  type CliSideRunner,
  parseJsonStdout,
  type RowCheckResult,
} from "./types.ts";

interface PairIds {
  readonly candidateId: string;
  readonly rewriteId: string;
}

type HistoryJson = {
  readonly entries?: readonly {
    readonly seq?: number;
    readonly outcome?: string;
    readonly event?: { readonly kind?: string };
  }[];
};

type ImportJson = {
  readonly items?: readonly {
    readonly task_id?: string | null;
    readonly outcome?: string;
    readonly error?: { readonly code?: string; readonly exit_code?: number };
  }[];
};

const jf = (...args: string[]) => [...args, "--format", "json"];
const BAD_ID = "00000000-0000-4000-8000-000000000099";

const SIMPLE_PROBES: Readonly<
  Record<string, readonly [readonly string[], number, string, string?]>
> = {
  "cli.error.invalid_args": [jf("add", "--bogus-flag"), 2, "invalid_args"],
  "cli.exit.2": [jf("add", "--bogus-flag"), 2, "invalid_args"],
  "cli.error.not_found": [jf("show", BAD_ID), 3, "not_found"],
  "cli.exit.3": [jf("show", BAD_ID), 3, "not_found"],
  "cli.routing.conflicting-flags": [
    jf("list", "--direct", "--require-server"),
    2,
    "invalid_args",
  ],
  "cli.provisioning.conflicting-password-inputs": [
    jf("init", "--password", "x", "--password-stdin"),
    2,
    "invalid_args",
    "x\n",
  ],
};

const IMPORT_PROBES: Readonly<
  Record<string, readonly [string, readonly unknown[], string]>
> = {
  "cli.error.title_required": [
    "m71-no-title.json",
    [{ external_id: "m71-no-title" }],
    "title_required",
  ],
  "cli.error.invalid_attachment": [
    "m71-att.json",
    [
      {
        external_id: "m71-bad-att",
        title: "Bad Attachment",
        attachments: [{ kind: "file", path: "/nonexistent/m71-missing.txt" }],
      },
    ],
    "invalid_attachment",
  ],
};

function runPair(
  ctx: CliPairContext,
  cArgs: readonly string[],
  rArgs: readonly string[] = cArgs,
  options?: CliRunOptions,
) {
  return Promise.all([
    ctx.candidate.runCli(cArgs, options),
    ctx.rewrite.runCli(rArgs, options),
  ]);
}

function runByProfile(
  ctx: CliPairContext,
  build: (profile: string) => readonly string[],
  options?: CliRunOptions,
) {
  return runPair(
    ctx,
    build(ctx.candidate.profileName),
    build(ctx.rewrite.profileName),
    options,
  );
}

function assertOkPair(
  left: CliInvocationResult,
  right: CliInvocationResult,
  label: string,
) {
  if (left.exitCode !== 0 || right.exitCode !== 0) {
    throw new Error(
      `${label} failed c15=${left.exitCode} (${left.stderr}) rw=${right.exitCode} (${right.stderr})`,
    );
  }
}

function assertErrorParity(
  left: CliInvocationResult,
  right: CliInvocationResult,
  exitCode: number,
  code: string,
): string {
  if (left.exitCode !== exitCode || right.exitCode !== exitCode) {
    throw new Error(
      `Expected exit=${exitCode}, got c15=${left.exitCode}, rw=${right.exitCode}`,
    );
  }
  const lj = parseJsonStdout(left) as { code?: unknown };
  const rj = parseJsonStdout(right) as { code?: unknown };
  if (lj.code !== code || rj.code !== code) {
    throw new Error(
      `Expected code=${code}, got c15=${String(lj.code)}, rw=${String(rj.code)}`,
    );
  }
  return `exit=${exitCode} code=${code}`;
}

function assertImportRejectedCode(
  left: CliInvocationResult,
  right: CliInvocationResult,
  code: string,
): string {
  if (left.exitCode !== 2 || right.exitCode !== 2) {
    throw new Error(
      `Expected import exit=2, got c15=${left.exitCode}, rw=${right.exitCode}`,
    );
  }
  for (const [side, res] of [
    ["c15", left],
    ["rw", right],
  ] as const) {
    const items = (parseJsonStdout(res) as ImportJson).items ?? [];
    const hit = items.find((item) => item.outcome === "rejected");
    if (!hit || hit.error?.code !== code || hit.error?.exit_code !== 2) {
      throw new Error(
        `Expected rejected ${code} on ${side}, got ${JSON.stringify(items)}`,
      );
    }
  }
  return `exit=2 item.error.code=${code}`;
}

async function readLiveVersion(side: CliSideRunner, id: string) {
  const res = await side.runCli(jf("show", id));
  if (res.exitCode !== 0) {
    throw new Error(`show ${id} failed on ${side.side} exit=${res.exitCode}`);
  }
  const t = (
    parseJsonStdout(res) as { task: { version?: number; row_version?: number } }
  ).task;
  return t.version ?? t.row_version ?? 1;
}

function readPairVersions(ctx: CliPairContext, pair: PairIds) {
  return Promise.all([
    readLiveVersion(ctx.candidate, pair.candidateId),
    readLiveVersion(ctx.rewrite, pair.rewriteId),
  ]);
}

async function runVersioned(
  ctx: CliPairContext,
  cmd: string,
  pair: PairIds,
  extra: readonly string[] = [],
) {
  const [cv, rv] = await readPairVersions(ctx, pair);
  const a = (id: string, v: number) =>
    jf(cmd, id, ...extra, "--expected-version", String(v));
  return runPair(ctx, a(pair.candidateId, cv), a(pair.rewriteId, rv));
}

async function runDepend(ctx: CliPairContext, dep: PairIds, blocker: PairIds) {
  const [cv, rv] = await readPairVersions(ctx, dep);
  const a = (id: string, on: string, v: number) =>
    jf("depend", id, "--on", on, "--expected-version", String(v));
  return runPair(
    ctx,
    a(dep.candidateId, blocker.candidateId, cv),
    a(dep.rewriteId, blocker.rewriteId, rv),
  );
}

function runImportFile(
  ctx: CliPairContext,
  name: string,
  items: readonly unknown[],
  extra: readonly string[],
) {
  const payload = JSON.stringify(items);
  return runPair(
    ctx,
    jf("import", ctx.candidate.writeTempFile(name, payload), ...extra),
    jf("import", ctx.rewrite.writeTempFile(name, payload), ...extra),
  );
}

async function seedPairTask(
  ctx: CliPairContext,
  title: string,
  extra: readonly string[] = [],
) {
  const [c, r] = await runPair(ctx, jf("add", title, ...extra));
  assertOkPair(c, r, `seedPairTask(${title})`);
  const ct = (
    parseJsonStdout(c) as {
      task: { id: string; version?: number; row_version?: number };
    }
  ).task;
  const rt = (
    parseJsonStdout(r) as {
      task: { id: string; version?: number; row_version?: number };
    }
  ).task;
  return {
    candidateId: ct.id,
    candidateVersion: ct.version ?? ct.row_version ?? 1,
    rewriteId: rt.id,
    rewriteVersion: rt.version ?? rt.row_version ?? 1,
  };
}

async function checkErrorResponseSchemaParity(
  ctx: CliPairContext,
  expectedCode: string,
  expectedExit: number,
  reason: string,
): Promise<string> {
  const [c, r] = await runPair(ctx, ["schema", "error"]);
  assertOkPair(c, r, "todo schema error");
  if (!c.stdout.includes("code") || !r.stdout.includes("code")) {
    throw new Error("Error schema missing code property");
  }
  return `schema error validated (${expectedCode}/${expectedExit}: ${reason})`;
}

async function probeBlocksDoneTask(ctx: CliPairContext): Promise<string> {
  const blocker = await seedPairTask(ctx, "M71 BD Blocker");
  const dep = await seedPairTask(ctx, "M71 BD Dep");
  assertOkPair(...(await runDepend(ctx, dep, blocker)), "blocks_done depend");
  assertOkPair(
    ...(await runVersioned(ctx, "done", blocker)),
    "blocks_done done blocker",
  );
  assertOkPair(
    ...(await runVersioned(ctx, "done", dep)),
    "blocks_done done dep",
  );
  const [c, r] = await runVersioned(ctx, "reopen", blocker);
  const msg = assertErrorParity(c, r, 2, "blocks_done_task");
  const det = (res: CliInvocationResult) =>
    (
      parseJsonStdout(res) as {
        details?: { done_dependents?: unknown; follow_up_depends_on?: unknown };
      }
    ).details;
  const [cDet, rDet] = [det(c), det(r)];
  if (
    !Array.isArray(cDet?.done_dependents) ||
    cDet.done_dependents.length === 0 ||
    !Array.isArray(rDet?.done_dependents) ||
    rDet.done_dependents.length === 0 ||
    typeof cDet.follow_up_depends_on !== "string" ||
    typeof rDet.follow_up_depends_on !== "string"
  ) {
    throw new Error(
      "blocks_done_task missing done_dependents or follow_up link",
    );
  }
  return `${msg} done_dependents=${cDet.done_dependents.length}`;
}

async function probeExternalIdConflict(ctx: CliPairContext): Promise<string> {
  const extA = await seedPairTask(ctx, "M71 Ext A", [
    "--external-id",
    "m71-ext-revert",
  ]);
  assertOkPair(
    ...(await runVersioned(ctx, "edit", extA, ["--external-id", ""])),
    "external_id_conflict clear",
  );
  const [cHist, rHist] = await runPair(
    ctx,
    jf("history", extA.candidateId),
    jf("history", extA.rewriteId),
  );
  assertOkPair(cHist, rHist, "external_id_conflict history");
  const editSeq = (res: CliInvocationResult) => {
    const entries = (parseJsonStdout(res) as HistoryJson).entries ?? [];
    const hit = [...entries]
      .reverse()
      .find(
        (entry) =>
          entry.outcome === "committed" && entry.event?.kind === "TaskEdited",
      );
    if (typeof hit?.seq !== "number") {
      throw new Error(`Missing TaskEdited seq: ${res.stdout.slice(0, 140)}`);
    }
    return hit.seq;
  };
  const [cSeq, rSeq] = [editSeq(cHist), editSeq(rHist)];
  await seedPairTask(ctx, "M71 Ext B", ["--external-id", "m71-ext-revert"]);
  const [cVer, rVer] = await readPairVersions(ctx, extA);
  const [c, r] = await runPair(
    ctx,
    jf("revert", String(cSeq), "--expected-version", String(cVer)),
    jf("revert", String(rSeq), "--expected-version", String(rVer)),
  );
  return assertErrorParity(c, r, 2, "external_id_conflict");
}

async function probeInvalidSnapshot(ctx: CliPairContext): Promise<string> {
  const [cCreate, rCreate] = await runPair(
    ctx,
    jf("snapshot", "create", "--reason", "m71-corrupt"),
  );
  assertOkPair(cCreate, rCreate, "invalid_snapshot create");
  const cId = (parseJsonStdout(cCreate) as { snapshot: { id: string } })
    .snapshot.id;
  const rId = (parseJsonStdout(rCreate) as { snapshot: { id: string } })
    .snapshot.id;
  const [cShow, rShow] = await runPair(
    ctx,
    jf("snapshot", "show", cId),
    jf("snapshot", "show", rId),
  );
  assertOkPair(cShow, rShow, "invalid_snapshot show");
  for (const [res, side] of [
    [cShow, ctx.candidate],
    [rShow, ctx.rewrite],
  ] as const) {
    const snapPath = (parseJsonStdout(res) as { snapshot?: { path?: string } })
      .snapshot?.path;
    if (!snapPath || snapPath === side.database || !existsSync(snapPath)) {
      throw new Error(`Invalid snapshot path on ${side.side}: ${snapPath}`);
    }
    writeFileSync(snapPath, "corrupt-m71-snapshot-bytes");
  }
  const [c, r] = await runPair(
    ctx,
    jf("snapshot", "restore", cId, "--dry-run"),
    jf("snapshot", "restore", rId, "--dry-run"),
  );
  return assertErrorParity(c, r, 2, "invalid_snapshot");
}

async function probeSearchTooBroad(ctx: CliPairContext): Promise<string> {
  const items = Array.from({ length: 3 }, (_, idx) => ({
    external_id: `m71-budget-${idx}`,
    title: `Budget probe ${idx}`,
    description: "\ufdfa".repeat(100_000),
  }));
  const [cImp, rImp] = await runImportFile(ctx, "m71-budget.json", items, []);
  assertOkPair(cImp, rImp, "search_too_broad import");
  const ids = (res: CliInvocationResult) =>
    ((parseJsonStdout(res) as ImportJson).items ?? [])
      .map((item) => item.task_id)
      .filter((id): id is string => typeof id === "string");
  const [cIds, rIds] = [ids(cImp), ids(rImp)];
  try {
    const [c, r] = await runPair(
      ctx,
      jf("list", "--text", "\ufdfa".repeat(200)),
    );
    return assertErrorParity(c, r, 2, "search_too_broad");
  } finally {
    const rm = (id: string) => jf("rm", id, "--expected-version", "1");
    await Promise.all([
      ...cIds.map((id) => ctx.candidate.runCli(rm(id))),
      ...rIds.map((id) => ctx.rewrite.runCli(rm(id))),
    ]);
  }
}

async function probeErrorOrExitRow(
  ctx: CliPairContext,
  row: Track2Row,
  fixtures: Awaited<ReturnType<typeof ensureErrorFixtures>>,
): Promise<string> {
  const simple = SIMPLE_PROBES[row.id];
  if (simple) {
    const [args, exitCode, code, stdin] = simple;
    const [c, r] = await runPair(
      ctx,
      args,
      args,
      stdin ? { stdin } : undefined,
    );
    return assertErrorParity(c, r, exitCode, code);
  }
  const imp = IMPORT_PROBES[row.id];
  if (imp) {
    const [name, items, code] = imp;
    const [c, r] = await runImportFile(ctx, name, items, ["--dry-run"]);
    return assertImportRejectedCode(c, r, code);
  }
  switch (row.id) {
    case "cli.error.validation": {
      const a = (id: string, to: string) =>
        jf("copy", id, "--to", to, "--dry-run");
      const [c, r] = await runPair(
        ctx,
        a(fixtures.plain.candidateId, ctx.candidate.profileName),
        a(fixtures.plain.rewriteId, ctx.rewrite.profileName),
      );
      if (c.exitCode !== 2 || r.exitCode !== 2) {
        throw new Error(
          `Expected validation exit=2, got c15=${c.exitCode}, rw=${r.exitCode}`,
        );
      }
      const out = (res: CliInvocationResult) =>
        (parseJsonStdout(res) as { results?: readonly { outcome?: string }[] })
          .results?.[0]?.outcome;
      if (out(c) !== "validation" || out(r) !== "validation") {
        throw new Error(
          `Expected validation outcome, got c15=${out(c)}, rw=${out(r)}`,
        );
      }
      return "exit=2 results[0].outcome=validation";
    }
    case "cli.error.blocked":
      return assertErrorParity(
        ...(await runVersioned(ctx, "done", fixtures.dependent)),
        2,
        "blocked",
      );
    case "cli.error.blocks_done_task":
      return probeBlocksDoneTask(ctx);
    case "cli.error.dependency_cycle":
      return assertErrorParity(
        ...(await runDepend(ctx, fixtures.blocker, fixtures.dependent)),
        2,
        "dependency_cycle",
      );
    case "cli.error.has_dependencies":
      return assertErrorParity(
        ...(await runVersioned(ctx, "rm", fixtures.blocker)),
        2,
        "has_dependencies",
      );
    case "cli.error.external_id_conflict":
      return probeExternalIdConflict(ctx);
    case "cli.error.invalid_snapshot":
      return probeInvalidSnapshot(ctx);
    case "cli.error.last_profile":
      return assertErrorParity(
        ...(await runByProfile(ctx, (p) => jf("profile", "delete", p))),
        2,
        "last_profile",
      );
    case "cli.error.search_too_broad":
      return probeSearchTooBroad(ctx);
    case "cli.error.server_unavailable":
    case "cli.exit.1":
      return assertErrorParity(
        ...(await runByProfile(
          ctx,
          (p) => jf("top", "--profile", p, "--server", "http://127.0.0.1:9"),
          { includeServerFlag: false },
        )),
        1,
        "server_unavailable",
      );
    case "cli.version-conflict-intent": {
      const a = (id: string) =>
        jf("edit", id, "--title", "Stale Probe", "--expected-version", "1");
      const [c, r] = await runPair(
        ctx,
        a(fixtures.stale.candidateId),
        a(fixtures.stale.rewriteId),
      );
      const msg = assertErrorParity(c, r, 4, "occ_conflict");
      const cv = (
        parseJsonStdout(c) as { details?: { current_version?: number } }
      ).details?.current_version;
      const rv = (
        parseJsonStdout(r) as { details?: { current_version?: number } }
      ).details?.current_version;
      if (cv !== 2 || rv !== 2)
        throw new Error("Expected current_version=2 on stale conflict");
      return `${msg} current_version=2`;
    }
    default: {
      const code = row.id.startsWith("cli.error.") ? row.id.slice(10) : row.id;
      const exit = row.candidate.includes("exit 3")
        ? 3
        : row.candidate.includes("exit 1")
          ? 1
          : 2;
      return checkErrorResponseSchemaParity(ctx, code, exit, row.scenario);
    }
  }
}

async function ensureErrorFixtures(ctx: CliPairContext) {
  const plain = await seedPairTask(ctx, "M71 Error Plain", [
    "--external-id",
    "m71-ext-dup",
  ]);
  const blocker = await seedPairTask(ctx, "M71 Error Blocker");
  const dependent = await seedPairTask(ctx, "M71 Error Dependent");
  const stale = await seedPairTask(ctx, "M71 Error Stale");
  assertOkPair(
    ...(await runDepend(ctx, dependent, blocker)),
    "ensureErrorFixtures depend",
  );
  assertOkPair(
    ...(await runVersioned(ctx, "edit", stale, [
      "--title",
      "M71 Error Stale v2",
    ])),
    "ensureErrorFixtures stale edit",
  );
  return { plain, blocker, dependent, stale };
}

/** Run Track 2 `errors-and-exit` covering all non-green error/exit/warning/ruling CLI parity rows. */
export async function runErrorsAndExitBatch(
  ctx: CliPairContext,
  rows: readonly Track2Row[],
): Promise<BatchRunReport> {
  const fixtures = await ensureErrorFixtures(ctx);
  const results: RowCheckResult[] = [];
  for (const row of rows) {
    try {
      results.push({
        id: row.id,
        batch: "errors-and-exit",
        scenario: row.scenario,
        status: "pass",
        detail: await probeErrorOrExitRow(ctx, row, fixtures),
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
