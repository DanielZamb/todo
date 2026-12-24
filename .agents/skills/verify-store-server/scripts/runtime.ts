import { Database } from "bun:sqlite";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { dirname, join, resolve } from "node:path";
import {
  PROFILE_SHA256,
  renderProfile,
} from "../../../../scripts/packaged/isolation.ts";
import { childEnvironment } from "../../../../scripts/packaged/process.ts";
import { createScratchDirectory } from "../../../../scripts/scratch-directory.ts";

export const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
export const RUNTIME_PREFIX = "vsrv-";
export const EXPECTED_SQLITE_VERSION = "3.54.1";
export const EXPECTED_SCHEMA_VERSION = 10;
export const EXPECTED_APPLICATION_ID = 0x544f444f;
export const FORBIDDEN_PORTS = new Set([4310, 14310]);

export interface ServerState {
  readonly runId: string;
  readonly startedAt: string;
  readonly repoRoot: string;
  readonly evidenceDir: string;
  readonly runtimeDir: string;
  readonly binaryPath: string;
  readonly dylibPath: string;
  readonly sandboxProfilePath: string;
  readonly sandboxProfileSha256: string;
  readonly pid: number;
  readonly pgid: number;
  readonly port: number;
  readonly baseUrl: string;
  readonly profile: string;
  readonly dbPath: string;
  readonly socketPath: string;
  readonly build: string;
  readonly engine: {
    readonly version: string;
    readonly sourceId: string;
  };
  readonly stdoutLog: string;
  readonly stderrLog: string;
}

export interface RuntimeAuth {
  readonly passphrase: string;
  readonly sessionCredential: string;
  readonly profile: string;
}

export interface DoctorResult {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly statePath: string;
  readonly portSafe: boolean;
  readonly processAlive: boolean;
  readonly listenerOwned: boolean;
  readonly healthOk: boolean;
  readonly engineVersionOk: boolean;
  readonly scratchIsolated: boolean;
  readonly sqliteOk: boolean;
  readonly sessionOk: boolean;
  readonly details: {
    readonly pid: number;
    readonly pgid: number;
    readonly port: number;
    readonly engineVersion: string;
    readonly build: string;
    readonly sqliteUserVersion: number | null;
    readonly sqliteApplicationId: number | null;
    readonly sqliteJournalMode: string | null;
  };
  readonly errors: readonly string[];
}

export interface CleanupResult {
  readonly ok: boolean;
  readonly cleanedAt: string;
  readonly pid: number;
  readonly pgid: number;
  readonly port: number;
  readonly signalSent: "SIGTERM" | "SIGTERM+SIGKILL" | "already-stopped";
  readonly survivingProcesses: readonly string[];
  readonly survivingListeners: readonly string[];
  readonly runtimeDirRemoved: boolean;
  readonly evidencePreserved: boolean;
  readonly evidenceDir: string;
}

export function makeRunId(): string {
  const stamp = new Date()
    .toISOString()
    .replaceAll(":", "")
    .replace(/\.\d+Z$/u, "Z");
  return `${stamp}-${process.pid}`;
}

export function resolveServerBinary(explicitBin?: string): {
  readonly binaryPath: string;
  readonly dylibPath: string;
} {
  const candidate = resolve(
    explicitBin ?? join(REPO_ROOT, ".scratch/bin/todo-server"),
  );
  if (!existsSync(candidate)) {
    throw new Error(
      `Compiled todo-server not found at ${candidate}. Build offline with: pnpm --filter @todo/server build (only when no 14310 lease is active), or pass --bin <path>.`,
    );
  }
  const binaryStat = statSync(candidate, { throwIfNoEntry: false });
  if (!binaryStat?.isFile()) {
    throw new Error(`todo-server path is not a regular file: ${candidate}`);
  }
  const binaryPath = realpathSync(candidate);
  const dylibPath = join(dirname(binaryPath), "libtodo-sqlite3.dylib");
  const dylibStat = statSync(dylibPath, { throwIfNoEntry: false });
  if (!dylibStat?.isFile()) {
    throw new Error(
      `Missing vendored SQLite sidecar ${dylibPath} beside ${binaryPath}. Build with: pnpm --filter @todo/server build`,
    );
  }
  return { binaryPath, dylibPath };
}

