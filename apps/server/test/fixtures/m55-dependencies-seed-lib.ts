import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  Instant,
  ProfileId,
  TaskId,
  type TaskPriority,
} from "@todo/domain";
import {
  createAuthority,
  type EngineIdentity,
  initializeOwnerAndProfile,
  openStore,
} from "@todo/store";
import { Effect, Schema } from "effect";

export const M55_BASELINE_TIMESTAMP = "2026-11-20T12:00:00.000Z";
export const M55_SEED_PROFILES = ["default", "foreign"] as const;

export type M55SeedTaskSpec = {
  readonly id: string;
  readonly profile_id: (typeof M55_SEED_PROFILES)[number];
  readonly title: string;
  readonly priority: TaskPriority;
  readonly energy: number | null;
};

export const M55_SEED_TASKS: readonly M55SeedTaskSpec[] = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    profile_id: "default",
    title: "Blocker-late",
    priority: "P4",
    energy: 2,
  },
  {
    id: "20000000-0000-4000-8000-000000000002",
    profile_id: "default",
    title: "Blocker-early",
    priority: "P2",
    energy: 1,
  },
  {
    id: "30000000-0000-4000-8000-000000000003",
    profile_id: "default",
    title: "Sink",
    priority: "P1",
    energy: 3,
  },
  {
    id: "40000000-0000-4000-8000-000000000004",
    profile_id: "default",
    title: "Isolated",
    priority: "P4",
    energy: null,
  },
  {
    id: "50000000-0000-4000-8000-000000000005",
    profile_id: "foreign",
    title: "Foreign",
    priority: "P4",
    energy: null,
  },
  {
    id: "60000000-0000-4000-8000-000000000006",
    profile_id: "default",
    title: "Hidden",
    priority: "P4",
    energy: null,
  },
];

export class M55SeedError extends Error {
  readonly exitCode: 1 | 2;

  constructor(exitCode: 1 | 2, message: string) {
    super(message);
    this.name = "M55SeedError";
    this.exitCode = exitCode;
  }
}

export type M55SeedArgs = {
  readonly dbPath: string;
  readonly home: string;
  readonly timestamp: Instant;
};

export type M55SeededTaskReceipt = {
  readonly id: string;
  readonly profile_id: string;
  readonly title: string;
  readonly priority: TaskPriority;
  readonly energy: number | null;
  readonly version: number;
  readonly seq: number;
};

export type M55SeedReceipt = {
  readonly fixture: "m55-dependencies";
  readonly engine: EngineIdentity;
  readonly database: string;
  readonly timestamp: Instant;
  readonly profiles: readonly string[];
  readonly tasks: readonly M55SeededTaskReceipt[];
  readonly last_seq: number;
  readonly generation: "initial";
};

export type M55SeedOptions = {
  readonly dbPath: string;
  readonly passphrase: string;
  readonly home?: string;
  readonly timestamp?: string;
  readonly engine?: EngineIdentity;
};

const decodeInstant = Schema.decodeUnknownSync(Instant);

export function canonicalizeNonExistent(targetPath: string): string {
  const absolute = resolve(targetPath);
  const missingSegments: string[] = [];
  let cursor = absolute;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) return absolute;
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }
  const canonicalAncestor = realpathSync(cursor);
  return missingSegments.length === 0
    ? canonicalAncestor
    : join(canonicalAncestor, ...missingSegments);
}

export function assertPathInsideHome(dbPath: string, home: string): void {
  if (!isAbsolute(home)) {
    throw new M55SeedError(2, `HOME must be an absolute path: ${home}`);
  }
  if (!isAbsolute(dbPath)) {
    throw new M55SeedError(2, `Database path must be absolute: ${dbPath}`);
  }
  const resolvedHome = canonicalizeNonExistent(home);
  const resolvedDb = canonicalizeNonExistent(dbPath);
  const rel = relative(resolvedHome, resolvedDb);
  if (!rel || rel === "." || rel.startsWith("..") || isAbsolute(rel)) {
    throw new M55SeedError(
      2,
      `Refusing database path outside scratch HOME: ${dbPath}`,
    );
  }
}

export function parseM55Timestamp(raw: string): {
  readonly instant: Instant;
  readonly ms: number;
} {
  let instant: Instant;
  try {
    instant = decodeInstant(raw);
  } catch {
    throw new M55SeedError(2, `Invalid ISO-8601 UTC timestamp: ${raw}`);
  }
  const ms = Date.parse(instant);
  if (!Number.isFinite(ms)) {
    throw new M55SeedError(2, `Invalid timestamp epoch: ${raw}`);
  }
  return { instant, ms };
}

export function parseM55PassphraseStdin(raw: string): string {
  const normalized = raw.replace(/\r?\n$/u, "");
  if (normalized.length === 0 || /[\r\n]/u.test(normalized)) {
    throw new M55SeedError(
      2,
      "Expected a single non-empty passphrase line on stdin",
    );
  }
  return normalized;
}

