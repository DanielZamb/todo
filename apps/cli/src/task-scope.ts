import {
  HttpRefusal,
  httpFailureStatus,
  type ProfileScope,
  profileSnapshotFromBootstrap,
  type RequestOptions,
} from "@todo/client-core";
import {
  DependencyRejected,
  describeTaskConflict,
  InvalidTaskInput,
  NotFound,
  type ProfileSummary,
  PurgeRequiresDelete,
  PurgeStoppedBySnapshot,
  SearchTooBroadResponse,
  Task,
  TaskConflict,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { selectionFromConfig } from "./auth-recovery.ts";
import {
  type CommandHost,
  remoteName,
  selectedSession,
} from "./command-context.ts";
import { withWorkingCredential } from "./credential-use.ts";
import { asCliFailure, CliFailure, profileNotFound } from "./output.ts";
import { dueDay, renderTask, taskView } from "./task-output.ts";

export type TaskSettings = {
  readonly db: Option.Option<string>;
  readonly profile: string;
  readonly credentialProfile: Option.Option<string>;
  readonly remote?: Option.Option<string> | undefined;
};

export type DiscoveryScope = ReturnType<
  Awaited<
    ReturnType<ReturnType<CommandHost["local"]>["connect"]>
  >["client"]["setScope"]
>;

/** Resolves a `--profile` id or name against the credential's visible Profiles (`api.reads.profiles`). */
export async function resolveVisibleProfile(
  scope: DiscoveryScope,
  profileSelector: string,
  request: RequestOptions,
) {
  const requested = Task.fields.profile_id.make(profileSelector);
  const profiles = await scope.request(
    (api) => api.reads.profiles({ query: {} }),
    request,
  );
  const found =
    profiles.find(({ id }) => id === requested) ??
    profiles.find(({ name }) => name === profileSelector);
  return { requested, found };
}

export async function taskScope(host: CommandHost, cfg: TaskSettings) {
  const local = host.local(cfg);
  const selection = selectionFromConfig(cfg);
  const session = selectedSession(local.database, cfg);
  const stored = session.read();
  const { client } = await local.connect();
  const {
    credential,
    value: { requested, found },
  } = await withWorkingCredential(session, stored, selection, (credential) =>
    resolveVisibleProfile(
      client.setScope({ credential, profile: null }),
      cfg.profile,
      host.trace.request(),
    ),
  ).catch((error) => {
    client.signOut();
    throw asCliFailure(error, selection);
  });
  // The list turns a name into an id, and nothing more. A Profile the credential cannot list is
  // not refused here: the user's real operation goes to it as named, and the server decides (a
  // Token of another Profile gets 403 `profile_scope`, an absent Profile 404), and records the
  // refusal as candidate 15's store does. See `profileScopeRefusal` in output.ts.
  const profile: Pick<typeof ProfileSummary.Type, "id" | "name"> = found ?? {
    id: requested,
    name: cfg.profile,
  };
  const scope = client.setScope({ credential, profile: profile.id });
  return { client, scope, credential, profile };
}

/** Looks for the attached files only when they are on this computer. */
export const ownFiles = (cfg: Pick<TaskSettings, "remote">) =>
  remoteName(cfg) === undefined ? "inspect" : "record";

/** How long a Bootstrap may stop. A large one over a slow link may take longer than that as a whole. */
export const bootstrapSilenceMs = 15_000;

export async function bootstrap(
  host: CommandHost,
  scope: ProfileScope,
  request: RequestOptions = host.trace.request(),
) {
  const feed = scope.patches({
    ...request,
    requireBootstrap: true,
    silenceMs: bootstrapSilenceMs,
  });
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

export async function taskCut(
  host: CommandHost,
  scope: ProfileScope,
  request?: RequestOptions,
) {
  return profileSnapshotFromBootstrap(await bootstrap(host, scope, request));
}

export async function writeReceiptCut(host: CommandHost, scope: ProfileScope) {
  const signal = AbortSignal.timeout(1_000);
  let status: number | undefined;
  for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
    try {
      return await taskCut(host, scope, {
        ...host.trace.request(signal),
        freshConnection: true,
      });
    } catch (error) {
      status = httpFailureStatus(error) ?? status;
    }
  }
  const diagnostic = `enrichment_unavailable: recurrence and graph facts omitted (server ${status ?? "unavailable"})\n`;
  await Effect.runPromise(
    host.write(diagnostic, process.stderr, false).pipe(Effect.ignore),
  );
  return undefined;
}

export function withCurrent(
  exit: 2 | 4,
  code: string,
  message: string,
  task?: Task,
  cut?: Awaited<ReturnType<typeof taskCut>>,
  attachmentMode?: Parameters<typeof taskView>[2],
) {
  if (!task) return new CliFailure(exit, code, message);
  const latest = taskView(task, cut, attachmentMode);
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

export function taskNotFound(
  cfg: TaskSettings,
  profile: Pick<typeof ProfileSummary.Type, "id" | "name">,
  task_id: string,
) {
  const prefix = shellFlag(
    "--prefix",
    /^[a-fA-F0-9-]{1,36}$/u.test(task_id) ? task_id : "<hex-prefix>",
  );
  const credential = Option.getOrElse(cfg.credentialProfile, () => cfg.profile);
  const credentialFlag = shellFlag("--credential-profile", credential);
  const listCredential = credential === profile.id ? "" : ` ${credentialFlag}`;
  const remote = remoteName(cfg);
  // On a remote host the same words select the same credential again, also when it is a token of the whole host.
  const again =
    remote === undefined
      ? undefined
      : `${prefix} ${shellFlag("--profile", cfg.profile)}${Option.isSome(cfg.credentialProfile) ? ` ${credentialFlag}` : ""} ${shellFlag("--remote", remote)}`;
  const recovery = `Run todo list ${again ?? `${shellFlag("--profile", profile.id)} ${prefix}${listCredential}`} for this Profile, or todo lookup ${again ?? `${prefix} ${credentialFlag}`} across Profiles this credential can access. Mutations need the full Task id and an explicit Profile.`;
  return new CliFailure(
    3,
    "not_found",
    `Task not found in Profile ${profile.name} (${profile.id}). ${recovery}`,
    { profile: { id: profile.id, name: profile.name }, task_id, recovery },
  );
}

export async function taskFailure(
  host: CommandHost,
  cfg: TaskSettings,
  scope: ProfileScope,
  error: unknown,
  attachmentMode?: Parameters<typeof taskView>[2],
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
        await writeReceiptCut(host, scope),
        attachmentMode,
      );
    }
    if (error.status === 409)
      return withCurrent(
        4,
        "occ_conflict",
        "stale Version; read the Task and pass --expected-version",
      );
    const live = Schema.decodeUnknownOption(PurgeRequiresDelete)(error.body);
    if (Option.isSome(live))
      return withCurrent(
        2,
        "update_failed",
        live.value.message,
        live.value.latest,
        await writeReceiptCut(host, scope),
        attachmentMode,
      );
    const missing = Schema.decodeUnknownOption(NotFound)(error.body);
    if (Option.isSome(missing)) {
      const detail = missing.value.details;
      // The server names a Task only inside a Profile it found. A Task-level 404 without that detail
      // says the Profile itself is not there for this credential, which candidate 15 answers by name.
      if (!detail) return profileNotFound(remoteName(cfg));
      return taskNotFound(cfg, detail.profile, detail.task_id);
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
    // A Purge stopped by a stored Snapshot whose checksum fails. `InvalidTaskInput` decodes this body too, so it has to
    // come first. Candidate 15 prints `invalid_snapshot` with the message that names the Snapshot and no `details`: the
    // body's `details.snapshot_id` is for other callers, and this one maps on the code, never on the message text.
    const snapshot = Schema.decodeUnknownOption(PurgeStoppedBySnapshot)(
      error.body,
    );
    if (Option.isSome(snapshot))
      return new CliFailure(2, snapshot.value.code, snapshot.value.message);
    const invalid = Schema.decodeUnknownOption(InvalidTaskInput)(error.body);
    if (Option.isSome(invalid))
      return new CliFailure(2, "update_failed", invalid.value.message);
  }
  return asCliFailure(error, selectionFromConfig(cfg));
}

export async function scopedTask<A>(
  host: CommandHost,
  cfg: TaskSettings,
  run: (bound: Awaited<ReturnType<typeof taskScope>>) => Promise<A>,
  /** How a refusal that carries a Task lists its attachments (`sparse` for Purge). */
  attachmentMode?: Parameters<typeof taskView>[2],
) {
  const bound = await taskScope(host, cfg);
  try {
    return await run(bound);
  } catch (error) {
    throw await taskFailure(host, cfg, bound.scope, error, attachmentMode);
  } finally {
    bound.client.signOut();
  }
}