export function provisionSocket<T extends Record<string, unknown>>(
  socketPath: string,
  request: unknown,
): Promise<T> {
  return new Promise<T>((resolveReply, rejectReply) => {
    const socket = createConnection(socketPath);
    const body = Buffer.from(JSON.stringify(request), "utf8");
    const frame = Buffer.alloc(4 + body.length);
    frame.writeUInt32BE(body.length, 0);
    body.copy(frame, 4);

    const chunks: Buffer[] = [];
    socket.setTimeout(8000, () => {
      socket.destroy(new Error(`Provisioning socket timeout: ${socketPath}`));
    });
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.once("error", rejectReply);
    socket.once("end", () => {
      try {
        const raw = Buffer.concat(chunks);
        if (raw.length < 4) {
          rejectReply(new Error("Incomplete provisioning response header"));
          return;
        }
        const len = raw.readUInt32BE(0);
        const payload = raw.subarray(4);
        if (payload.length !== len) {
          rejectReply(
            new Error(
              `Provisioning frame length mismatch: expected ${len}, got ${payload.length}`,
            ),
          );
          return;
        }
        resolveReply(JSON.parse(payload.toString("utf8")) as T);
      } catch (err) {
        rejectReply(err);
      }
    });
    socket.end(frame);
  });
}

function killGroupBestEffort(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

function groupMembers(pgid: number): string[] {
  const ps = spawnSync("/bin/ps", ["-axo", "pid=,pgid=,command="], {
    encoding: "utf8",
  });
  if (ps.status !== 0) return [`ps failed with ${String(ps.status)}`];
  const out: string[] = [];
  for (const line of ps.stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/u);
    if (parts[1] && Number(parts[1]) === pgid) {
      out.push(trimmed);
    }
  }
  return out;
}

function portListeners(port: number): Array<{ pid: number; address: string }> {
  const lsof = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"],
    { encoding: "utf8" },
  );
  const out: Array<{ pid: number; address: string }> = [];
  let currentPid = 0;
  for (const line of (lsof.stdout ?? "").split("\n")) {
    if (line.startsWith("p")) {
      currentPid = Number(line.slice(1));
    } else if (line.startsWith("n") && currentPid > 0) {
      out.push({ pid: currentPid, address: line.slice(1) });
    }
  }
  return out;
}

async function waitForReadyLine(
  stdoutLog: string,
  childExited: () => {
    readonly exited: boolean;
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
  },
  stderrLog: string,
): Promise<{
  readonly name: string;
  readonly build: string;
  readonly state: string;
  readonly engine: { readonly version: string; readonly sourceId: string };
  readonly port: number;
}> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (existsSync(stdoutLog)) {
      const content = readFileSync(stdoutLog, "utf8");
      const newline = content.indexOf("\n");
      if (newline >= 0) {
        const line = content.slice(0, newline).trim();
        if (line.length > 0) {
          return JSON.parse(line) as {
            readonly name: string;
            readonly build: string;
            readonly state: string;
            readonly engine: {
              readonly version: string;
              readonly sourceId: string;
            };
            readonly port: number;
          };
        }
      }
    }
    const status = childExited();
    if (status.exited) {
      const stderr = existsSync(stderrLog)
        ? readFileSync(stderrLog, "utf8").trim()
        : "";
      throw new Error(
        `todo-server exited before ready (code=${String(status.code)}, signal=${String(status.signal)}): ${stderr}`,
      );
    }
    await Bun.sleep(25);
  }
  const stderr = existsSync(stderrLog)
    ? readFileSync(stderrLog, "utf8").trim()
    : "";
  throw new Error(`Timed out waiting for todo-server ready line: ${stderr}`);
}

