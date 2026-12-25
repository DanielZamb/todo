import { lstatSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Credentials, encryptedCredentials } from "./credentials.ts";
import {
  createDesktopStateStore,
  type DesktopStateStore,
} from "./desktop-state.ts";
import { remoteHostFolder } from "./remote-hosts.ts";

/** The key of the remote host in use, or null for this computer. */
type HostKey = () => string | null;

/**
 * The folder of a remote host, made when it is missing. A link in its place would take the credential and the drafts
 * to wherever it leads, so it is refused.
 */
function ownFolder(userData: string, key: string) {
  const folder = remoteHostFolder(userData, key);
  mkdirSync(userData, { recursive: true, mode: 0o700 });
  try {
    // Without `recursive`, which would take a link to a folder for the folder.
    mkdirSync(folder, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
  if (!lstatSync(folder).isDirectory())
    throw new Error("The folder of this remote host is a link or a file.");
  return folder;
}

/** The credential of the host in use. Each remote host has its own file, in the folder that goes when it is removed. */
export function hostCredentials({
  userData,
  local,
  hostKey,
  storage,
}: {
  readonly userData: string;
  /** The file for this computer. */
  readonly local: string;
  readonly hostKey: HostKey;
  readonly storage: Parameters<typeof encryptedCredentials>[1];
}): Credentials {
  const stored = () => {
    const key = hostKey();
    if (key === null) return encryptedCredentials(local, storage);
    return encryptedCredentials(
      join(ownFolder(userData, key), "credential"),
      storage,
    );
  };
  return {
    read: () => stored().read(),
    store: (value) => stored().store(value),
    clear: () => stored().clear(),
  };
}

/**
 * The drafts and saved Tasks of the host in use. Two hosts can have a Profile with the same id, so their drafts and
 * Cursors never share a file.
 */
export function hostStates({
  userData,
  scratch,
  hostKey,
}: {
  readonly userData: string;
  readonly scratch: boolean;
  readonly hostKey: HostKey;
}) {
  const stores = new Map<string | null, DesktopStateStore>();
  return {
    current(): DesktopStateStore {
      const key = hostKey();
      // Looked at on every call, because an open store writes long after it was opened.
      const folder =
        key === null || scratch ? userData : ownFolder(userData, key);
      const open = stores.get(key);
      if (open) return open;
      const store = createDesktopStateStore({ userData: folder, scratch });
      stores.set(key, store);
      return store;
    },
    /** Drops what is held in memory for a remote host whose folder was removed. */
    forget(key: string) {
      stores.delete(key);
    },
  };
}

/** Removes everything stored for a remote host: its credential, its drafts and its saved Tasks. */
export const forgetHostFolder = (userData: string, key: string) =>
  rmSync(remoteHostFolder(userData, key), { recursive: true, force: true });
