import { dlopen, FFIType } from "bun:ffi";
import { constants as constantsForSqlite, Database } from "bun:sqlite";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  type Stats,
  statSync,
  unlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  deniesOthers,
  hasPrivateMode,
  makePrivateDirectory,
  onWindows,
  tryLock,
} from "@todo/private-files";
import type { EngineMetadata } from "../vocabulary.ts";
import { inspectRecordingCatalog } from "./catalog.ts";
import { sameEngine } from "./metadata.ts";
import type { OpenFailure } from "./protocol.ts";
import {
  applicationId,
  catalog,
  ddl,
  recognizes,
  schemaVersion,
} from "./schema.ts";

export class RecorderOpenError extends Error {
  constructor(readonly reason: OpenFailure) {
    super(reason);
  }
}

const suffixes = ["-wal", "-shm", "-journal"] as const;
const missing = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "ENOENT";

const present = (path: string) => {
  try {
    return lstatSync(path);
  } catch (error) {
    if (!missing(error)) throw error;
  }
};
const allocation = (stat: Stats | undefined) =>
  stat ? Math.max(stat.size, stat.blocks * 512) : 0;
const isPrivate = (path: string, stat: Stats) =>
  stat.isFile() && stat.nlink === 1 && hasPrivateMode(path, stat, 0o600);
const unsafe = () => new RecorderOpenError("unsafe_files");
const foreign = () => new RecorderOpenError("foreign_database");
const sameFile = (
  a: { dev: number; ino: number },
  b: { dev: number; ino: number },
) => a.dev === b.dev && a.ino === b.ino;

function directoryFor(taskDatabase: string) {
  const parent = dirname(resolve(taskDatabase));
  if (!present(parent)) {
    try {
      makePrivateDirectory(parent);
    } catch (error) {
      if (!present(parent)) throw error;
    }
  }
  const canonical = realpathSync(parent);
  const owner = lstatSync(canonical);
  if (!owner.isDirectory() || !deniesOthers(canonical, owner, 0o022))
    throw unsafe();

  const directory = join(canonical, "diagnostic-recordings");
  try {
    makePrivateDirectory(directory);
  } catch (error) {
    if (!present(directory)) throw error;
  }
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || !hasPrivateMode(directory, stat, 0o700))
    throw unsafe();
  return directory;
}

let nativeLock: ((fd: number, operation: number) => number) | undefined;
const sleepWord = new Int32Array(new SharedArrayBuffer(4));

/** Holds the recording file until the returned function runs, so that one process at a time creates it. */
function lock(fd: number, path: string): () => void {
  const until = performance.now() + 100;
  if (onWindows) {
    do {
      const release = tryLock(path);
      if (release) return release;
      Atomics.wait(sleepWord, 0, 0, 2);
    } while (performance.now() < until);
    throw new RecorderOpenError("open_failed");
  }
  if (!nativeLock) {
    const library =
      process.platform === "darwin"
        ? "/usr/lib/libSystem.B.dylib"
        : process.platform === "linux"
          ? "libc.so.6"
          : null;
    if (!library) throw new RecorderOpenError("open_failed");
    const native = dlopen(library, {
      flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    });
    nativeLock = (descriptor, operation) =>
      native.symbols.flock(descriptor, operation);
  }
  const flock = nativeLock;
  do {
    if (flock(fd, 6) === 0) return () => flock(fd, 8);
    Atomics.wait(sleepWord, 0, 0, 2);
  } while (performance.now() < until);
  throw new RecorderOpenError("open_failed");
}

