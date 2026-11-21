import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export class ScratchCleanupRefused extends Error {}

export async function withScratch<A>(
  label: string,
  use: (
    root: string,
    env: { HOME: string; TMPDIR: string; PATH: string; LANG: string },
  ) => Promise<A>,
): Promise<A> {
  const temp = execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
    encoding: "utf8",
    timeout: 1000,
  }).trim();
  if (!isAbsolute(temp))
    throw new Error("Could not locate the user temp directory");
  const root = await mkdtemp(join(await realpath(temp), `todo-${label}-`));
  let preserve = false;
  try {
    const HOME = join(root, "home");
    const TMPDIR = join(root, "tmp");
    await mkdir(HOME, { mode: 0o700 });
    await mkdir(TMPDIR, { mode: 0o700 });
    return await use(root, {
      HOME,
      TMPDIR,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      LANG: "en_US.UTF-8",
    });
  } catch (error) {
    preserve = error instanceof ScratchCleanupRefused;
    throw error;
  } finally {
    if (!preserve) await rm(root, { recursive: true, force: true });
  }
}
