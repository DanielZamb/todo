import { HttpRefusal } from "@todo/client-core";
import { ProfileDeleteError, ProfileNotFound, Task } from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type AuthSelection, selectionFromConfig } from "./auth-recovery.ts";
import { clearActiveProfile, writeActiveProfile } from "./cli-state.ts";
import {
  type CommandHost,
  cliRoot,
  remoteName,
  selectedSession,
} from "./command-context.ts";
import { withWorkingCredential } from "./credential-use.ts";
import {
  asCliFailure,
  CliFailure,
  generatedAt,
  invalidArgs,
  printJson,
} from "./output.ts";
import { profileCreateCommand } from "./profile-create.ts";
import {
  LookupQuery15,
  LookupResponse15,
  lookupOutput,
  ProfileDeletionReport15,
  ProfileListResponse15,
  ProfileUseResponse,
  profileDeleteOutput,
  profileListOutput,
  profileUseOutput,
} from "./profile-shape.ts";
import { withGuide } from "./reference.ts";
import type { DiscoveryScope, TaskSettings } from "./task-scope.ts";

async function openDiscoveryScope(host: CommandHost, cfg: TaskSettings) {
  const local = host.local(cfg);
  const credential = selectedSession(local.database, cfg).read();
  const { client } = await local.connect();
  return client.setScope({ credential, profile: null });
}

/** Reads what a credential can see. An Access Token may do that too. */
async function discover<A>(
  host: CommandHost,
  cfg: TaskSettings,
  read: (scope: DiscoveryScope) => Promise<A>,
) {
  const local = host.local(cfg);
  const session = selectedSession(local.database, cfg);
  const stored = session.read();
  const { client } = await local.connect();
  const { value } = await withWorkingCredential(
    session,
    stored,
    selectionFromConfig(cfg),
    (credential) => read(client.setScope({ credential, profile: null })),
  );
  return value;
}

export function profileDeleteFailure(
  error: unknown,
  selection?: AuthSelection,
) {
  if (error instanceof HttpRefusal) {
    const refused = Schema.decodeUnknownOption(ProfileDeleteError)(error.body);
    if (Option.isSome(refused))
      return new CliFailure(2, refused.value.code, refused.value.message, {
        visible_task_count: refused.value.details.visible_task_count,
      });
    const missing = Schema.decodeUnknownOption(ProfileNotFound)(error.body);
    if (Option.isSome(missing))
      return new CliFailure(3, missing.value.code, missing.value.message);
  }
  return asCliFailure(error, selection);
}

