import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { type MethodCounts, methodClasses } from "./oracle.ts";
import { slashed } from "./paths.ts";
import {
  type Command,
  commandFor,
  type RunContext,
  type Runner,
  type RunnerKind,
} from "./position-runners.ts";

/**
 * One pair of each two-sided Scenario that compares an Operation-log position, on candidate 15 and a given rewrite build,
 * each through the runner that already exists for it. It stops at the first pair that is not `matched`, writes its own folder
 * with each result's sha256 and deletes nothing. It binds no port itself and takes no lease: the reviewed window script around
 * it does that, and each runner isolates its own builds under the section 5 profile with scratch HOMEs.
 */

export type Verdict =
  | "matched"
  | "failed"
  | "timeout"
  | "inconsistent"
  | "escaped-home"
  | "no-runner";

export type UnitRecord = {
  readonly unit: string;
  readonly scenarios: readonly string[];
  readonly runner: string;
  readonly argv?: readonly string[];
  readonly startedAt?: string;
  readonly endedAt?: string;
  readonly seconds?: number;
  readonly exitCode?: number | null;
  readonly signal?: string | null;
  readonly verdict: Verdict;
  readonly detail?: string;
  readonly results?: readonly {
    readonly path: string;
    readonly sha256: string;
  }[];
  readonly stdoutSha256?: string;
  readonly stderrSha256?: string;
  /** The `method` differences the unit's results record, by class (owner, 2026-11-22 12:30): shown, never a verdict. Absent when no result carries them. */
  readonly methodCounts?: MethodCounts;
  /** Refusals no audit read of the run could judge, per build (unit B, P1 b601c5b4): a note, never a verdict. Present when a result of the unit has audit reads; 0 is a count. */
  readonly unjudgedRefusals?: RefusalNotes;
};

export type RefusalNotes = {
  readonly candidate: number;
  readonly rewrite: number;
};

export type Exit = {
  readonly code: 0 | 1 | 2 | 4;
  readonly records: readonly UnitRecord[];
  readonly stoppedAt?: string;
};

export type SpawnResult = {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
};
export type Spawner = (
  argv: readonly [string, ...string[]],
  options: {
    readonly cwd: string;
    readonly timeoutMs: number;
    readonly stdoutPath: string;
    readonly stderrPath: string;
  },
) => Promise<SpawnResult>;

export type BatchOptions = {
  readonly scenarios: readonly { readonly scenario: string }[];
  readonly runners: ReadonlyMap<string, Runner>;
  readonly context: RunContext;
  /** The batch folder: must not exist; its parent must. */
  readonly folder: string;
  readonly only?: readonly string[];
  readonly allowMissing?: boolean;
  /** Prints the commands and runs nothing: no folder, no child. */
  readonly dry?: boolean;
  readonly spawn: Spawner;
  readonly now?: () => Date;
  /** Where a runner must not leave anything: the real HOME's `.todo`. */
  readonly forbidden?: readonly string[];
  readonly timeoutMs?: number;
  readonly print?: (line: string) => void;
  /** Whether a path exists; the file system's unless a test stands in for it. */
  readonly exists?: (path: string) => boolean;
};

export const defaultTimeoutMs = 300_000;

const sha256 = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");

