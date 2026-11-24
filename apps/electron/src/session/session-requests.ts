import {
  ClientFailure,
  decodeConflictBody,
  HttpRefusal,
  type IntentOutcome,
  type ProfileSnapshot,
  type ProfileSync,
  type RequestOptions,
  type SyncedProfileScope,
  type TodoHttpApi,
} from "@todo/client-core";
import type { ShellInteraction } from "../shell/interaction.ts";
import {
  type connectDesktop,
  rejectedCredential,
  sessionError,
} from "./connection.ts";

export type ProfileId = ProfileSnapshot["profile_id"];
export type SessionTask = NonNullable<
  ReturnType<ProfileSnapshot["tasks"]["get"]>
>;
export type Profile = Pick<
  ProfileSnapshot["catalog"]["profile"],
  "id" | "name"
>;
export type SignInMethod = "passphrase" | "token";
export type CredentialProgress = "Signing in…" | "Signing out…";
export type Recovery = Extract<IntentOutcome, { kind: "unknown" }>;
export type HistoryTask = NonNullable<Recovery["recovery"]["task"]>;
export type RecoveryState = {
  readonly result: Recovery;
  readonly profile: ProfileId;
  readonly databaseIdentity: string | undefined;
};

export function visibleRecovery(
  recovery: RecoveryState | undefined,
  snapshot: ProfileSnapshot,
  databaseIdentity: string | undefined,
): Recovery | undefined {
  if (!recovery) return;
  return recovery.profile === snapshot.profile_id &&
    recovery.databaseIdentity !== undefined &&
    recovery.databaseIdentity === databaseIdentity
    ? recovery.result
    : ({
        ...recovery.result,
        recovery: { kind: "history" },
      } satisfies Recovery);
}

export function readHistory(
  scope: SyncedProfileScope,
  task: HistoryTask,
  options?: RequestOptions,
) {
  return scope.request(
    (api, profile) => api.reads.history({ params: { profile, task } }),
    options,
  );
}

export type HistoryStatus =
  | { kind: "loading" }
  | { kind: "loaded"; entries: Awaited<ReturnType<typeof readHistory>> }
  | { kind: "failed" };

export type History = HistoryStatus & { task: HistoryTask };

export type View = (
  | { kind: "starting" }
  | {
      kind: "signedOut";
      error?: string;
      busy?: CredentialProgress;
      clearRequired?: boolean;
    }
  | { kind: "unavailable"; error: string; canSignOut: boolean }
  | {
      kind: "choosing";
      profiles: readonly Profile[];
      loading?: boolean;
      error?: string;
    }
  | {
      kind: "profile";
      snapshot: ProfileSnapshot;
      profiles: readonly Profile[];
      recovery?: Recovery;
      history?: History;
      reconnecting: boolean;
      connectionError?: string;
      pending: ReturnType<ProfileSync["getPendingIntents"]>;
      canWrite: boolean;
    }
) & { signingOut?: boolean; signOutError?: string };

export type Receipt = { interaction: ShellInteraction; failed: boolean };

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
