import { closeSync, existsSync, openSync } from "node:fs";
import { join } from "node:path";
import { outputPath } from "./build.ts";
import type { Context } from "./context.ts";
import { loadProvenance } from "./fixture.ts";
import type { Manifest } from "./manifest.ts";

/**
 * The environment every gated file receives. Variables that wait for a
 * companion's announced ports and variables left unset on purpose are absent.
 */
export function resolveEnvironment(
  ctx: Context,
  manifest: Manifest,
  profile: string,
  node: string,
) {
  const env: Record<string, string> = {};
  for (const [name, source] of Object.entries(manifest.env)) {
    if ("unset" in source || "companion" in source) continue;
    if ("provenance" in source) {
      const build = manifest.builds[source.build];
      if (build?.kind !== "fixture")
        throw new Error(`${name} needs a fixture build`);
      const record = loadProvenance(ctx.root, build.provenance) as Record<
        string,
        unknown
      >;
      env[name] = String(record[source.provenance]);
    } else if ("build" in source) {
      const build = manifest.builds[source.build];
      if (!build)
        throw new Error(`${name} maps to unknown build ${source.build}`);
      env[name] = outputPath(ctx, build, source.output);
    } else if ("binDir" in source) env[name] = ctx.bin;
    else if ("isolation" in source) env[name] = profile;
    else if ("node" in source) env[name] = node;
    else if ("evidence" in source) {
      const path = join(ctx.evidence, source.evidence);
      closeSync(openSync(path, "a"));
      env[name] = path;
    }
  }
  return env;
}

/**
 * Variables whose file or directory is not there. The build stage checks each
 * build's own outputs; this catches a build that was never run, and a fixed
 * name a test opens inside a bin directory.
 */
export function missingArtifacts(
  ctx: Context,
  manifest: Manifest,
  environment: Record<string, string>,
) {
  const missing: string[] = [];
  for (const [name, source] of Object.entries(manifest.env)) {
    const value = environment[name];
    if (value === undefined) continue;
    if ("isolation" in source || "node" in source || "provenance" in source)
      continue;
    if (!existsSync(value))
      missing.push(`${name} points at ${value}, which does not exist`);
    if ("binDir" in source)
      for (const file of source.requires ?? [])
        if (!existsSync(join(ctx.bin, file)))
          missing.push(`${name} needs ${file} in ${ctx.bin}`);
  }
  return missing;
}
