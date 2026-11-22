import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

/** SHA-256 of the section 5 profile text of STANDING-ORDERS, owner's home filled in. */
export const PROFILE_SHA256 =
  "7f34755b080e2be71cfbb2bdbff45f4dedc7ff5790ff22c1bebbdd83a9044ac7";

export const sha256 = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");

export type RenderedProfile =
  | { readonly ok: true; readonly path: string; readonly home: string }
  | { readonly ok: false; readonly detail: string };

/**
 * Writes the section 5 profile into `<work>/isolation/profile.sb` and checks its
 * SHA-256. The tracked template carries `@HOME@` because tracked files may hold no
 * machine path. The real home comes from the account, never from `$HOME`, which a
 * scratch run replaces.
 */
export function renderProfile(root: string, work: string): RenderedProfile {
  const home = userInfo().homedir;
  const template = readFileSync(
    join(root, "scripts/packaged/isolation.sb"),
    "utf8",
  );
  const text = template.replaceAll("@HOME@", home);
  const actual = sha256(text);
  if (actual !== PROFILE_SHA256)
    return {
      ok: false,
      detail: `isolation profile sha256 ${actual}, expected ${PROFILE_SHA256}`,
    };
  const directory = join(work, "isolation");
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const path = join(directory, "profile.sb");
  writeFileSync(path, text, { mode: 0o600 });
  const written = sha256(readFileSync(path));
  if (written !== PROFILE_SHA256)
    return { ok: false, detail: `written profile sha256 ${written}` };
  return { ok: true, path, home };
}
