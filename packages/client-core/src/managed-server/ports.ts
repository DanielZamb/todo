// The managed-server module (P2 36eba94c) touches the machine only through these ports, so client-core keeps no `node:` import and a
// test names every effect. The CLI (Bun) and Electron's main process (Node) each give real ports; `ports-conformance.ts` is the suite
// both run, so the two cannot drift.

export type FileKind = {
  readonly file: boolean;
  readonly symlink: boolean;
};

export interface ManagedServerFiles {
  /** What is at `path` without following a link, or null when nothing is. */
  lstat(path: string): Promise<FileKind | null>;
  realpath(path: string): Promise<string>;
  /** The folder and its missing parents; `mode` applies to the folders it creates. */
  mkdir(path: string, mode: number): Promise<void>;
  /** A new file at `to` (never over an existing one) with `mode`. */
  copy(from: string, to: string, mode: number): Promise<void>;
  /** `from` replaces `to`, atomically. */
  rename(from: string, to: string): Promise<void>;
  /** One file, by its exact path. */
  remove(path: string): Promise<void>;
}

export type RunCall = {
  readonly executable: string;
  readonly args: readonly string[];
  /** The child's whole environment: nothing else is passed. */
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
};

export type RunResult = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
};

/** Whether something already listens on a loopback port: "unknown" when that could not be told in time. */
export type PortProbe = "free" | "occupied" | "unknown";

export interface ManagedServerPorts {
  /** Why this host has no managed server at all, if it has none: every verb refuses with it before it touches anything. */
  readonly unsupported?: string;
  /** The HOME the service belongs to: the host's own HOME, a scratch folder in tests. */
  readonly home: string;
  /** The OS account's home folder, never read from `$HOME`. */
  readonly realHome: () => string;
  /** The bundled todo-server; the SQLite Engine sidecar lies beside it. */
  readonly bundled: string;
  /** The host's process environment, which `serverEnvironment` filters. */
  readonly environment: () => Readonly<Record<string, string>>;
  /** The PATH the server's verbs run with: `launchctl` is found on it by name. A host passes a PATH that contains `/bin`. */
  readonly servicePath: string;
  readonly files: ManagedServerFiles;
  readonly run: (call: RunCall) => Promise<RunResult>;
  readonly probe: (port: number, signal: AbortSignal) => Promise<PortProbe>;
  /** A fresh name for a temporary file. */
  readonly unique: () => string;
}