function preflight(fd: number, path: string, expected: string) {
  const header = Buffer.alloc(100);
  if (
    readSync(fd, header, 0, header.length, 0) !== header.length ||
    !header.subarray(0, 16).equals(Buffer.from("SQLite format 3\0")) ||
    header.readUInt32BE(68) !== applicationId ||
    header.readUInt32BE(60) !== schemaVersion
  )
    throw foreign();

  const uri = pathToFileURL(path);
  uri.searchParams.set("immutable", "1");
  let immutable: Database | undefined;
  try {
    immutable = new Database(
      uri.href,
      constantsForSqlite.SQLITE_OPEN_READONLY |
        constantsForSqlite.SQLITE_OPEN_URI,
    );
    if (!recognizes(immutable, expected)) throw foreign();
    if (!present(`${path}-wal`)?.size && !integrityOk(immutable))
      throw foreign();
  } catch {
    throw foreign();
  } finally {
    immutable?.close();
  }

  const walPath = `${path}-wal`;
  const file = (descriptor: number) => ({
    size: fstatSync(descriptor).size,
    read: (target: Buffer, position: number) =>
      readSync(descriptor, target, 0, target.length, position),
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const stamp = () => {
      const main = fstatSync(fd, { bigint: true });
      if (!present(walPath)) return `${main.size}:${main.mtimeNs}:-`;
      const wal = lstatSync(walPath, { bigint: true });
      return `${main.size}:${main.mtimeNs}:${wal.ino}:${wal.size}:${wal.mtimeNs}`;
    };
    let wal: number | undefined;
    try {
      const before = stamp();
      if (!present(walPath)?.size) return;
      wal = openSync(
        walPath,
        constants.O_RDONLY |
          (constants.O_NOFOLLOW ?? 0) |
          (constants.O_NONBLOCK ?? 0),
      );
      if (!isPrivate(walPath, fstatSync(wal))) throw unsafe();
      const valid = inspectRecordingCatalog(file(fd), file(wal), expected);
      if (before !== stamp()) continue;
      if (!valid) throw foreign();
      return;
    } catch (error) {
      if (!missing(error)) throw error;
    } finally {
      if (wal !== undefined) closeSync(wal);
    }
  }
  throw new RecorderOpenError("open_failed");
}

function initialize(path: string) {
  const uri = pathToFileURL(path);
  uri.searchParams.set("vfs", onWindows ? "win32-none" : "unix-none");
  const db = new Database(
    uri.href,
    constantsForSqlite.SQLITE_OPEN_READWRITE |
      constantsForSqlite.SQLITE_OPEN_URI,
  );
  try {
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    db.transaction(() => {
      db.exec(ddl);
      db.exec(
        `PRAGMA application_id=${applicationId}; PRAGMA user_version=${schemaVersion}`,
      );
    })();
  } finally {
    db.close();
  }
}

function integrityOk(db: Database) {
  return (
    db.query<{ quick_check: string }, []>("PRAGMA quick_check").get()
      ?.quick_check === "ok" && !db.query("PRAGMA foreign_key_check").get()
  );
}

function engineCatalog(expectedEngine: EngineMetadata) {
  const probe = new Database(":memory:");
  try {
    const actual = probe
      .query<EngineMetadata, []>(
        "SELECT sqlite_version() version,sqlite_source_id() sourceId",
      )
      .get();
    if (!actual || !sameEngine(actual, expectedEngine))
      throw new RecorderOpenError("engine_mismatch");
    probe.exec(ddl);
    const pages =
      probe.query<{ page_count: number }, []>("PRAGMA page_count").get()
        ?.page_count ?? 0;
    const pageSize =
      probe.query<{ page_size: number }, []>("PRAGMA page_size").get()
        ?.page_size ?? 4096;
    return { expected: catalog(probe), pages, pageSize };
  } finally {
    probe.close();
  }
}

export function openPrivateStore(
  taskDatabase: string,
  engine: EngineMetadata,
  cap: number,
) {
  const { expected, pages, pageSize } = engineCatalog(engine);
  if (
    32_768 +
      pages * (2 * pageSize + 24) +
      Math.min(1_048_576, Math.floor(cap / 16)) >
    cap
  )
    throw new RecorderOpenError("open_failed");
  if (present(taskDatabase)?.isSymbolicLink()) throw unsafe();
  const directory = directoryFor(taskDatabase);
  const path = join(directory, "recordings.db");
  const siblings = () =>
    suffixes.map((suffix) => ({ suffix, stat: present(path + suffix) }));
  const validate = (empty: boolean) => {
    const sides = siblings();
    for (const { suffix, stat } of sides) {
      if (!stat) continue;
      if (!isPrivate(path + suffix, stat)) throw unsafe();
      if (stat.size && (suffix === "-journal" || (empty && suffix === "-wal")))
        throw foreign();
    }
    if (
      sides.reduce(
        (size, side) => size + allocation(side.stat),
        allocation(present(path)),
      ) > cap
    )
      throw foreign();
    return sides;
  };

  const existing = present(path);
  if (existing && !isPrivate(path, existing)) throw unsafe();
  validate(!existing?.size);
  const fd = openSync(
    path,
    constants.O_RDWR |
      constants.O_CREAT |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
    0o600,
  );
  let db: Database | undefined;
  let unlock: (() => void) | undefined;
  try {
    unlock = lock(fd, path);
    const stat = fstatSync(fd);
    const named = lstatSync(path);
    if (!isPrivate(path, stat) || !sameFile(stat, named)) throw unsafe();
    try {
      if (sameFile(stat, statSync(taskDatabase))) throw unsafe();
    } catch (error) {
      if (!missing(error)) throw error;
    }
    const sides = validate(stat.size === 0);
    if (!stat.size) {
      for (const { suffix, stat: side } of sides) {
        if (!side) continue;
        const namedSide = lstatSync(path + suffix);
        if (!isPrivate(path + suffix, namedSide) || !sameFile(side, namedSide))
          throw unsafe();
      }
      for (const { suffix, stat: side } of sides)
        if (side) unlinkSync(path + suffix);
      initialize(path);
    }
    unlock();
    unlock = undefined;
    preflight(fd, path, expected);
    if (!sameFile(stat, lstatSync(path))) throw unsafe();
    db = new Database(path, { readwrite: true, create: false, strict: true });
    db.exec("PRAGMA busy_timeout=1");
    if (
      !sameFile(stat, lstatSync(path)) ||
      !recognizes(db, expected) ||
      !integrityOk(db)
    )
      throw foreign();
    const mode = db
      .query<{ journal_mode: string }, []>("PRAGMA journal_mode=WAL")
      .get();
    if (mode?.journal_mode !== "wal")
      throw new RecorderOpenError("open_failed");
    db.exec(`PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA cache_spill=OFF;
      PRAGMA wal_autocheckpoint=64; PRAGMA journal_size_limit=1048576;`);
    validate(false);
    const opened = db;
    return {
      db: opened,
      capacity() {
        const pages =
          opened.query<{ page_count: number }, []>("PRAGMA page_count").get()
            ?.page_count ?? 0;
        const pageSize =
          opened.query<{ page_size: number }, []>("PRAGMA page_size").get()
            ?.page_size ?? 4096;
        const main = Math.max(allocation(present(path)), pages * pageSize);
        const auxiliaries =
          allocation(present(`${path}-wal`)) +
          allocation(present(`${path}-shm`));
        const reserve = Math.min(1024 * 1024, Math.floor(cap / 16));
        return (
          main + auxiliaries + 32 + pages * (pageSize + 24) + reserve <= cap
        );
      },
      close() {
        try {
          opened.close();
        } finally {
          closeSync(fd);
        }
      },
    };
  } catch (error) {
    try {
      unlock?.();
      db?.close();
    } finally {
      closeSync(fd);
    }
    throw error;
  }
}
