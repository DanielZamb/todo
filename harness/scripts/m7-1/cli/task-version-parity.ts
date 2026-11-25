import type { Track2Row } from "./manifest.ts";
import {
  type BatchRunReport,
  type CliPairContext,
  parseJsonStdout,
  type RowCheckResult,
} from "./types.ts";

function collectTaskSnapshotsAtVersions(
  entries: readonly Record<string, unknown>[],
  versions: number[] = [],
): number[] {
  for (const entry of entries) {
    const event = entry.event as Record<string, unknown> | undefined;
    if (!event) continue;
    for (const key of ["task", "before", "after"]) {
      const snap = event[key] as
        | { version?: unknown; row_version?: unknown }
        | undefined;
      const ver = snap?.version ?? snap?.row_version;
      if (typeof ver === "number" && Number.isInteger(ver)) {
        versions.push(ver);
      }
    }
  }
  return versions;
}

function schemaContainsVersionField(schemaNode: unknown): boolean {
  if (Array.isArray(schemaNode)) {
    return schemaNode.some(schemaContainsVersionField);
  }
  if (schemaNode !== null && typeof schemaNode === "object") {
    const obj = schemaNode as Record<string, unknown>;
    if (obj.version !== undefined || obj.row_version !== undefined) return true;
    for (const value of Object.values(obj)) {
      if (schemaContainsVersionField(value)) return true;
    }
  }
  return false;
}

/** Run Track 2 `task-version-parity` covering all 10 `cli.task-version.history.*` rows. */
export async function runTaskVersionParityBatch(
  ctx: CliPairContext,
  rows: readonly Track2Row[],
): Promise<BatchRunReport> {
  const [cAdd, rAdd] = await Promise.all([
    ctx.candidate.runCli([
      "add",
      "M71 History Version Probe",
      "--format",
      "json",
    ]),
    ctx.rewrite.runCli([
      "add",
      "M71 History Version Probe",
      "--format",
      "json",
    ]),
  ]);
  if (cAdd.exitCode !== 0 || rAdd.exitCode !== 0) {
    throw new Error(
      `task-version add failed (c15=${cAdd.exitCode}, rw=${rAdd.exitCode})`,
    );
  }
  const cId = (parseJsonStdout(cAdd) as { task: { id: string } }).task.id;
  const rId = (parseJsonStdout(rAdd) as { task: { id: string } }).task.id;

  const [cEdit, rEdit] = await Promise.all([
    ctx.candidate.runCli([
      "edit",
      cId,
      "--title",
      "M71 History Version Probe v2",
      "--expected-version",
      "1",
      "--format",
      "json",
    ]),
    ctx.rewrite.runCli([
      "edit",
      rId,
      "--title",
      "M71 History Version Probe v2",
      "--expected-version",
      "1",
      "--format",
      "json",
    ]),
  ]);
  if (cEdit.exitCode !== 0 || rEdit.exitCode !== 0) {
    throw new Error(
      `task-version edit failed (c15=${cEdit.exitCode}, rw=${rEdit.exitCode})`,
    );
  }

  const [cHist, rHist, cSch, rSch] = await Promise.all([
    ctx.candidate.runCli(["history", cId, "--format", "json"]),
    ctx.rewrite.runCli(["history", rId, "--format", "json"]),
    ctx.candidate.runCli(["schema", "history"]),
    ctx.rewrite.runCli(["schema", "history"]),
  ]);
  if (
    cHist.exitCode !== 0 ||
    rHist.exitCode !== 0 ||
    cSch.exitCode !== 0 ||
    rSch.exitCode !== 0
  ) {
    throw new Error("history or schema history failed");
  }

  const cEntries =
    (parseJsonStdout(cHist) as { entries?: Record<string, unknown>[] })
      .entries ?? [];
  const rEntries =
    (parseJsonStdout(rHist) as { entries?: Record<string, unknown>[] })
      .entries ?? [];
  const cVersions = collectTaskSnapshotsAtVersions(cEntries);
  const rVersions = collectTaskSnapshotsAtVersions(rEntries);
  if (
    cVersions.length === 0 ||
    JSON.stringify(cVersions) !== JSON.stringify(rVersions)
  ) {
    throw new Error(
      `History event Task versions diverged: c15=${JSON.stringify(cVersions)} rw=${JSON.stringify(rVersions)}`,
    );
  }

  const cSchemaDoc = parseJsonStdout(cSch);
  const rSchemaDoc = parseJsonStdout(rSch);
  const schemaOk =
    schemaContainsVersionField(cSchemaDoc) &&
    schemaContainsVersionField(rSchemaDoc);

  const results: RowCheckResult[] = rows.map((row) => ({
    id: row.id,
    batch: "task-version-parity",
    scenario: row.scenario,
    status: schemaOk ? "pass" : "fail",
    detail: schemaOk
      ? `history live versions ${JSON.stringify(cVersions)} + schema Version field parity`
      : "history schema missing Version property",
    probeArgs: ["history", "<task-id>", "--format", "json"],
  }));

  const passed = results.filter((entry) => entry.status === "pass").length;
  return {
    batch: "task-version-parity",
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}
