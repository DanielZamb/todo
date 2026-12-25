import { HttpRefusal, type ProfileScope } from "@todo/client-core";
import {
  BadRequest,
  InternalError,
  InvalidTaskInput,
  NotFound,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type AuthSelection, selectionFromConfig } from "./auth-recovery.ts";
import {
  type CommandHost,
  cliRoot,
  selectedSession,
} from "./command-context.ts";
import {
  asCliFailure,
  CliFailure,
  type Format,
  generatedAt,
  invalidArgs,
  printJson,
} from "./output.ts";
import { withGuide } from "./reference.ts";
import {
  SnapshotId,
  SnapshotListResponse,
  SnapshotPruneResponse,
  SnapshotResponse,
  SnapshotRestoreResponse,
} from "./snapshot-shape.ts";

const reasonMessage = "Snapshot reason must contain 1 to 500 characters";
const idMessage = "Snapshot ID must be a UUID from snapshot list";
const newerSchemaMessage =
  "Snapshot uses a newer schema; upgrade Todo before restoring";

type SnapshotSettings = Parameters<typeof selectedSession>[1] &
  Parameters<CommandHost["local"]>[0];
type OwnerScope = {
  readonly request: <A, E>(
    call: (
      api: Parameters<Parameters<ProfileScope["request"]>[0]>[0],
    ) => Effect.Effect<A, E>,
    options?: Parameters<ProfileScope["request"]>[1],
  ) => Promise<A>;
};

export function snapshotFailure(
  error: unknown,
  selection?: AuthSelection,
): CliFailure {
  if (error instanceof HttpRefusal) {
    const missing = Schema.decodeUnknownOption(NotFound)(error.body);
    if (Option.isSome(missing)) {
      return new CliFailure(3, "not_found", missing.value.message);
    }
    const invalid = Schema.decodeUnknownOption(InvalidTaskInput)(error.body);
    if (Option.isSome(invalid)) {
      const { message } = invalid.value;
      if (message === newerSchemaMessage) {
        return new CliFailure(2, "newer_schema", message);
      }
      if (message === reasonMessage || message === idMessage) {
        return new CliFailure(2, "invalid_args", message);
      }
      return new CliFailure(2, "invalid_snapshot", message);
    }
    const bad = Schema.decodeUnknownOption(BadRequest)(error.body);
    if (Option.isSome(bad)) {
      return invalidArgs(bad.value.message);
    }
    const internal = Schema.decodeUnknownOption(InternalError)(error.body);
    if (Option.isSome(internal)) {
      return new CliFailure(1, "runtime_error", internal.value.message);
    }
  }
  return asCliFailure(error, selection);
}

export function renderSnapshot<S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: S["Type"],
  format: Format,
): string {
  const body = printJson(schema, value);
  return format === "json" ? body : `# Snapshots\n\n${body}`;
}

async function withOwnerSnapshot<A>(
  host: CommandHost,
  cfg: SnapshotSettings,
  run: (scope: OwnerScope) => Promise<A>,
  validate?: () => void,
) {
  const local = host.local(cfg);
  const credential = selectedSession(local.database, cfg).read();
  validate?.();
  const { client } = await local.connect();
  try {
    const scope = client.setScope({ credential, profile: null });
    return await run(scope);
  } catch (error) {
    throw snapshotFailure(error, {
      ...selectionFromConfig(cfg),
      ownerOnly: true,
    });
  } finally {
    client.signOut();
  }
}

