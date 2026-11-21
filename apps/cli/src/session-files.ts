import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { CliFailure } from "./output.ts";
import { withSessionFileLock } from "./session-file-lock.ts";

export type CredentialSelection = {
  readonly profile: string;
  readonly credentialProfile?: string;
};

export function sessionFile(database: string, selection: CredentialSelection) {
  const name = selection.credentialProfile ?? selection.profile;
  const hash = createHash("sha256").update(name).digest("hex");
  const directory = `${database}.credentials`;
  const path = join(directory, `session-${hash}`);

  function privateDirectory(create = false) {
    if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = lstatSync(directory, { throwIfNoEntry: false });
    if (stat && (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700))
      throw new CliFailure(
        1,
        "runtime_error",
        "The Session directory must be private.",
      );
    return stat !== undefined;
  }

  function read() {
    try {
      if (privateDirectory()) {
        const fd = openSync(
          path,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const stat = fstatSync(fd);
          if (
            stat.isFile() &&
            (stat.mode & 0o777) === 0o600 &&
            stat.size <= 4096
          ) {
            const token = readFileSync(fd, "utf8");
            if (/^\S+$/u.test(token)) return token;
          }
        } finally {
          closeSync(fd);
        }
      }
    } catch {
      // An unreadable or malformed Session is missing authority.
    }
    throw new CliFailure(
      3,
      "auth_required",
      selection.credentialProfile === undefined
        ? "run todo login"
        : `No stored credential for credential Profile ${JSON.stringify(name)}. Run todo login with --credential-profile.`,
    );
  }

  const exists = () =>
    privateDirectory() &&
    lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  return {
    read,
    exists,
    save(token: string) {
      privateDirectory(true);
      withSessionFileLock(directory, () => {
        const temporary = join(directory, `write-${randomUUID()}`);
        writeFileSync(temporary, token, { flag: "wx", mode: 0o600 });
        try {
          renameSync(temporary, path);
        } catch (error) {
          unlinkSync(temporary);
          throw error;
        }
      });
    },
    remove(token: string) {
      if (!privateDirectory()) return;
      withSessionFileLock(directory, () => {
        if (exists() && read() === token) unlinkSync(path);
      });
    },
  };
}