export function parseM55SeedArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): M55SeedArgs {
  let explicitDb: string | undefined;
  let passphraseStdin = false;
  let explicitTimestamp: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--db") {
      if (explicitDb !== undefined) {
        throw new M55SeedError(2, "Duplicate --db flag");
      }
      const next = argv[++i];
      if (!next) {
        throw new M55SeedError(2, "--db requires an absolute file path");
      }
      explicitDb = next;
    } else if (arg === "--passphrase-stdin") {
      if (passphraseStdin) {
        throw new M55SeedError(2, "Duplicate --passphrase-stdin flag");
      }
      passphraseStdin = true;
    } else if (arg === "--passphrase" || arg.startsWith("--passphrase=")) {
      throw new M55SeedError(
        2,
        "Passphrase must be supplied via stdin using --passphrase-stdin",
      );
    } else if (arg === "--timestamp") {
      if (explicitTimestamp !== undefined) {
        throw new M55SeedError(2, "Duplicate --timestamp flag");
      }
      const next = argv[++i];
      if (!next) {
        throw new M55SeedError(2, "--timestamp requires an ISO-8601 instant");
      }
      explicitTimestamp = next;
    } else {
      throw new M55SeedError(2, `Unrecognized argument: ${arg}`);
    }
  }

  if (!passphraseStdin) {
    throw new M55SeedError(2, "--passphrase-stdin is required");
  }
  const envHome = env.HOME;
  if (!envHome || !isAbsolute(envHome)) {
    throw new M55SeedError(2, "Scratch HOME environment variable is required");
  }
  const rawDb = explicitDb ?? env.TODO_DB;
  if (!rawDb) {
    throw new M55SeedError(2, "Provide --db <abs-path> or set TODO_DB");
  }
  assertPathInsideHome(rawDb, envHome);
  const { instant } = parseM55Timestamp(
    explicitTimestamp ?? M55_BASELINE_TIMESTAMP,
  );
  return {
    dbPath: resolve(rawDb),
    home: resolve(envHome),
    timestamp: instant,
  };
}

export async function seedM55Dependencies(
  options: M55SeedOptions,
): Promise<M55SeedReceipt> {
  if (!isAbsolute(options.dbPath)) {
    throw new M55SeedError(
      2,
      `Database path must be absolute: ${options.dbPath}`,
    );
  }
  if (options.home !== undefined) {
    assertPathInsideHome(options.dbPath, options.home);
  }
  const { instant, ms } = parseM55Timestamp(
    options.timestamp ?? M55_BASELINE_TIMESTAMP,
  );
  const dbPath = resolve(options.dbPath);

  for (const suffix of ["", "-wal", "-shm", ".owner", ".sock"]) {
    const candidate = `${dbPath}${suffix}`;
    if (existsSync(candidate)) {
      throw new M55SeedError(
        1,
        `Refusing to overwrite existing database artifact: ${candidate}`,
      );
    }
  }

  try {
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new M55SeedError(
      1,
      `Failed to prepare private database directory: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const fixedNow = () => ms;

  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path: dbPath,
          walByteLimit: 4 * 1024 * 1024,
        });

        const ownerInit = yield* Effect.promise(() =>
          initializeOwnerAndProfile(
            store,
            { profile: "default", passphrase: options.passphrase },
            fixedNow,
          ),
        );
        if (
          ownerInit.kind !== "initialized" ||
          ownerInit.operation_position?.generation !== "initial" ||
          ownerInit.operation_position.seq !== 1
        ) {
          throw new M55SeedError(
            1,
            `Failed to initialize owner/default profile: ${JSON.stringify(ownerInit)}`,
          );
        }

        const foreignInit = yield* Effect.promise(() =>
          initializeOwnerAndProfile(store, { profile: "foreign" }, fixedNow),
        );
        if (foreignInit.kind !== "initialized") {
          throw new M55SeedError(
            1,
            `Failed to initialize foreign profile: ${JSON.stringify(foreignInit)}`,
          );
        }

        const authority = createAuthority(store, { now: fixedNow });
        const session = yield* Effect.promise(() =>
          authority.signIn(options.passphrase),
        );
        if (session.kind !== "issued") {
          throw new M55SeedError(
            1,
            `Failed to open seed authorization session: ${JSON.stringify(session)}`,
          );
        }
        const credential = session.issued.credential;

        const tasks: M55SeededTaskReceipt[] = [];
        for (const spec of M55_SEED_TASKS) {
          const appended = yield* Effect.promise(() =>
            authority.append({
              credential,
              profile: ProfileId.make(spec.profile_id),
              generation: 1,
              occurredAt: instant,
              includeOperationPosition: true,
              command: {
                kind: "CreateTask",
                id: TaskId.make(spec.id),
                title: spec.title,
                priority: spec.priority,
                ...(spec.energy === null ? {} : { energy: spec.energy }),
              },
            }),
          );
          if (appended.kind !== "Committed") {
            throw new M55SeedError(
              1,
              `Seed Append failed for ${spec.title} (${spec.id}): ${appended.kind}`,
            );
          }
          tasks.push({
            id: appended.task.id,
            profile_id: appended.task.profile_id,
            title: appended.task.title,
            priority: appended.task.priority,
            energy: appended.task.energy,
            version: appended.task.version,
            seq: appended.seq,
          });
        }

        const marker = store.readCut(() => null).marker;
        if (marker.generation !== 1 || marker.seq !== 8) {
          throw new M55SeedError(
            1,
            `Unexpected post-seed marker: generation=${marker.generation} seq=${marker.seq}`,
          );
        }

        const receipt: M55SeedReceipt = {
          fixture: "m55-dependencies",
          engine: options.engine ?? store.engine,
          database: store.databasePath,
          timestamp: instant,
          profiles: [...M55_SEED_PROFILES],
          tasks,
          last_seq: marker.seq,
          generation: "initial",
        };
        return receipt;
      }),
    ),
  );
}