/** The kind of the last pretty-printed top-level object in a runner's stdout, for the runners that print the result there. */
export function stdoutKind(text: string): string | undefined {
  const at = text.startsWith("{\n") ? 0 : text.lastIndexOf("\n{\n") + 1;
  if (at < 0 || (at === 0 && !text.startsWith("{\n"))) return undefined;
  try {
    const value: unknown = JSON.parse(text.slice(at));
    if (typeof value !== "object" || value === null) return undefined;
    const direct = (value as { kind?: unknown }).kind;
    if (typeof direct === "string") return direct;
    const nested = (value as { result?: { kind?: unknown } }).result?.kind;
    return typeof nested === "string" ? nested : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The files the runners that will run need in the two build folders and the receipt, and which of them are missing. A missing
 * one is a refusal before anything starts, not a failure in the middle of the batch: `rewrite-oracle.ts` reads the candidate's
 * `receipt.json` as its first act, and the first use stopped there in 0.2 s.
 */
export function missingInputs(
  kinds: ReadonlySet<RunnerKind>,
  context: RunContext,
  exists: (path: string) => boolean = existsSync,
): string[] {
  const needed = [
    join(context.candidate, "todo"),
    join(context.candidate, "todo-server"),
    join(context.rewrite, "todo"),
    join(context.rewrite, "todo-server"),
    join(context.rewrite, "libtodo-sqlite3.dylib"),
    context.receipt,
    ...(kinds.has("rewrite-oracle")
      ? [join(context.candidate, "receipt.json")]
      : []),
  ];
  return needed.map(slashed).filter((path) => !exists(path));
}

/** The units of a batch, in the order of the list: one per Scenario, or one per runner that takes several. */
export function plan(
  scenarios: readonly { readonly scenario: string }[],
  runners: ReadonlyMap<string, Runner>,
  only?: readonly string[],
): { id: string; runner: Runner }[] {
  const ids = scenarios.map(({ scenario }) => scenario);
  for (const id of only ?? [])
    if (!ids.includes(id))
      throw new Error(
        `${id} is not a two-sided Scenario that compares a position`,
      );
  const picked = ids.filter((id) => only === undefined || only.includes(id));
  return picked.map((id) => {
    const runner = runners.get(id);
    if (runner === undefined)
      throw new Error(`${id} is on the position list and has no runner entry`);
    return { id, runner };
  });
}

export function spawnToFiles(): Spawner {
  return (argv, { cwd, timeoutMs, stdoutPath, stderrPath }) =>
    new Promise((resolve, reject) => {
      const out = openSync(stdoutPath, "wx", 0o600);
      const err = openSync(stderrPath, "wx", 0o600);
      const child = spawn(argv[0], argv.slice(1), {
        cwd,
        stdio: ["ignore", out, err],
        detached: true,
      });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        stopGroupOf(child.pid, "SIGTERM");
        setTimeout(() => stopGroupOf(child.pid, "SIGKILL"), 5_000).unref();
      }, timeoutMs);
      child.once("error", (error) => {
        clearTimeout(timer);
        closeSync(out);
        closeSync(err);
        reject(error);
      });
      child.once("close", (exitCode, signal) => {
        clearTimeout(timer);
        closeSync(out);
        closeSync(err);
        // A runner that left a process group behind has not cleaned up: end it and say so.
        const leftover = groupAlive(child.pid);
        if (leftover) stopGroupOf(child.pid, "SIGKILL");
        resolve({
          exitCode: leftover && exitCode === 0 ? 70 : exitCode,
          signal,
          timedOut,
        });
      });
    });
}

function stopGroupOf(pid: number | undefined, signal: NodeJS.Signals) {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // the group is already gone
  }
}
function groupAlive(pid: number | undefined) {
  if (pid === undefined) return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The `methodCounts` an Oracle result carries, or undefined for a result that has none (another runner's file). */
function readMethodCounts(path: string): MethodCounts | undefined {
  try {
    const counts = (
      JSON.parse(readFileSync(path, "utf8")) as {
        methodCounts?: unknown;
      } | null
    )?.methodCounts as { [name: string]: unknown } | undefined;
    if (counts === undefined || counts === null || typeof counts !== "object")
      return undefined;
    const read = (name: string) =>
      typeof counts[name] === "number" ? (counts[name] as number) : 0;
    return {
      "position-order": read("position-order"),
      "refusal-row": read("refusal-row"),
      "clock-tie": read("clock-tie"),
    };
  } catch {
    return undefined;
  }
}

/** The refusals no audit read could judge, per build, in an Oracle result that has audit reads on either build; undefined for any other result. */
function readRefusalNotes(path: string): RefusalNotes | undefined {
  try {
    const result = JSON.parse(readFileSync(path, "utf8")) as {
      candidate?: {
        result?: { auditReads?: unknown; unjudgedRefusals?: unknown };
      };
      rewrite?: {
        result?: { auditReads?: unknown; unjudgedRefusals?: unknown };
      };
    } | null;
    const sides = [result?.candidate?.result, result?.rewrite?.result];
    if (!sides.some((side) => Array.isArray(side?.auditReads)))
      return undefined;
    const unjudged = (side: (typeof sides)[number]) =>
      Array.isArray(side?.unjudgedRefusals) ? side.unjudgedRefusals.length : 0;
    return { candidate: unjudged(sides[0]), rewrite: unjudged(sides[1]) };
  } catch {
    return undefined;
  }
}

/** The sum of the refusal notes of several results; undefined when none of them carries any. */
export function sumRefusalNotes(
  all: readonly (RefusalNotes | undefined)[],
): RefusalNotes | undefined {
  const present = all.filter(
    (each): each is RefusalNotes => each !== undefined,
  );
  if (present.length === 0) return undefined;
  return {
    candidate: present.reduce((n, each) => n + each.candidate, 0),
    rewrite: present.reduce((n, each) => n + each.rewrite, 0),
  };
}

/** The sum of the method counts of several results; undefined when none of them carries any. */
export function sumMethodCounts(
  all: readonly (MethodCounts | undefined)[],
): MethodCounts | undefined {
  const present = all.filter(
    (each): each is MethodCounts => each !== undefined,
  );
  if (present.length === 0) return undefined;
  const total = { "position-order": 0, "refusal-row": 0, "clock-tie": 0 };
  for (const each of present)
    for (const name of methodClasses) total[name] += each[name];
  return total;
}

const methodText = (counts: MethodCounts | undefined) =>
  counts === undefined
    ? ""
    : methodClasses
        .filter((name) => counts[name] > 0)
        .map((name) => `${name} ${counts[name]}`)
        .join(", ");

function readResultKind(path: string): string | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    const kind = (value as { kind?: unknown } | null)?.kind;
    return typeof kind === "string" ? kind : undefined;
  } catch {
    return undefined;
  }
}

