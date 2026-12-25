import {
  ClientFailure,
  decodeConflictBody,
  HttpRefusal,
  type RequestOptions,
  type SyncedProfileScope,
  type TodoHttpApi,
} from "@todo/client-core";
import {
  type connectDesktop,
  rejectedCredential,
  sessionError,
} from "./connection.ts";
import type { ProfileId, SessionTask, View } from "./session-types.ts";

export type {
  CredentialProgress,
  History,
  HistoryStatus,
  HistoryTask,
  Profile,
  ProfileId,
  Receipt,
  Recovery,
  RecoveryState,
  SessionTask,
  SignInMethod,
  View,
} from "./session-types.ts";
export { readHistory, visibleRecovery } from "./session-types.ts";

export type ProfileRequestResult<T> =
  | { readonly kind: "ok"; readonly value: T }
  | {
      readonly kind: "refused";
      readonly refusal: HttpRefusal;
      readonly reason: string;
      readonly current: SessionTask | null;
    }
  | { readonly kind: "offline"; readonly message: string }
  | { readonly kind: "aborted" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "stale_scope" };

export type ProfileRequestContext = {
  readonly view: View;
  readonly scope: SyncedProfileScope | undefined;
  readonly connection: ReturnType<typeof connectDesktop> | undefined;
  readonly accessVersion: number;
};

function refusalReason(
  error: HttpRefusal,
  current: SessionTask | null,
): string {
  if (error.status === 409) {
    return current === null
      ? "The Task conflicts with existing data."
      : "The Task Version is stale. Review the current Task before continuing.";
  }
  const body = error.body as { readonly message?: unknown } | null;
  if (typeof body?.message === "string" && body.message.length > 0) {
    return body.message;
  }
  return error.message;
}

export async function runFencedProfileRequest<T>(
  getContext: () => ProfileRequestContext,
  profile: ProfileId,
  call: (
    api: TodoHttpApi,
    profile: ProfileId,
  ) => Parameters<SyncedProfileScope["request"]>[0] extends (
    a: TodoHttpApi,
    p: ProfileId,
  ) => infer R
    ? R
    : never,
  {
    options,
    onCredentialRejected,
  }: {
    readonly options?: RequestOptions | undefined;
    readonly onCredentialRejected?: () => Promise<void> | void;
  } = {},
): Promise<ProfileRequestResult<T>> {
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
  if (!before.view.canWrite) {
    return {
      kind: "offline",
      message: "Offline (read only): reconnect to continue.",
    };
  }

  let value: T;
  try {
    value = (await before.scope.request(call, options)) as T;
  } catch (error) {
    // A change that was sent may be saved, whatever happened to this window in the meantime.
    if (
      error instanceof ClientFailure &&
      error.code === "write_outcome_unknown"
    )
      return { kind: "failed", message: error.message };
    if (
      options?.signal?.aborted ||
      (error instanceof ClientFailure && error.code === "cancelled") ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      return { kind: "aborted" };
    }
    const after = getContext();
    const stillSameScope =
      after.accessVersion === before.accessVersion &&
      after.connection === before.connection &&
      after.view.kind === "profile" &&
      after.view.snapshot.profile_id === profile &&
      !after.view.signingOut &&
      before.scope.commit(() => {});
    if (rejectedCredential(error)) {
      if (stillSameScope) await onCredentialRejected?.();
      return { kind: "stale_scope" };
    }
    if (!stillSameScope) return { kind: "stale_scope" };
    if (error instanceof HttpRefusal) {
      const conflict = decodeConflictBody(error.body);
      const current = conflict?.latest ?? null;
      return {
        kind: "refused",
        refusal: error,
        reason: refusalReason(error, current),
        current,
      };
    }
    if (error instanceof ClientFailure) {
      if (error.code === "server_required") {
        return { kind: "offline", message: error.message };
      }
      if (error.code === "stale_scope") {
        return { kind: "stale_scope" };
      }
      return { kind: "failed", message: error.message };
    }
    return { kind: "failed", message: sessionError(error) };
  }

  const after = getContext();
  if (options?.signal?.aborted) return { kind: "aborted" };
  if (
    after.accessVersion !== before.accessVersion ||
    after.connection !== before.connection ||
    after.view.kind !== "profile" ||
    after.view.snapshot.profile_id !== profile ||
    after.view.reconnecting ||
    after.view.signingOut ||
    !before.scope.commit(() => {})
  ) {
    return { kind: "stale_scope" };
  }
  return { kind: "ok", value };
}

export function createProfileRequestRunner(
  getContext: () => ProfileRequestContext,
  onCredentialRejected: () => Promise<void> | void,
) {
  return function runProfileRequest<T>(
    profile: ProfileId,
    call: Parameters<typeof runFencedProfileRequest<T>>[2],
    options?: RequestOptions,
  ) {
    return runFencedProfileRequest<T>(getContext, profile, call, {
      options,
      onCredentialRejected,
    });
  };
}
