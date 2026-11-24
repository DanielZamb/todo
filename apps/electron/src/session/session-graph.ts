import {
  ClientFailure,
  HttpRefusal,
  type RequestOptions,
  type SyncedProfileScope,
  type TodoHttpApi,
} from "@todo/client-core";
import type { GraphReport } from "@todo/contract";
import {
  type DesktopConnection,
  rejectedCredential,
  sessionError,
} from "./connection.ts";
import type { ProfileId, View } from "./session-types.ts";

export type TaskGraphTarget = Parameters<
  TodoHttpApi["tasks"]["graph"]
>[0]["params"]["task"];

export type TaskGraphContext = {
  readonly view: View;
  readonly scope: SyncedProfileScope | undefined;
  readonly connection: DesktopConnection | undefined;
  readonly accessVersion: number;
};

export type TaskGraphResult =
  | { readonly kind: "ok"; readonly report: GraphReport }
  | { readonly kind: "not_found"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "aborted" }
  | { readonly kind: "stale_scope" };

function refusalMessage(error: HttpRefusal): string {
  const body = error.body as { readonly message?: unknown } | null;
  if (typeof body?.message === "string" && body.message.length > 0) {
    return body.message;
  }
  return error.message;
}

/**
 * Reads `tasks.graph` over a fenced Profile scope, allowing read-only tokens
 * while guarding against scope, credential, profile, or abort races.
 */
export async function readFencedTaskGraph(
  getContext: () => TaskGraphContext,
  profile: ProfileId,
  task: TaskGraphTarget,
  {
    options,
    onCredentialRejected,
  }: {
    readonly options?: RequestOptions | undefined;
    readonly onCredentialRejected?: () => Promise<void> | void;
  } = {},
): Promise<TaskGraphResult> {
  if (options?.signal?.aborted) return { kind: "aborted" };
  const before = getContext();
  if (
    before.view.kind !== "profile" ||
    before.view.snapshot.profile_id !== profile ||
    before.view.reconnecting ||
    before.view.signingOut ||
    !before.scope ||
    before.scope.profile !== profile
  ) {
    return { kind: "stale_scope" };
  }

  let report: GraphReport;
  try {
    report = await before.scope.request(
      (api, currentProfile) =>
        api.tasks.graph({ params: { profile: currentProfile, task } }),
      options,
    );
  } catch (error) {
    if (
      options?.signal?.aborted ||
      (error instanceof ClientFailure && error.code === "cancelled") ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      return { kind: "aborted" };
    }
    const after = getContext();
    const sameAuthSession =
      after.accessVersion === before.accessVersion &&
      after.connection === before.connection &&
      !after.view.signingOut;
    if (rejectedCredential(error)) {
      if (sameAuthSession) await onCredentialRejected?.();
      return { kind: "stale_scope" };
    }
    const stillSameScope =
      sameAuthSession &&
      after.view.kind === "profile" &&
      after.view.snapshot.profile_id === profile &&
      !after.view.reconnecting &&
      after.scope === before.scope &&
      before.scope.commit(() => {});
    if (!stillSameScope) return { kind: "stale_scope" };
    if (error instanceof HttpRefusal) {
      if (error.status === 404) {
        return { kind: "not_found", message: refusalMessage(error) };
      }
      return { kind: "failed", message: refusalMessage(error) };
    }
    if (error instanceof ClientFailure) {
      if (error.code === "stale_scope") return { kind: "stale_scope" };
      return { kind: "failed", message: error.message };
    }
    return { kind: "failed", message: sessionError(error) };
  }

  if (options?.signal?.aborted) return { kind: "aborted" };
  const after = getContext();
  if (
    after.accessVersion !== before.accessVersion ||
    after.connection !== before.connection ||
    after.view.kind !== "profile" ||
    after.view.snapshot.profile_id !== profile ||
    after.view.reconnecting ||
    after.view.signingOut ||
    after.scope !== before.scope ||
    !before.scope.commit(() => {})
  ) {
    return { kind: "stale_scope" };
  }
  return { kind: "ok", report };
}

/** Creates the session bridge method for fenced `tasks.graph` reads. */
export function createTaskGraphReader(
  getContext: () => TaskGraphContext,
  onCredentialRejected: () => Promise<void> | void,
) {
  return function readTaskGraph(
    profile: ProfileId,
    task: TaskGraphTarget,
    options?: RequestOptions,
  ) {
    return readFencedTaskGraph(getContext, profile, task, {
      options,
      onCredentialRejected,
    });
  };
}
