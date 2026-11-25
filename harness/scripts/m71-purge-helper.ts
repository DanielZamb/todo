import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SideHarnessContext } from "./m71-pair-runtime.ts";

/**
 * Purges an already soft-deleted Task on either Candidate 15 (CLI `todo rm --force`)
 * or Rewrite (`POST /profiles/:profile/tasks/:task/purge`) using the Owner credential.
 */
export async function purgeTaskCrossSide(
  ctx: SideHarnessContext,
  ownerToken: string,
  profile: string,
  taskId: string,
  fromVersion: number,
): Promise<{ readonly status: number; readonly body: unknown }> {
  if (ctx.side === "rewrite") {
    const res = await ctx.request(
      `/profiles/${encodeURIComponent(profile)}/tasks/${encodeURIComponent(taskId)}/purge`,
      "POST",
      ownerToken,
      { from_version: fromVersion },
    );
    return { status: res.status, body: res.body };
  }

  const credDir = join(ctx.env.HOME, ".todo-cli");
  mkdirSync(credDir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(credDir, "session_m71-owner.json"),
    JSON.stringify({ token: ownerToken }),
    { mode: 0o600 },
  );

  const cliRes = await ctx.runCli([
    "rm",
    taskId,
    "--force",
    "--profile",
    profile,
    "--credential-profile",
    "m71-owner",
    "--expected-version",
    String(fromVersion),
    "--direct",
    "--format",
    "json",
  ]);

  let body: unknown = cliRes.stdout;
  if (cliRes.stdout.trim().length > 0) {
    try {
      body = JSON.parse(cliRes.stdout);
    } catch {
      body = cliRes.stdout;
    }
  }
  return { status: cliRes.exitCode === 0 ? 200 : 500, body };
}
