import { HttpRefusal, type ProfileScope } from "@todo/client-core";
import {
  DependencyRejected,
  describeTaskConflict,
  InvalidTaskInput,
  NotFound,
  SearchTooBroadResponse,
  Task,
  TaskConflict,
} from "@todo/contract";
import { Option, Schema } from "effect";
import { type CommandHost, selectedSession } from "./command-context.ts";
import { asCliFailure, CliFailure } from "./output.ts";
import { dueDay, renderTask, taskView } from "./task-output.ts";

type Settings = {
  readonly db: Option.Option<string>;
  readonly profile: string;
  readonly credentialProfile: Option.Option<string>;
};

export async function taskScope(host: CommandHost, cfg: Settings) {
  const local = host.local(cfg);
  const credential = selectedSession(local.database, cfg).read();
  const { client } = await local.connect();
  const requested = Task.fields.profile_id.make(cfg.profile);
  const unscoped = client.setScope({ credential, profile: null });
  const profiles = await unscoped.request(
    (api) => api.reads.profiles({ query: {} }),
    host.trace.request(),
  );
  const profile =
    profiles.find(({ id }) => id === requested) ??
    profiles.find(({ name }) => name === cfg.profile);
  if (!profile)
    throw new CliFailure(
      3,
      "not_found",
      "Profile not found; run todo init --profile <name>",
    );
  const scope = client.setScope({ credential, profile: profile.id });
  return { client, scope, credential };
}

export async function bootstrap(host: CommandHost, scope: ProfileScope) {
  const feed = scope.patches(host.trace.request(AbortSignal.timeout(5_000)));
  try {
    const { value } = await feed.next();
    if (value?.kind === "bootstrap") return value;
    throw new CliFailure(
      1,
      "invalid_response",
      "The Todo server did not return a Profile Bootstrap.",
    );
  } finally {
    await feed.return();
  }
}

export async function taskCatalog(
  host: CommandHost,
  scope: ProfileScope,
  tasks: readonly Task[],
) {
  if (
    tasks.some(({ project_id, tags }) => project_id !== null || tags.length > 0)
  )
    return (await bootstrap(host, scope)).catalog;
}

export function withCurrent(
  exit: 2 | 4,
  code: string,
  message: string,
  task?: Task,
  catalog?: Awaited<ReturnType<typeof taskCatalog>>,
) {
  if (!task) return new CliFailure(exit, code, message);
  const latest = taskView(task, catalog);
  return new CliFailure(
    exit,
    code,
    message,
    { current_version: task.version, latest },
    (format) =>
      (format === "md" ? "\n## Latest Record\n\n" : "") +
      renderTask(latest, format, dueDay(task.due_at)),
  );
}

const shellFlag = (flag: string, value: string) =>
  `${flag}${value.startsWith("-") ? "=" : " "}${/^[a-zA-Z0-9_./:-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`}`;

export async function taskFailure(
  host: CommandHost,
  cfg: Settings,
  scope: ProfileScope,
  error: unknown,
) {
  if (error instanceof HttpRefusal) {
    const conflict = Schema.decodeUnknownOption(TaskConflict)(error.body);
    if (Option.isSome(conflict)) {
      const { latest } = conflict.value;
      return withCurrent(
        4,
        "occ_conflict",
        describeTaskConflict(conflict.value).message,
        latest,
        await taskCatalog(host, scope, [latest]),
      );
    }
    if (error.status === 409)
      return withCurrent(
        4,
        "occ_conflict",
        "stale Version; read the Task and pass --expected-version",
      );
    const missing = Schema.decodeUnknownOption(NotFound)(error.body);
    if (Option.isSome(missing)) {
      const detail = missing.value.details;
      if (!detail) return new CliFailure(3, "not_found", missing.value.message);
      const { profile, task_id } = detail;
      const prefix = shellFlag(
        "--prefix",
        /^[a-fA-F0-9-]{1,36}$/u.test(task_id) ? task_id : "<hex-prefix>",
      );
      const credential = Option.getOrElse(
        cfg.credentialProfile,
        () => cfg.profile,
      );
      const credentialFlag = shellFlag("--credential-profile", credential);
      const listCredential =
        credential === profile.id ? "" : ` ${credentialFlag}`;
      const recovery = `Run todo list ${shellFlag("--profile", profile.id)} ${prefix}${listCredential} for this Profile, or todo lookup ${prefix} ${credentialFlag} across Profiles this credential can access. Mutations need the full Task id and an explicit Profile.`;
      return new CliFailure(
        3,
        "not_found",
        `Task not found in Profile ${profile.name} (${profile.id}). ${recovery}`,
        { profile, task_id, recovery },
      );
    }
    const dependency = Schema.decodeUnknownOption(DependencyRejected)(
      error.body,
    );
    if (Option.isSome(dependency)) {
      const { code, details, message } = dependency.value;
      return new CliFailure(2, code, message, details);
    }
    const broad = Schema.decodeUnknownOption(SearchTooBroadResponse)(
      error.body,
    );
    if (Option.isSome(broad))
      return new CliFailure(2, broad.value.code, broad.value.message);
    const invalid = Schema.decodeUnknownOption(InvalidTaskInput)(error.body);
    if (Option.isSome(invalid))
      return new CliFailure(2, "update_failed", invalid.value.message);
  }
  return asCliFailure(error);
}

export async function scopedTask<A>(
  host: CommandHost,
  cfg: Settings,
  run: (bound: Awaited<ReturnType<typeof taskScope>>) => Promise<A>,
) {
  const bound = await taskScope(host, cfg);
  try {
    return await run(bound);
  } catch (error) {
    throw await taskFailure(host, cfg, bound.scope, error);
  } finally {
    bound.client.signOut();
  }
}
