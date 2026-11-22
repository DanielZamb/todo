import { existsSync, readFileSync } from "node:fs";

export type Run = {
  readonly id: string;
  readonly file: string;
  readonly code: number | null;
  readonly timedOut: boolean;
  readonly report: string;
};

export type Row = {
  readonly id: string;
  readonly file: string;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly code: number | null;
  /** Why this row fails the gate, if it does. */
  readonly problem?: string;
};

const count = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;

/** One row from a vitest JSON report. Skipped is pending plus todo. */
export function rowOf(run: Run): Row {
  const row = { id: run.id, file: run.file, code: run.code };
  const bad = (problem: string): Row => ({
    ...row,
    passed: 0,
    failed: 0,
    skipped: 0,
    problem,
  });
  if (run.timedOut) return bad("timed out");
  if (!existsSync(run.report)) return bad("missing report");
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(readFileSync(run.report, "utf8"));
  } catch {
    return bad("unparsable report");
  }
  const passed = count(json.numPassedTests);
  const failed = count(json.numFailedTests);
  const pending = count(json.numPendingTests);
  const todo = count(json.numTodoTests);
  const total = count(json.numTotalTests);
  if (
    passed === undefined ||
    failed === undefined ||
    pending === undefined ||
    todo === undefined ||
    total === undefined
  )
    return bad("report lacks test counts");
  const skipped = pending + todo;
  const counted = { ...row, passed, failed, skipped };
  if (run.code !== 0) return { ...counted, problem: `exit ${run.code}` };
  if (failed > 0) return { ...counted, problem: "failed tests" };
  if (skipped > 0) return { ...counted, problem: "skipped tests" };
  if (passed === 0 || total !== passed)
    return { ...counted, problem: "no passing tests or counts disagree" };
  return counted;
}

export type Summary = {
  readonly lines: ReadonlyArray<string>;
  readonly ok: boolean;
};

/** One line per file, then a TOTAL line. Any problem row fails the whole. */
export function summarize(rows: ReadonlyArray<Row>): Summary {
  const lines = rows.map(
    (row) =>
      `packaged: ${row.id} passed=${row.passed} failed=${row.failed} skipped=${row.skipped} rc=${row.code} ${row.file}${row.problem ? ` !! ${row.problem}` : ""}`,
  );
  const sum = (pick: (row: Row) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);
  const bad = rows.filter((row) => row.problem !== undefined).length;
  lines.push(
    `packaged: TOTAL passed=${sum((r) => r.passed)} failed=${sum((r) => r.failed)} skipped=${sum((r) => r.skipped)} bad-runs=${bad} files=${rows.length}`,
  );
  return { lines, ok: bad === 0 && rows.length > 0 };
}