export async function launchInstance(options: {
  readonly bin?: string | undefined;
  readonly profile?: string | undefined;
  readonly evidenceDir?: string | undefined;
  readonly runId?: string | undefined;
}): Promise<ServerState> {
  const runId = options.runId ?? makeRunId();
  const profile = options.profile ?? "work";
  const { binaryPath, dylibPath } = resolveServerBinary(options.bin);

  const evidenceDir = resolve(
    options.evidenceDir ??
      join(REPO_ROOT, ".scratch/verify-store-server", runId),
  );
  mkdirSync(evidenceDir, { recursive: true, mode: 0o755 });

  const scratch = createScratchDirectory(RUNTIME_PREFIX);
  const runtimeDir = scratch.path;
  let pgid: number | undefined;

  try {
    const homeDir = join(runtimeDir, "h");
    const tmpDir = join(runtimeDir, "t");
    const dataDir = join(runtimeDir, "d");
    mkdirSync(homeDir, { mode: 0o700, recursive: true });
    mkdirSync(tmpDir, { mode: 0o700, recursive: true });
    mkdirSync(dataDir, { mode: 0o700, recursive: true });

    const dbPath = join(dataDir, "t.db");
    const socketPath = `${dbPath}.sock`;
    if (Buffer.byteLength(socketPath, "utf8") >= 104) {
      throw new Error(
        `Provisioning socket path exceeds 103 bytes (${Buffer.byteLength(socketPath, "utf8")}): ${socketPath}`,
      );
    }

    const rendered = renderProfile(REPO_ROOT, runtimeDir);
    if (!rendered.ok) {
      throw new Error(`Section-5 isolation profile failed: ${rendered.detail}`);
    }

    const stdoutLog = join(evidenceDir, "server.stdout.log");
    const stderrLog = join(evidenceDir, "server.stderr.log");
    const outFd = openSync(stdoutLog, "a", 0o600);
    const errFd = openSync(stderrLog, "a", 0o600);

    let exited = false;
    let exitCode: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;

    const child = spawn(
      "/usr/bin/sandbox-exec",
      ["-f", rendered.path, binaryPath],
      {
        cwd: runtimeDir,
        env: childEnvironment({
          HOME: homeDir, USERPROFILE: homeDir,
          TMPDIR: tmpDir,
          TODO_DB: dbPath,
          TODO_PORT: "0",
          TODO_DIAGNOSTICS_RECORDING: "0",
        }),
        detached: true,
        stdio: ["ignore", outFd, errFd],
      },
    );
    closeSync(outFd);
    closeSync(errFd);

    if (child.pid === undefined) {
      throw new Error("Failed to spawn sandboxed todo-server process");
    }
    pgid = child.pid;
    child.once("close", (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
    });
    child.unref();

    const ready = await waitForReadyLine(
      stdoutLog,
      () => ({ exited, code: exitCode, signal: exitSignal }),
      stderrLog,
    );

    if (ready.name !== "todo-server" || ready.state !== "ready") {
      throw new Error(
        `Unexpected server ready payload: ${JSON.stringify(ready)}`,
      );
    }
    if (
      !Number.isInteger(ready.port) ||
      ready.port <= 0 ||
      ready.port > 65535 ||
      FORBIDDEN_PORTS.has(ready.port)
    ) {
      throw new Error(`Unsafe or invalid bound port: ${String(ready.port)}`);
    }
    if (ready.engine.version !== EXPECTED_SQLITE_VERSION) {
      throw new Error(
        `Unexpected SQLite engine version ${ready.engine.version}, expected ${EXPECTED_SQLITE_VERSION}`,
      );
    }

    const passphrase = randomBytes(32).toString("base64url");
    const initReply = await provisionSocket<{
      readonly kind: string;
      readonly code?: string;
    }>(socketPath, {
      kind: "init",
      profile,
      passphrase,
    });
    if (initReply.kind !== "initialized") {
      throw new Error(`Provisioning failed: ${JSON.stringify(initReply)}`);
    }

    const baseUrl = `http://127.0.0.1:${ready.port}`;
    const signInRes = await fetch(`${baseUrl}/auth/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passphrase }),
      signal: AbortSignal.timeout(10_000),
    });
    if (signInRes.status !== 200) {
      throw new Error(
        `Initial sign-in failed with HTTP ${signInRes.status}: ${await signInRes.text()}`,
      );
    }
    const signInBody = (await signInRes.json()) as {
      readonly credential?: string;
    };
    if (
      typeof signInBody.credential !== "string" ||
      !signInBody.credential.startsWith("ses_")
    ) {
      throw new Error("Sign-in did not return a ses_ session credential");
    }

    const healthRes = await fetch(`${baseUrl}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (healthRes.status !== 200) {
      throw new Error(`GET /health failed with HTTP ${healthRes.status}`);
    }

    const auth: RuntimeAuth = {
      passphrase,
      sessionCredential: signInBody.credential,
      profile,
    };
    writeFileSync(
      join(runtimeDir, "auth.json"),
      `${JSON.stringify(auth, null, 2)}\n`,
      { mode: 0o600 },
    );

    const state: ServerState = {
      runId,
      startedAt: new Date().toISOString(),
      repoRoot: REPO_ROOT,
      evidenceDir,
      runtimeDir,
      binaryPath,
      dylibPath,
      sandboxProfilePath: rendered.path,
      sandboxProfileSha256: PROFILE_SHA256,
      pid: child.pid,
      pgid,
      port: ready.port,
      baseUrl,
      profile,
      dbPath,
      socketPath,
      build: ready.build,
      engine: ready.engine,
      stdoutLog,
      stderrLog,
    };

    writeFileSync(
      join(evidenceDir, "state.json"),
      `${JSON.stringify(state, null, 2)}\n`,
      { mode: 0o600 },
    );

    return state;
  } catch (error) {
    if (pgid !== undefined) {
      killGroupBestEffort(pgid, "SIGKILL");
    }
    scratch.remove();
    throw error;
  }
}

export function loadState(statePath: string): ServerState {
  const abs = resolve(statePath);
  if (!existsSync(abs)) {
    throw new Error(`State file not found: ${abs}`);
  }
  return JSON.parse(readFileSync(abs, "utf8")) as ServerState;
}

export function loadAuth(state: ServerState): RuntimeAuth {
  const authPath = join(state.runtimeDir, "auth.json");
  if (!existsSync(authPath)) {
    throw new Error(`Runtime auth file missing: ${authPath}`);
  }
  return JSON.parse(readFileSync(authPath, "utf8")) as RuntimeAuth;
}

export async function doctorInstance(statePath: string): Promise<DoctorResult> {
  const state = loadState(statePath);
  const errors: string[] = [];

  const portSafe =
    Number.isInteger(state.port) &&
    state.port > 0 &&
    state.port <= 65535 &&
    !FORBIDDEN_PORTS.has(state.port);
  if (!portSafe) {
    errors.push(`Unsafe or invalid port ${String(state.port)}`);
  }

  const ps = spawnSync(
    "/bin/ps",
    ["-o", "pid=,pgid=,comm=", "-p", String(state.pid)],
    { encoding: "utf8" },
  );
  const psParts = (ps.stdout ?? "").trim().split(/\s+/u);
  const processAlive =
    ps.status === 0 &&
    Number(psParts[0]) === state.pid &&
    Number(psParts[1]) === state.pgid;
  if (!processAlive) {
    errors.push(
      `Process ${state.pid} (pgid ${state.pgid}) is not alive: ${(ps.stdout ?? "").trim()}`,
    );
  }

  const listeners = portListeners(state.port);
  const listenerOwned = listeners.some((item) => item.pid === state.pid);
  if (!listenerOwned) {
    errors.push(
      `Port ${state.port} is not owned by pid ${state.pid}: ${JSON.stringify(listeners)}`,
    );
  }

  let healthOk = false;
  try {
    const res = await fetch(`${state.baseUrl}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    const major = res.headers.get("x-todo-contract-major");
    const body = (await res.json()) as {
      readonly service?: string;
      readonly contract_major?: number;
      readonly build?: string;
    };
    healthOk =
      res.status === 200 &&
      major === "1" &&
      body.service === "todo-server" &&
      body.contract_major === 1 &&
      body.build === state.build;
    if (!healthOk) {
      errors.push(
        `Unexpected /health response: status=${res.status} body=${JSON.stringify(body)}`,
      );
    }
  } catch (error) {
    errors.push(
      `GET /health failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const engineVersionOk = state.engine.version === EXPECTED_SQLITE_VERSION;
  if (!engineVersionOk) {
    errors.push(
      `Expected engine ${EXPECTED_SQLITE_VERSION}, found ${state.engine.version}`,
    );
  }

  const darwinTemp = realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
    }).trimEnd(),
  );
  const resolvedDb = existsSync(state.dbPath)
    ? realpathSync(state.dbPath)
    : resolve(state.dbPath);
  const resolvedRepo = realpathSync(REPO_ROOT);
  const scratchIsolated =
    resolvedDb.startsWith(`${darwinTemp}/`) &&
    !resolvedDb.startsWith(`${resolvedRepo}/`);
  if (!scratchIsolated) {
    errors.push(
      `Database path ${resolvedDb} is not strictly isolated inside ${darwinTemp}`,
    );
  }

  let sqliteUserVersion: number | null = null;
  let sqliteApplicationId: number | null = null;
  let sqliteJournalMode: string | null = null;
  let sqliteOk = false;
  let roDb: Database | undefined;
  try {
    const st = lstatSync(state.dbPath, { throwIfNoEntry: false });
    if (!st?.isFile()) {
      throw new Error(`Database file missing: ${state.dbPath}`);
    }
    roDb = new Database(state.dbPath, { readonly: true });
    sqliteUserVersion =
      roDb.query<{ user_version: number }, []>("PRAGMA user_version").get()
        ?.user_version ?? null;
    sqliteApplicationId =
      roDb.query<{ application_id: number }, []>("PRAGMA application_id").get()
        ?.application_id ?? null;
    sqliteJournalMode =
      roDb.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()
        ?.journal_mode ?? null;
    sqliteOk =
      sqliteUserVersion === EXPECTED_SCHEMA_VERSION &&
      sqliteApplicationId === EXPECTED_APPLICATION_ID &&
      sqliteJournalMode === "wal";
    if (!sqliteOk) {
      errors.push(
        `SQLite pragma mismatch: user_version=${String(sqliteUserVersion)}, application_id=${String(sqliteApplicationId)}, journal_mode=${String(sqliteJournalMode)}`,
      );
    }
  } catch (error) {
    errors.push(
      `Read-only SQLite inspect failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    roDb?.close();
  }

  let sessionOk = false;
  try {
    const auth = loadAuth(state);
    const res = await fetch(`${state.baseUrl}/auth/session`, {
      headers: { authorization: `Bearer ${auth.sessionCredential}` },
      signal: AbortSignal.timeout(5_000),
    });
    const body = (await res.json()) as Record<string, unknown>;
    sessionOk =
      res.status === 200 &&
      res.headers.get("cache-control") === "no-store" &&
      body.kind === "session" &&
      !("credential" in body) &&
      !("secret_hash" in body);
    if (!sessionOk) {
      errors.push(`GET /auth/session check failed: status=${res.status}`);
    }
  } catch (error) {
    errors.push(
      `Owner session check failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const result: DoctorResult = {
    ok: errors.length === 0,
    checkedAt: new Date().toISOString(),
    statePath: resolve(statePath),
    portSafe,
    processAlive,
    listenerOwned,
    healthOk,
    engineVersionOk,
    scratchIsolated,
    sqliteOk,
    sessionOk,
    details: {
      pid: state.pid,
      pgid: state.pgid,
      port: state.port,
      engineVersion: state.engine.version,
      build: state.build,
      sqliteUserVersion,
      sqliteApplicationId,
      sqliteJournalMode,
    },
    errors,
  };

  mkdirSync(state.evidenceDir, { recursive: true });
  writeFileSync(
    join(state.evidenceDir, "doctor.json"),
    `${JSON.stringify(result, null, 2)}\n`,
    { mode: 0o600 },
  );

  return result;
}

export async function cleanupInstance(
  statePath: string,
): Promise<CleanupResult> {
  const state = loadState(statePath);
  const initialMembers = groupMembers(state.pgid);
  let signalSent: CleanupResult["signalSent"] = "already-stopped";

  if (initialMembers.length > 0) {
    killGroupBestEffort(state.pgid, "SIGTERM");
    signalSent = "SIGTERM";
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      if (groupMembers(state.pgid).length === 0) break;
      await Bun.sleep(100);
    }
    if (groupMembers(state.pgid).length > 0) {
      killGroupBestEffort(state.pgid, "SIGKILL");
      signalSent = "SIGTERM+SIGKILL";
      await Bun.sleep(200);
    }
  }

  const survivingProcesses = groupMembers(state.pgid);
  const survivingListeners = portListeners(state.port).map(
    (item) => `pid ${item.pid} ${item.address}`,
  );

  let runtimeDirRemoved = !existsSync(state.runtimeDir);
  if (existsSync(state.runtimeDir)) {
    execFileSync(
      "/bin/sh",
      [
        join(REPO_ROOT, "scripts/remove-scratch.sh"),
        state.runtimeDir,
        RUNTIME_PREFIX,
      ],
      { stdio: "inherit" },
    );
    runtimeDirRemoved = !existsSync(state.runtimeDir);
  }

  mkdirSync(state.evidenceDir, { recursive: true });
  const shutdownPath = join(state.evidenceDir, "shutdown.json");
  const prelim: CleanupResult = {
    ok:
      survivingProcesses.length === 0 &&
      survivingListeners.length === 0 &&
      runtimeDirRemoved,
    cleanedAt: new Date().toISOString(),
    pid: state.pid,
    pgid: state.pgid,
    port: state.port,
    signalSent,
    survivingProcesses,
    survivingListeners,
    runtimeDirRemoved,
    evidencePreserved: true,
    evidenceDir: state.evidenceDir,
  };
  writeFileSync(shutdownPath, `${JSON.stringify(prelim, null, 2)}\n`, {
    mode: 0o600,
  });

  const evidencePreserved =
    existsSync(state.evidenceDir) && existsSync(shutdownPath);
  const finalResult: CleanupResult = {
    ...prelim,
    ok: prelim.ok && evidencePreserved,
    evidencePreserved,
  };
  writeFileSync(shutdownPath, `${JSON.stringify(finalResult, null, 2)}\n`, {
    mode: 0o600,
  });

  return finalResult;
}