export function snapshotCommands(host: CommandHost) {
  const create = Command.make(
    "create",
    { reason: Flag.String("reason").pipe(Flag.withDefault("manual")) },
    ({ reason }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const snapshot = yield* Effect.tryPromise({
          try: () =>
            withOwnerSnapshot(
              host,
              cfg,
              (scope) =>
                scope.request(
                  (api) => api.snapshots.create({ payload: { reason } }),
                  host.trace.request(),
                ),
              () => {
                if (reason.length === 0 || reason.length > 1000) {
                  throw invalidArgs(reasonMessage);
                }
              },
            ),
          catch: asCliFailure,
        });
        yield* host.write(
          renderSnapshot(
            SnapshotResponse,
            { generated_at: generatedAt(), snapshot },
            cfg.format,
          ),
        );
      }),
  ).pipe(withGuide("snapshot create"));

  const list = Command.make("list", {}, () =>
    Effect.gen(function* () {
      const cfg = yield* cliRoot;
      const result = yield* Effect.tryPromise({
        try: () =>
          withOwnerSnapshot(host, cfg, (scope) =>
            scope.request((api) => api.snapshots.list(), host.trace.request()),
          ),
        catch: asCliFailure,
      });
      yield* host.write(
        renderSnapshot(
          SnapshotListResponse,
          { generated_at: generatedAt(), ...result },
          cfg.format,
        ),
      );
    }),
  ).pipe(withGuide("snapshot list"));

  const show = Command.make(
    "show",
    { id: Argument.String("snapshot-id") },
    ({ id }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        let snapshotId: typeof SnapshotId.Type | undefined;
        const snapshot = yield* Effect.tryPromise({
          try: () =>
            withOwnerSnapshot(
              host,
              cfg,
              (scope) => {
                const target = snapshotId ?? SnapshotId.make(id);
                return scope.request(
                  (api) => api.snapshots.show({ params: { snapshot: target } }),
                  host.trace.request(),
                );
              },
              () => {
                const parsed = Schema.decodeUnknownOption(SnapshotId)(id);
                if (Option.isNone(parsed)) throw invalidArgs(idMessage);
                snapshotId = parsed.value;
              },
            ),
          catch: asCliFailure,
        });
        yield* host.write(
          renderSnapshot(
            SnapshotResponse,
            { generated_at: generatedAt(), snapshot },
            cfg.format,
          ),
        );
      }),
  ).pipe(withGuide("snapshot show"));

  const restore = Command.make(
    "restore",
    {
      id: Argument.String("snapshot-id"),
      dryRun: booleanFlag("dry-run"),
    },
    ({ id, dryRun }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        let snapshotId: typeof SnapshotId.Type | undefined;
        const report = yield* Effect.tryPromise({
          try: () =>
            withOwnerSnapshot(
              host,
              cfg,
              (scope) => {
                const target = snapshotId ?? SnapshotId.make(id);
                return scope.request(
                  (api) =>
                    api.snapshots.restore({
                      params: { snapshot: target },
                      payload: { dry_run: dryRun },
                    }),
                  host.trace.request(),
                );
              },
              () => {
                const parsed = Schema.decodeUnknownOption(SnapshotId)(id);
                if (Option.isNone(parsed)) throw invalidArgs(idMessage);
                snapshotId = parsed.value;
              },
            ),
          catch: asCliFailure,
        });
        const { operation_position, ...restore } = report;
        const payload =
          cfg.format === "json"
            ? {
                generated_at: generatedAt(),
                restore,
                ...(operation_position && { operation_position }),
              }
            : { generated_at: generatedAt(), restore };
        yield* host.write(
          renderSnapshot(SnapshotRestoreResponse, payload, cfg.format),
        );
      }),
  ).pipe(withGuide("snapshot restore"));

  const prune = Command.make(
    "prune",
    { dryRun: booleanFlag("dry-run") },
    ({ dryRun }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const prune = yield* Effect.tryPromise({
          try: () =>
            withOwnerSnapshot(host, cfg, (scope) =>
              scope.request(
                (api) => api.snapshots.prune({ payload: { dry_run: dryRun } }),
                host.trace.request(),
              ),
            ),
          catch: asCliFailure,
        });
        yield* host.write(
          renderSnapshot(
            SnapshotPruneResponse,
            { generated_at: generatedAt(), prune },
            cfg.format,
          ),
        );
      }),
  ).pipe(withGuide("snapshot prune"));

  return Command.make("snapshot").pipe(
    Command.withSubcommands([create, list, show, restore, prune]),
    withGuide("snapshot"),
  );
}
