import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Credentials, encryptedCredentials } from "./credentials.ts";
import {
  createDesktopStateStore,
  type DesktopStateStore,
} from "./desktop-state.ts";
import { remoteHostFolder } from "./remote-hosts.ts";

/** The key of the remote host in use, or null for this computer. */
type HostKey = () => string | null;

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
    const folder = remoteHostFolder(userData, key);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return encryptedCredentials(join(folder, "credential"), storage);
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
      const open = stores.get(key);
      if (open) return open;
      const store = createDesktopStateStore({
        userData: key === null ? userData : remoteHostFolder(userData, key),
        scratch,
      });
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
