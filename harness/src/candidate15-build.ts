import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, unlinkSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { candidate15Source } from "./candidate15-identity.ts";
import { type GroupEvidence, runGroup } from "./process-group.ts";
import {
  type ScratchCleanup,
  ScratchCleanupRefused,
  withScratch,
} from "./scratch.ts";

type BuildOptions = {
  sourceRepo: string;
  pnpmStore: string;
  signal?: AbortSignal;
  onLog?: (line: string) => void;
  onGroupExit?: GroupEvidence;
};

const diskGuard = fileURLToPath(
  new URL("../../scripts/disk-guard.sh", import.meta.url),
);

export function removeBuildTree(cleanup: ScratchCleanup) {
  const preserve = (reason: string, cause?: unknown) =>
    new ScratchCleanupRefused(
      `Preserved candidate 15 build root ${cleanup.root}: ${reason}`,
      { cause },
    );
  try {
    cleanup.childDirectory("c15");
    const bin = cleanup.childDirectory("bin");
    if (bin) {
      const temporaries = readdirSync(bin)
        .filter((entry) => /^\..*\.bun-build$/.test(entry))
        .map((name) => join(bin, name));
      for (const path of temporaries) {
        if (!lstatSync(path).isFile())
          throw preserve(`expected a regular Bun temporary at ${path}`);
        const result = spawnSync("/usr/sbin/lsof", ["-t", "--", path], {
          encoding: "utf8",
          timeout: 1000,
        });
        if (result.status !== 1 || result.stderr)
          throw preserve(`cannot confirm unused Bun temporary ${path}`);
      }
      for (const path of temporaries) {
        if (cleanup.childDirectory("bin") !== bin || !lstatSync(path).isFile())
          throw preserve(`Bun temporary changed at ${path}`);
        unlinkSync(path);
      }
    }
    cleanup.removeDirectory("c15");
  } catch (cause) {
    if (cause instanceof ScratchCleanupRefused) throw cause;
    throw preserve("could not finish build cleanup", cause);
  }
}

async function finishBuild(
  cleanup: ScratchCleanup,
  guard: () => Promise<string>,
) {
  try {
    removeBuildTree(cleanup);
  } catch (error) {
    await guard().catch(() => undefined);
    throw error;
  }
  await guard();
}

export function withCandidate15Build<A>(
  { sourceRepo, pnpmStore, signal, onLog, onGroupExit }: BuildOptions,
  use: (binDirectory: string) => Promise<A>,
): Promise<A> {
  return withScratch("c15-build", async (root, scratchEnv, cleanup) => {
    if (!isAbsolute(sourceRepo) || !isAbsolute(pnpmStore))
      throw new Error(
        "Candidate 15 repository and pnpm store must be absolute",
      );
    const source = await realpath(sourceRepo);
    const store = await realpath(pnpmStore);
    const clone = join(root, "c15");
    const bin = join(root, "bin");
    const env = {
      ...scratchEnv,
      PATH: process.env.PATH ?? scratchEnv.PATH,
      npm_config_store_dir: store,
      TODO_BUILD_ID: candidate15Source,
    };
    const run = async (
      [file, ...args]: readonly [string, ...string[]],
      cwd: string,
      timeoutMs: number,
      commandSignal = signal,
    ) => {
      const result = await runGroup([file, ...args], {
        cwd,
        env,
        timeoutMs,
        ...(commandSignal && { signal: commandSignal }),
        ...(onGroupExit && { evidence: onGroupExit }),
      });
      const status = result.exitCode ?? result.signal;
      onLog?.(
        `${file} ${args.join(" ")} rc=${status}\n${result.stdout}${result.stderr}`,
      );
      if (result.exitCode !== 0)
        throw new Error(
          `${file} exited with ${status}\n${result.stdout}${result.stderr}`,
        );
      return result.stdout.trim();
    };
    const guard = (guardSignal?: AbortSignal) =>
      run(["/bin/sh", diskGuard, "batch"], root, 5000, guardSignal);
    try {
      await guard();
      await run(
        ["git", "clone", "--no-hardlinks", "--no-checkout", source, clone],
        root,
        60_000,
      );
      await run(
        ["git", "checkout", "--detach", candidate15Source],
        clone,
        15_000,
      );
      if (
        (await run(["git", "rev-parse", "HEAD"], clone, 5000)) !==
        candidate15Source
      )
        throw new Error("Candidate 15 source did not match the pin");
      await guard();
      await run(
        ["pnpm", "install", "--offline", "--frozen-lockfile"],
        clone,
        120_000,
      );
      await guard();
      await run(
        [
          "bun",
          "scripts/compile.ts",
          "apps/cli/src/main.ts",
          join(bin, "todo"),
        ],
        clone,
        90_000,
      );
      await run(
        [
          "bun",
          "scripts/compile.ts",
          "apps/server/src/main.ts",
          join(bin, "todo-server"),
        ],
        clone,
        90_000,
      );
    } finally {
      await finishBuild(cleanup, () => guard(AbortSignal.timeout(5000)));
    }
    return await use(bin);
  });
}
