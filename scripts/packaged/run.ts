import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startCompanion } from "./companion.ts";
import type { Context } from "./context.ts";
import type { Manifest } from "./manifest.ts";
import { childEnvironment, runGroup } from "./process.ts";
import { type Row, type Run, rowOf } from "./summary.ts";

const fileLimit = 300000;

type VitestAssertionResult = {
  readonly fullName?: unknown;
  readonly title?: unknown;
  readonly status?: unknown;
  readonly failureMessages?: unknown;
};

type VitestSuiteResult = {
  readonly name?: unknown;
  readonly message?: unknown;
  readonly status?: unknown;
  readonly assertionResults?: unknown;
};

function clipHead(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`;
}

function clipTail(text: string, limit: number): string {
  return text.length <= limit ? text : `...${text.slice(-(limit - 3))}`;
}

export function formatFailureDetail(
  id: string,
  reportPath: string,
  logPath: string,
): string | undefined {
  try {
    if (existsSync(reportPath)) {
      try {
        const parsed = JSON.parse(readFileSync(reportPath, "utf8")) as {
          readonly testResults?: unknown;
        };
        const suites = Array.isArray(parsed.testResults)
          ? (parsed.testResults as VitestSuiteResult[])
          : [];
        const details: string[] = [];
        for (const suite of suites) {
          if (details.length >= 5) break;
          const assertions = Array.isArray(suite.assertionResults)
            ? (suite.assertionResults as VitestAssertionResult[])
            : [];
          for (const test of assertions) {
            if (details.length >= 5) break;
            if (test.status !== "failed") continue;
            const label =
              typeof test.fullName === "string" && test.fullName.length > 0
                ? test.fullName
                : typeof test.title === "string" && test.title.length > 0
                  ? test.title
                  : typeof suite.name === "string" && suite.name.length > 0
                    ? suite.name
                    : id;
            const firstMsg =
              Array.isArray(test.failureMessages) &&
              typeof test.failureMessages[0] === "string"
                ? test.failureMessages[0].trim()
                : "";
            details.push(
              firstMsg
                ? `  - ${label}: ${clipHead(firstMsg, 500)}`
                : `  - ${label}`,
            );
          }
          if (
            details.length < 5 &&
            suite.status === "failed" &&
            typeof suite.message === "string" &&
            suite.message.trim().length > 0
          ) {
            const suiteName =
              typeof suite.name === "string" && suite.name.length > 0
                ? suite.name
                : id;
            details.push(
              `  - ${suiteName}: ${clipHead(suite.message.trim(), 500)}`,
            );
          }
        }
        if (details.length > 0) {
          return clipHead(
            `packaged: ${id} failure detail:\n${details.join("\n")}`,
            4_000,
          );
        }
      } catch {
        /* Unparsable report falls back to log tail below. */
      }
    }
    if (existsSync(logPath)) {
      const lines = readFileSync(logPath, "utf8")
        .split(/\r?\n/u)
        .map((line) => line.trimEnd())
        .filter((line) => line.length > 0);
      if (lines.length > 0) {
        const tail = clipTail(lines.slice(-25).join("\n"), 4_000);
        return `packaged: ${id} log tail:\n${tail}`;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const packageOf = (file: string) => {
  const at = file.indexOf("/test/");
  return at < 0 ? file.slice(0, file.lastIndexOf("/")) : file.slice(0, at);
};

/**
 * Runs every gated file once, in manifest order. An outer file runs inside
 * `sandbox-exec`; an inner file starts it itself through its *_ISOLATION
 * variable. A file with a companion gets the companion's announced ports.
 */
export async function runFiles(
  ctx: Context,
  manifest: Manifest,
  profile: string,
  environment: Record<string, string>,
  onRow: (row: Row) => void,
) {
  const rows: Row[] = [];
  for (const [file, entry] of Object.entries(manifest.files)) {
    const directory = packageOf(file);
    const report = join(ctx.reports, `${entry.id}.json`);
    const vitest = [
      "--dir",
      join(ctx.root, directory),
      "exec",
      "bun",
      "--bun",
      "./node_modules/vitest/vitest.mjs",
      "run",
      file.slice(directory.length + 1),
      "--testTimeout=60000",
      "--reporter=json",
      `--outputFile=${report}`,
    ];
    let companion: Awaited<ReturnType<typeof startCompanion>> | undefined;
    let run: Run;
    try {
      if (entry.companion)
        companion = await startCompanion(
          ctx,
          manifest,
          profile,
          entry.companion,
        );
      const env = childEnvironment({
        ...environment,
        ...companion?.env,
        HOME: ctx.home,
        USERPROFILE: ctx.home,
        TMPDIR: ctx.tmp,
      });
      const [command, args] =
        entry.mode === "outer"
          ? ([
              "/usr/bin/sandbox-exec",
              ["-f", profile, "pnpm", ...vitest],
            ] as const)
          : (["pnpm", vitest] as const);
      const ended = await runGroup(command, args, {
        cwd: ctx.root,
        env,
        log: join(ctx.logs, `${entry.id}.log`),
        timeoutMs: fileLimit,
      });
      run = {
        id: entry.id,
        file,
        code: ended.code,
        timedOut: ended.timedOut,
        report,
      };
    } catch (error) {
      console.log(
        `packaged: ${entry.id} could not run: ${(error as Error).message}`,
      );
      run = { id: entry.id, file, code: null, timedOut: false, report };
    } finally {
      await companion?.stop();
    }
    const row = rowOf(run);
    rows.push(row);
    onRow(row);
    if (row.problem !== undefined) {
      const detail = formatFailureDetail(
        entry.id,
        run.report,
        join(ctx.logs, `${entry.id}.log`),
      );
      if (detail) console.log(detail);
    }
  }
  return rows;
}
