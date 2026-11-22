import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import type { Context } from "./context.ts";
import { buildEngine } from "./engine.ts";
import { copyFixture } from "./fixture.ts";
import type { Build, Manifest } from "./manifest.ts";
import { childEnvironment, runGroup } from "./process.ts";

const limit = 300000;

/** Where a build's named output lands. */
export function outputPath(ctx: Context, build: Build, output?: string) {
  switch (build.kind) {
    case "package-script":
      return join(ctx.bin, output ?? (build.outputs[0] as string));
    case "compile":
      return join(ctx.bin, build.output);
    case "engine":
      return join(ctx.packaged, "engine", build.output);
    case "fixture":
      return join(ctx.packaged, "v8-store");
  }
}

function present(path: string, executable: boolean) {
  try {
    const info = statSync(path);
    if (!info.isFile() && !info.isDirectory()) return false;
    if (info.isFile() && info.size === 0) return false;
    if (executable) accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The environment variables that depend on a build, for the failure message. */
const dependants = (manifest: Manifest, id: string) =>
  Object.entries(manifest.env)
    .filter(([, source]) => "build" in source && source.build === id)
    .map(([name]) => name);

async function buildOne(
  ctx: Context,
  manifest: Manifest,
  id: string,
  build: Build,
): Promise<string[]> {
  const log = join(ctx.logs, `build-${id}.log`);
  const env = childEnvironment({});
  const fail = (detail: string) => [
    `build ${id} (${dependants(manifest, id).join(" ") || "no variable"}): ${detail}; log ${log}`,
  ];
  switch (build.kind) {
    case "package-script": {
      const ended = await runGroup(
        "pnpm",
        ["--dir", join(ctx.root, build.package), "run", build.script],
        { cwd: ctx.root, env, log, timeoutMs: limit },
      );
      if (ended.code !== 0 || ended.timedOut)
        return fail(
          `${build.package} ${build.script} exit ${ended.code}${ended.timedOut ? " (timed out)" : ""}`,
        );
      break;
    }
    case "compile": {
      const ended = await runGroup(
        process.execPath,
        ["scripts/compile.ts", build.source, outputPath(ctx, build)],
        { cwd: ctx.root, env, log, timeoutMs: limit },
      );
      if (ended.code !== 0 || ended.timedOut)
        return fail(
          `compile ${build.source} exit ${ended.code}${ended.timedOut ? " (timed out)" : ""}`,
        );
      break;
    }
    case "engine": {
      if (!(await buildEngine(ctx, build.variant, build.output)))
        return fail(`Engine ${build.variant} build failed`);
      break;
    }
    case "fixture": {
      const target = outputPath(ctx, build);
      mkdirSync(target, { recursive: true, mode: 0o700 });
      copyFixture(join(ctx.root, build.directory), target);
      break;
    }
  }
  const outputs =
    build.kind === "package-script"
      ? build.outputs.map((name) => outputPath(ctx, build, name))
      : [outputPath(ctx, build)];
  for (const path of outputs)
    if (
      !present(
        path,
        build.kind === "compile" || build.kind === "package-script",
      )
    )
      return fail(`expected output ${path} is missing or empty`);
  return [];
}

/** Bun leaves a copy of its runtime beside each compile. They are ours to remove. */
function removeBuildTemporaries(ctx: Context) {
  for (const name of readdirSync(ctx.bin)) {
    if (!/^\..*\.bun-build$/.test(name)) continue;
    const path = join(ctx.bin, name);
    if (lstatSync(path).isFile()) unlinkSync(path);
  }
}

/** Runs every build in the manifest; returns the failures, one line each. */
export async function buildAll(ctx: Context, manifest: Manifest) {
  for (const directory of [ctx.bin, ctx.logs, ctx.reports, ctx.evidence])
    mkdirSync(directory, { recursive: true });
  const failures: string[] = [];
  for (const [id, build] of Object.entries(manifest.builds)) {
    const started = Date.now();
    const result = await buildOne(ctx, manifest, id, build);
    console.log(
      `packaged: build ${id} ${result.length === 0 ? "ok" : "FAILED"} ${((Date.now() - started) / 1000).toFixed(1)}s`,
    );
    failures.push(...result);
  }
  removeBuildTemporaries(ctx);
  return failures;
}
