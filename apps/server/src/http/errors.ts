import {
  exitStatus,
  Forbidden,
  InternalError,
  NotFound,
  type ProfileNotFound,
  Unauthorized,
} from "@todo/contract";
import { type Profile, TaskIdPrefix } from "@todo/domain";
import type { AuthRefusal } from "@todo/store";
import { Effect, Schema } from "effect";

export const storageFailure = () =>
  new InternalError({ message: "Storage operation failed" });
export const storage = <A>(run: () => A) =>
  Effect.try({ try: run, catch: storageFailure });

export function accessError({ detail }: AuthRefusal) {
  return detail === "owner_required" ||
    detail === "profile_scope" ||
    detail === "write_scope"
    ? new Forbidden({ message: detail })
    : new Unauthorized({ message: detail });
}

export function missingProfile() {
  return {
    ...exitStatus(3),
    generated_at: new Date().toISOString(),
    code: "not_found",
    message: "Profile not found; choose a Profile from GET /profiles",
  } satisfies typeof ProfileNotFound.Type;
}

const shellQuote = (value: string) =>
  /^[a-zA-Z0-9_./:-]+$/u.test(value)
    ? value
    : `'${value.replaceAll("'", "'\\''")}'`;

export function missingTask(
  taskId: string,
  profile?: Pick<Profile, "id" | "name">,
) {
  if (!profile) return new NotFound({ message: "Task not found" });
  const validPrefix = Schema.is(TaskIdPrefix)(taskId);
  const prefix = validPrefix ? taskId : "<hex-prefix>";
  const queryPrefix = validPrefix ? encodeURIComponent(taskId) : "<hex-prefix>";
  const flag = `--prefix${prefix.startsWith("-") ? "=" : " "}${shellQuote(prefix)}`;
  const profileFlag = `--profile${profile.id.startsWith("-") ? "=" : " "}${shellQuote(profile.id)}`;
  const http = `HTTP: GET /profiles/${encodeURIComponent(profile.id)}/tasks?prefix=${queryPrefix} or GET /tasks/lookup?prefix=${queryPrefix}.`;
  const recovery = `Run todo list ${profileFlag} ${flag} for this Profile, or todo lookup ${flag} across Profiles this credential can access. ${http} Mutations need the full Task id and an explicit Profile.`;
  return new NotFound({
    message: `Task not found in Profile ${profile.name} (${profile.id}). ${recovery}`,
    details: {
      profile: { id: profile.id, name: profile.name },
      task_id: taskId,
      recovery,
    },
  });
}
