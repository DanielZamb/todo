import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  type Stats,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  hasPrivateMode,
  makeDirectoryPrivate,
  makePrivateDirectory,
  onWindows,
  replaceFile,
} from "@todo/private-files";
import {
  type AuthSelection,
  missingCredentialMessage,
} from "./auth-recovery.ts";
import { CliFailure } from "./output.ts";
import { withSessionFileLock } from "./session-file-lock.ts";

export type CredentialSelection = AuthSelection;

export function sessionFile(database: string, selection: CredentialSelection) {
  const name = selection.credentialProfile ?? selection.profile;
  const hash = createHash("sha256").update(name).digest("hex");
  const directory = `${database}.credentials`;
  const path = join(directory, `session-${hash}`);

  const isPrivate = (at: string, stat: Stats, mode: number) =>
    onWindows ? hasPrivateMode(at, stat, mode) : (stat.mode & 0o777) === mode;

  function privateDirectory(create = false) {
    if (create) makePrivateDirectory(directory, { recursive: true });
    const stat = lstatSync(directory, { throwIfNoEntry: false });
    // Earlier Windows builds let the folder inherit its parent's grants. It holds only Sessions, so close it.
    if (
      create &&
      onWindows &&
      stat?.isDirectory() &&
      !isPrivate(directory, stat, 0o700)
    )
      makeDirectoryPrivate(directory);
    if (stat && (!stat.isDirectory() || !isPrivate(directory, stat, 0o700)))
      throw new CliFailure(
        1,
        "runtime_error",
        `The Session directory must be private, so that only you can open it: ${directory}`,
      );
    return stat !== undefined;
  }

  function read() {
    try {
      if (privateDirectory()) {
        const fd = openSync(
          path,
          constants.O_RDONLY |
            (constants.O_NOFOLLOW ?? 0) |
            (constants.O_NONBLOCK ?? 0),
        );
        try {
          const stat = fstatSync(fd);
          if (
            stat.isFile() &&
            isPrivate(path, stat, 0o600) &&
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
      missingCredentialMessage(selection),
    );
  }

  const exists = () =>
    privateDirectory() &&
    lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  return {
    /** The credential Profile a recovery command names, or undefined for a token of the whole host. */
    credentialProfile: (): string | undefined => name,
    read,
    exists,
    save(token: string) {
      privateDirectory(true);
      withSessionFileLock(directory, () => {
        const temporary = join(directory, `write-${randomUUID()}`);
        writeFileSync(temporary, token, { flag: "wx", mode: 0o600 });
        try {
          replaceFile(temporary, path);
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
    /** What a command may use when the server no longer accepts `refused`. This computer keeps no Access Tokens. */
    standIn: (_refused: string): string | undefined => undefined,
  };
}

/**
 * The credential for a remote host. An Access Token stored for the whole host serves every Profile that has no
 * credential of its own, unless a command names a credential Profile. The empty name is free: no Profile can have it.
 */
export function remoteSessionFile(
  database: string,
  selection: CredentialSelection,
): ReturnType<typeof sessionFile> {
  const own = sessionFile(database, selection);
  const shared = remoteToken(database);
  const file = () =>
    selection.credentialProfile === undefined &&
    !own.exists() &&
    shared.exists()
      ? shared
      : own;
  return {
    credentialProfile: () =>
      file() === shared ? undefined : own.credentialProfile(),
    read: () => file().read(),
    exists: () => file().exists(),
    save: own.save,
    remove: (token) => file().remove(token),
    // A Session ends after a week, and it must not hide the token that was stored for the time after it.
    standIn: (refused) =>
      file() === own &&
      selection.credentialProfile === undefined &&
      refused.startsWith("ses_") &&
      shared.exists()
        ? shared.read()
        : undefined,
  };
}

export const remoteToken = (database: string) =>
  sessionFile(database, { profile: "" });