/** `profile` (`profile list`, `profile use`, `profile delete`) and `lookup` commands (`d9a9ef9a:apps/cli/src/main.ts:2327-2439`). */
export function profileCommands(host: CommandHost, directory?: string) {
  const list = Command.make(
    "list",
    { projects: booleanFlag("projects") },
    ({ projects }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const selection = selectionFromConfig(cfg);
        const profiles = yield* Effect.tryPromise({
          try: () =>
            discover(host, cfg, (scope) =>
              scope.request(
                (api) =>
                  api.reads.profiles({
                    query: projects ? { include_projects: "true" } : {},
                  }),
                host.trace.request(),
              ),
            ),
          catch: (error) => asCliFailure(error, selection),
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(ProfileListResponse15, {
                generated_at: generatedAt(),
                profiles,
              })
            : profileListOutput(profiles, projects),
        );
      }),
  ).pipe(withGuide("profile list"));

  const remove = Command.make(
    "delete",
    {
      name: Argument.String("name"),
      withTasks: booleanFlag("with-tasks"),
      dryRun: booleanFlag("dry-run"),
    },
    ({ name, withTasks, dryRun }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const report = yield* Effect.tryPromise({
          try: async () => {
            const scope = await openDiscoveryScope(host, cfg);
            const profiles = await scope.request(
              (api) => api.reads.profiles({ query: {} }),
              host.trace.request(),
            );
            const found =
              profiles.find(({ id }) => id === name) ??
              profiles.find(({ name: label }) => label === name);
            if (!found && name.length === 0)
              throw new CliFailure(
                3,
                "not_found",
                "Profile not found; run todo profile list",
              );
            const target = Task.fields.profile_id.make(found?.id ?? name);
            return scope.request(
              (api) =>
                api.reads.deleteProfile({
                  params: { profile: target },
                  payload: { with_tasks: withTasks, dry_run: dryRun },
                }),
              host.trace.request(),
            );
          },
          catch: (error) =>
            profileDeleteFailure(error, selectionFromConfig(cfg)),
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(ProfileDeletionReport15, {
                ...(!dryRun && report.operation_position
                  ? { operation_position: report.operation_position }
                  : {}),
                generated_at: report.generated_at,
                profile: report.profile,
                dry_run: report.dry_run,
                tasks_affected: report.tasks_affected,
                sessions_revoked: report.sessions_revoked,
                access_tokens_revoked: report.access_tokens_revoked,
              })
            : profileDeleteOutput(report, dryRun),
        );
      }),
  ).pipe(withGuide("profile delete"));

  const use = Command.make(
    "use",
    {
      name: Argument.String("name").pipe(Argument.optional),
      clear: booleanFlag("clear"),
    },
    ({ name, clear }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const targetName = Option.getOrUndefined(name);
        if (targetName !== undefined && clear) {
          return yield* Effect.fail(
            invalidArgs("Pass either <name> or --clear, not both."),
          );
        }
        if (targetName === undefined && !clear) {
          return yield* Effect.fail(
            invalidArgs("Pass a Profile <name> or --clear."),
          );
        }
        const configDir = directory ?? host.directory;
        if (!configDir) {
          return yield* Effect.fail(
            invalidArgs("CLI configuration directory is unavailable."),
          );
        }
        const generated = host.now
          ? new Date(host.now()).toISOString()
          : generatedAt();
        const payload = yield* Effect.try({
          try: () =>
            clear || targetName === undefined
              ? (() => {
                  clearActiveProfile(configDir);
                  return {
                    generated_at: generated,
                    active_profile: null,
                    effective_profile: "default",
                    cleared: true,
                  };
                })()
              : (() => {
                  const state = writeActiveProfile(configDir, targetName);
                  return {
                    generated_at: generated,
                    active_profile: state.active_profile,
                    effective_profile: state.active_profile ?? "default",
                    cleared: false,
                  };
                })(),
          catch: (error) => asCliFailure(error),
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(ProfileUseResponse, payload)
            : profileUseOutput(payload),
        );
      }),
  ).pipe(withGuide("profile use"));

  const profile = Command.make("profile").pipe(
    Command.withSubcommands([list, profileCreateCommand(host), use, remove]),
    withGuide("profile"),
  );

  const lookup = Command.make(
    "lookup",
    { prefix: Flag.String("prefix") },
    ({ prefix }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const query = Schema.decodeUnknownOption(LookupQuery15)({ prefix });
        if (Option.isNone(query))
          return yield* Effect.fail(
            invalidArgs("--prefix must contain 1 to 36 hex digits or hyphens"),
          );
        const matches = yield* Effect.tryPromise({
          try: () =>
            discover(host, cfg, (scope) =>
              scope.request(
                (api) => api.reads.lookup({ query: query.value }),
                host.trace.request(),
              ),
            ),
          catch: (error) => asCliFailure(error, selectionFromConfig(cfg)),
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(LookupResponse15, {
                generated_at: generatedAt(),
                prefix: query.value.prefix,
                matches,
              })
            : lookupOutput(
                matches,
                cfg.format,
                selectedSession(
                  host.local(cfg).database,
                  cfg,
                ).credentialProfile(),
                remoteName(cfg),
              ),
        );
      }),
  ).pipe(withGuide("lookup"));

  return [profile, lookup] as const;
}