/** Runs the batch. Never throws for a pair that is not matched: that is the exit code. */
export async function runBatch(options: BatchOptions): Promise<Exit> {
  const print = options.print ?? (() => undefined);
  const now = options.now ?? (() => new Date());
  const units = plan(options.scenarios, options.runners, options.only);
  // The runner that takes two Scenarios runs once, where its first one comes.
  const seen = new Set<string>();
  const work = units.filter(({ runner }) => {
    if (runner.kind !== "rewrite-oracle") return true;
    if (seen.has("rewrite-oracle")) return false;
    seen.add("rewrite-oracle");
    return true;
  });
  const kinds = new Set<RunnerKind>();
  for (const { runner } of work)
    if (runner.kind !== "none") kinds.add(runner.kind);
  if (kinds.size > 0) {
    const missing = missingInputs(kinds, options.context, options.exists);
    if (missing.length > 0)
      throw new Error(`Refusing to start: missing ${missing.join(", ")}`);
  }
  if (options.dry) {
    for (const { id, runner } of work)
      if (runner.kind === "none") print(`no-runner\t${id}\t${runner.reason}`);
      else {
        const command = commandFor(
          runner.kind,
          id,
          options.context,
          join(
            options.folder,
            runner.kind === "rewrite-oracle" ? "rewrite-oracle" : id,
          ),
        );
        print(`would run\t${command.unit}\t${command.argv.join(" ")}`);
      }
    return { code: 0, records: [] };
  }
  if (existsSync(options.folder))
    throw new Error(`Refusing to reuse the batch folder ${options.folder}`);
  mkdirSync(options.folder, { mode: 0o700 });
  const journal = join(options.folder, "position-batch.jsonl");
  const records: UnitRecord[] = [];
  const write = (record: UnitRecord) => {
    records.push(record);
    appendFileSync(journal, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    const method = methodText(record.methodCounts);
    const notes = record.unjudgedRefusals;
    print(
      `${record.verdict}\t${record.unit}\t${record.seconds === undefined ? "" : `${record.seconds}s`}${method === "" ? "" : `\tmethod: ${method}`}${notes === undefined ? "" : `\tunjudged refusals: candidate ${notes.candidate}, rewrite ${notes.rewrite}`}`,
    );
  };
  const escaped = () =>
    (options.forbidden ?? []).filter((path) => existsSync(path));
  const before = escaped();
  let stoppedAt: string | undefined;
  let missing = 0;
  for (const { id, runner } of work) {
    if (runner.kind === "none") {
      missing += 1;
      write({
        unit: id,
        scenarios: [id],
        runner: "none",
        verdict: "no-runner",
        detail: runner.reason,
      });
      continue;
    }
    const unit = runner.kind === "rewrite-oracle" ? "rewrite-oracle" : id;
    const evidence = join(options.folder, unit);
    mkdirSync(evidence, { mode: 0o700 });
    const command: Command = commandFor(
      runner.kind,
      id,
      options.context,
      evidence,
    );
    const stdoutPath = join(evidence, `${unit}.out`);
    const stderrPath = join(evidence, `${unit}.err`);
    const startedAt = now();
    const result = await options.spawn(command.argv, {
      cwd: options.context.repo,
      timeoutMs: options.timeoutMs ?? defaultTimeoutMs,
      stdoutPath,
      stderrPath,
    });
    const endedAt = now();
    const files = command.resultFiles.map((name) => join(evidence, name));
    const results = files
      .filter((path) => existsSync(path))
      .map((path) => ({
        path: slashed(relative(options.folder, path)),
        sha256: sha256(readFileSync(path)),
      }));
    const kinds = files.map((path) => readResultKind(path));
    const methodCounts = sumMethodCounts(files.map(readMethodCounts));
    const unjudgedRefusals = sumRefusalNotes(files.map(readRefusalNotes));
    const stdout = existsSync(stdoutPath)
      ? readFileSync(stdoutPath)
      : Buffer.alloc(0);
    const reported =
      files.length > 0 ? kinds : [stdoutKind(stdout.toString("utf8"))];
    let verdict: Verdict;
    let detail: string | undefined;
    if (result.timedOut) verdict = "timeout";
    else if (result.exitCode !== 0) {
      verdict = "failed";
      detail = `exit ${result.exitCode}${result.signal ? ` (${result.signal})` : ""}`;
    } else if (reported.every((kind) => kind === "matched"))
      verdict = "matched";
    else {
      verdict = "inconsistent";
      detail = `exit 0, but the result says ${reported.map((kind) => kind ?? "nothing").join(", ")}`;
    }
    const left = escaped().filter((path) => !before.includes(path));
    if (left.length > 0) {
      verdict = "escaped-home";
      detail = `left ${left.join(", ")}`;
    }
    write({
      unit,
      scenarios: command.scenarios,
      runner: command.kind,
      argv: command.argv,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      seconds: Math.round((endedAt.getTime() - startedAt.getTime()) / 100) / 10,
      exitCode: result.exitCode,
      signal: result.signal,
      verdict,
      ...(detail !== undefined && { detail }),
      results,
      ...(methodCounts !== undefined && { methodCounts }),
      ...(unjudgedRefusals !== undefined && { unjudgedRefusals }),
      stdoutSha256: sha256(stdout),
      stderrSha256: sha256(
        existsSync(stderrPath) ? readFileSync(stderrPath) : Buffer.alloc(0),
      ),
    });
    if (verdict !== "matched") {
      stoppedAt = unit;
      break;
    }
  }
  const code: Exit["code"] =
    stoppedAt !== undefined
      ? 1
      : missing > 0 && options.allowMissing !== true
        ? 4
        : 0;
  const summary = {
    code,
    ...(stoppedAt !== undefined && { stoppedAt }),
    matched: records.filter(({ verdict }) => verdict === "matched").length,
    noRunner: records
      .filter(({ verdict }) => verdict === "no-runner")
      .map(({ unit }) => unit),
    notRun: work
      .map(({ id, runner }) =>
        runner.kind === "rewrite-oracle" ? "rewrite-oracle" : id,
      )
      .filter((unit) => !records.some((record) => record.unit === unit)),
    // The `method` differences of the whole batch, by class: how many leaves differ by method only, so they stay visible beside "matched".
    methodCounts: sumMethodCounts(
      records.map((record) => record.methodCounts),
    ) ?? {
      "position-order": 0,
      "refusal-row": 0,
      "clock-tie": 0,
    },
    // The refusals no audit read could judge, on each build, over the whole batch.
    unjudgedRefusals: sumRefusalNotes(
      records.map((record) => record.unjudgedRefusals),
    ) ?? { candidate: 0, rewrite: 0 },
    records: records.map(
      ({
        unit,
        verdict,
        results,
        stdoutSha256,
        methodCounts,
        unjudgedRefusals,
      }) => ({
        unit,
        verdict,
        results,
        ...(methodCounts !== undefined && { methodCounts }),
        ...(unjudgedRefusals !== undefined && { unjudgedRefusals }),
        stdoutSha256,
      }),
    ),
  };
  writeFileSync(
    join(options.folder, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    { mode: 0o600, flag: "wx" },
  );
  return { code, records, ...(stoppedAt !== undefined && { stoppedAt }) };
}
