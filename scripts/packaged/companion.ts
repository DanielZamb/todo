import { createInterface } from "node:readline";
import { outputPath } from "./build.ts";
import type { Context } from "./context.ts";
import type { Manifest } from "./manifest.ts";
import { childEnvironment, startGroup } from "./process.ts";

const forbidden = new Set([4310, 14310]);

export type Companion = {
  /** Environment variables the announced ports fill. */
  readonly env: Record<string, string>;
  readonly stop: () => Promise<void>;
};

/**
 * Starts a compiled companion fixture under the section 5 profile and reads
 * its announcement: the first stdout line, a JSON object of integer ports.
 */
export async function startCompanion(
  ctx: Context,
  manifest: Manifest,
  profile: string,
  name: string,
): Promise<Companion> {
  const companion = manifest.companions[name];
  if (!companion) throw new Error(`Unknown companion ${name}`);
  const build = manifest.builds[companion.build];
  if (build?.kind !== "compile")
    throw new Error(`Companion ${name} needs a compile build`);
  const started = startGroup(
    "/usr/bin/sandbox-exec",
    ["-f", profile, outputPath(ctx, build)],
    {
      cwd: ctx.root,
      env: childEnvironment({
        ...companion.env,
        HOME: ctx.home,
        USERPROFILE: ctx.home,
        TMPDIR: ctx.tmp,
      }),
    },
  );
  let stderr = "";
  started.child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  try {
    const line = await new Promise<string>((resolve, reject) => {
      const deadline = setTimeout(
        () => reject(new Error(`companion ${name} did not announce in 15 s`)),
        15000,
      );
      const lines = createInterface(
        started.child.stdout as NodeJS.ReadableStream,
      );
      lines.once("line", (text) => {
        clearTimeout(deadline);
        lines.close();
        resolve(text);
      });
      started.child.once("close", (code) => {
        clearTimeout(deadline);
        reject(new Error(`companion ${name} exited ${code}: ${stderr.trim()}`));
      });
    });
    const announced = JSON.parse(line) as Record<string, unknown>;
    for (const field of companion.announces) {
      const port = announced[field];
      if (
        typeof port !== "number" ||
        !Number.isInteger(port) ||
        port <= 0 ||
        port > 65535 ||
        forbidden.has(port)
      )
        throw new Error(
          `companion ${name} announced an unsafe ${field}: ${line}`,
        );
    }
    const env: Record<string, string> = {};
    for (const [variable, source] of Object.entries(manifest.env))
      if ("companion" in source && source.companion === name)
        env[variable] = String(announced[source.field]);
    return { env, stop: started.stop };
  } catch (error) {
    await started.stop();
    throw error;
  }
}
