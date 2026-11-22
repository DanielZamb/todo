import { join } from "node:path";
import { startCompanion } from "./companion.ts";
import type { Context } from "./context.ts";
import type { Manifest } from "./manifest.ts";
import { childEnvironment, runGroup } from "./process.ts";
import { type Row, type Run, rowOf } from "./summary.ts";

const fileLimit = 300000;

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
  }
  return rows;
}
