import {
  ClientFailure,
  HttpRefusal,
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
  type RequestOptions,
  type TodoHttpApi,
} from "@todo/client-core";
import type {
  LookupMatches as LookupMatchesSchema,
  ProfileDeletionReport as ProfileDeletionReportSchema,
  ProfileSummary as ProfileSummarySchema,
} from "@todo/contract";
import {
  type connectDesktop,
  profilesCall,
  profilesDirectoryCall,
  rejectedCredential,
  sessionError,
} from "./connection.ts";
import type { AdminScopeStore } from "./session-diagnostics.ts";
import type { Profile, ProfileId, View } from "./session-types.ts";

export type {
  AdminScopeState,
  AdminScopeStore,
} from "./session-diagnostics.ts";
export type {
  CredentialProgress,
  History,
  HistoryStatus,
  HistoryTask,
  Profile,
  ProfileId,
  Receipt,
  Recovery,
  RecoveryRecord,
  SignInMethod,
  View,
} from "./session-types.ts";
export { readHistory, visibleRecoveryFor } from "./session-types.ts";

export type LookupMatches = (typeof LookupMatchesSchema)["Type"];
export type LookupMatch = LookupMatches[number];
export type ProfileDeletionReport =
  (typeof ProfileDeletionReportSchema)["Type"];
export type ProfileDirectoryEntry = (typeof ProfileSummarySchema)["Type"];

export type LookupPrefixParam = Parameters<
  TodoHttpApi["reads"]["lookup"]
>[0]["query"]["prefix"];
export type DeleteProfilePayload = Parameters<
  TodoHttpApi["reads"]["deleteProfile"]
>[0]["payload"];

export type ProfileDeleteRefusalCode =
  | "last_profile"
  | "profile_not_empty"
  | "has_tasks"
  | "cannot_delete_default"
  | "invalid_snapshot";

export type ProfileOpResult<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "not_found"; readonly message: string }
  | {
      readonly kind: "delete_refused";
      readonly code: ProfileDeleteRefusalCode;
      readonly message: string;
      readonly visibleTaskCount: number;
    }
  | {
      readonly kind: "refused";
      readonly status: number;
      readonly message: string;
    }
  | { readonly kind: "offline"; readonly message: string }
  | { readonly kind: "stale_scope" }
  | { readonly kind: "aborted" }
  | { readonly kind: "failed"; readonly message: string };

export type AdminScope = ReturnType<
  ReturnType<typeof connectDesktop>["admin"]["setScope"]
>;
export type ProfileRequestScope = Pick<AdminScope, "request">;

export type ProfileOpContext = {
  readonly view: View;
  readonly scope: ProfileRequestScope | undefined;
  readonly credential: string | undefined;
  readonly connection: unknown;
  readonly accessVersion: number;
};

function refusalMessage(error: HttpRefusal): string {
  const body = error.body;
  if (
    typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof (body as { readonly message?: unknown }).message === "string"
  ) {
    return (body as { readonly message: string }).message;
  }
  return error.message;
}

const deleteRefusalCodes = new Set<ProfileDeleteRefusalCode>([
  "last_profile",
  "profile_not_empty",
  "has_tasks",
  "cannot_delete_default",
  "invalid_snapshot",
]);

function decodeProfileDeleteRefusal(
  body: unknown,
  fallbackMessage: string,
): Extract<ProfileOpResult<never>, { readonly kind: "delete_refused" }> | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as {
    readonly code?: unknown;
    readonly message?: unknown;
    readonly details?: { readonly visible_task_count?: unknown } | undefined;
  };
  if (
    typeof record.code === "string" &&
    deleteRefusalCodes.has(record.code as ProfileDeleteRefusalCode)
  ) {
    const visibleTaskCount =
      typeof record.details?.visible_task_count === "number"
        ? record.details.visible_task_count
        : 0;
    return {
      kind: "delete_refused",
      code: record.code as ProfileDeleteRefusalCode,
      message:
        typeof record.message === "string" ? record.message : fallbackMessage,
      visibleTaskCount,
    };
  }
  return null;
}

export function classifyProfileFailure(
  error: unknown,
  signal?: AbortSignal,
): {
  readonly authRejected: boolean;
  readonly result: ProfileOpResult<never>;
} {
  if (
    signal?.aborted ||
    (error instanceof ClientFailure && error.code === "cancelled") ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return { authRejected: false, result: { kind: "aborted" } };
  }
  if (rejectedCredential(error)) {
    return { authRejected: true, result: { kind: "stale_scope" } };
  }
  if (error instanceof HttpRefusal) {
    const message = refusalMessage(error);
    if (error.status === 403) {
      return { authRejected: false, result: { kind: "forbidden", message } };
    }
    if (error.status === 404) {
      return { authRejected: false, result: { kind: "not_found", message } };
    }
    if (error.status === 422) {
      const decoded = decodeProfileDeleteRefusal(error.body, message);
      if (decoded) return { authRejected: false, result: decoded };
    }
    return {
      authRejected: false,
      result: { kind: "refused", status: error.status, message },
    };
  }
  if (error instanceof ClientFailure) {
    if (error.code === "server_required") {
      return {
        authRejected: false,
        result: { kind: "offline", message: error.message },
      };
    }
    if (error.code === "stale_scope") {
      return { authRejected: false, result: { kind: "stale_scope" } };
    }
    if (error.code === "invalid_args") {
      return {
        authRejected: false,
        result: { kind: "refused", status: 400, message: error.message },
      };
    }
    return {
      authRejected: false,
      result: { kind: "failed", message: error.message },
    };
  }
  return {
    authRejected: false,
    result: { kind: "failed", message: sessionError(error) },
  };
}

export async function runFencedProfileOp<T>(
  getContext: () => ProfileOpContext,
  invoke: (scope: ProfileRequestScope, options?: RequestOptions) => Promise<T>,
  {
    allowProfileTransition = false,
    options,
    onCredentialRejected,
    onSuccess,
  }: {
    readonly allowProfileTransition?: boolean;
    readonly options?: RequestOptions | undefined;
    readonly onCredentialRejected?: () => Promise<void> | void;
    readonly onSuccess?: (
      value: T,
      scope: ProfileRequestScope,
      isCurrent: () => boolean,
    ) => Promise<void> | void;
  } = {},
): Promise<ProfileOpResult<T>> {
  if (options?.signal?.aborted) return { kind: "aborted" };
  const before = getContext();
  if (
    before.view.kind !== "profile" ||
    before.view.reconnecting ||
    before.view.signingOut ||
    before.credential === undefined ||
    !before.scope
  ) {
    return { kind: "stale_scope" };
  }
  if (!before.view.canWrite) {
    return {
      kind: "offline",
      message: "Offline (read only): reconnect to manage Profiles.",
    };
  }

  const isCurrent = () => {
    if (options?.signal?.aborted) return false;
    const now = getContext();
    return (
      now.accessVersion === before.accessVersion &&
      now.connection === before.connection &&
      now.credential === before.credential &&
      now.view.kind !== "signedOut" &&
      !now.view.signingOut
    );
  };

  let value: T;
  try {
    value = await invoke(before.scope, options);
  } catch (error) {
    const after = getContext();
    const stillSameScope =
      after.accessVersion === before.accessVersion &&
      after.connection === before.connection &&
      after.credential === before.credential &&
      after.view.kind !== "signedOut" &&
      !after.view.signingOut;
    const classified = classifyProfileFailure(error, options?.signal);
    if (classified.authRejected) {
      if (stillSameScope) await onCredentialRejected?.();
      return { kind: "stale_scope" };
    }
    if (classified.result.kind === "aborted") return { kind: "aborted" };
    if (!stillSameScope) return { kind: "stale_scope" };
    return classified.result;
  }

  if (options?.signal?.aborted) return { kind: "aborted" };
  if (!isCurrent()) {
    return { kind: "stale_scope" };
  }
  const after = getContext();
  if (
    !allowProfileTransition &&
    (after.view.kind !== "profile" || after.view.reconnecting)
  ) {
    return { kind: "stale_scope" };
  }
  if (onSuccess) {
    await onSuccess(value, before.scope, isCurrent);
  }
  return { kind: "ok", value };
}

export const lookupTasksCall = (prefix: string) => (api: TodoHttpApi) =>
  api.reads.lookup({ query: { prefix: prefix as LookupPrefixParam } });

export const deleteProfileCall =
  (profile: ProfileId, payload: DeleteProfilePayload) => (api: TodoHttpApi) =>
    api.reads.deleteProfile({ params: { profile }, payload });

export function createProfileBridge(deps: {
  readonly getState: () => {
    readonly view: View;
    readonly connection: ReturnType<typeof connectDesktop> | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
  };
  readonly adminScope: AdminScopeStore;
  readonly onCredentialRejected: () => Promise<void> | void;
  readonly setProfiles: (profiles: readonly Profile[]) => void;
  readonly selectProfile: (profile: ProfileId) => void;
  readonly clearActiveProfile: () => void;
  readonly publishView: (next: View) => void;
  readonly onProfileDeleted?: (profileId: ProfileId) => void;
}) {
  function applyProfilesUpdate(
    updated: readonly Profile[],
    deletedId?: ProfileId,
  ) {
    deps.setProfiles(updated);
    if (deletedId !== undefined) deps.onProfileDeleted?.(deletedId);
    const currentView = deps.getState().view;
    if (
      deletedId !== undefined &&
      currentView.kind === "profile" &&
      currentView.snapshot.profile_id === deletedId
    ) {
      const replacement = updated[0]?.id;
      if (replacement) {
        deps.selectProfile(replacement);
        return;
      }
      deps.clearActiveProfile();
      deps.publishView({ kind: "choosing", profiles: updated });
      return;
    }
    if (currentView.kind === "profile" || currentView.kind === "choosing") {
      deps.publishView({ ...currentView, profiles: updated });
    }
  }
  function resolveScope() {
    const { connection, credential } = deps.getState();
    if (!connection || credential === undefined) {
      deps.adminScope.clear();
      return undefined;
    }
    return deps.adminScope.acquire(connection, credential);
  }

  function context(): ProfileOpContext {
    const { view, connection, credential, accessVersion } = deps.getState();
    return {
      view,
      scope: resolveScope(),
      credential,
      connection,
      accessVersion,
    };
  }

  return {
    lookupTasks(prefix: string, options?: RequestOptions) {
      return runFencedProfileOp(
        context,
        (scope, opts) => scope.request(lookupTasksCall(prefix), opts),
        { options, onCredentialRejected: deps.onCredentialRejected },
      );
    },
    previewDeleteProfile(
      profile: ProfileId,
      withTasks: boolean,
      options?: RequestOptions,
    ) {
      return runFencedProfileOp(
        context,
        (scope, opts) =>
          scope.request(
            deleteProfileCall(profile, {
              with_tasks: withTasks,
              dry_run: true,
            }),
            opts,
          ),
        { options, onCredentialRejected: deps.onCredentialRejected },
      );
    },
    deleteProfile(
      profile: ProfileId,
      withTasks: boolean,
      options?: RequestOptions,
    ) {
      return runFencedProfileOp(
        context,
        (scope, opts) =>
          scope.request(
            deleteProfileCall(profile, {
              with_tasks: withTasks,
              dry_run: false,
            }),
            opts,
          ),
        {
          allowProfileTransition: true,
          options,
          onCredentialRejected: deps.onCredentialRejected,
          onSuccess: async (_report, scope, isCurrent) => {
            try {
              const updated = await scope.request(profilesCall);
              if (!isCurrent()) return;
              applyProfilesUpdate(updated, profile);
            } catch {
              if (!isCurrent()) return;
              const currentView = deps.getState().view;
              const currentProfiles =
                currentView.kind === "profile" ||
                currentView.kind === "choosing"
                  ? currentView.profiles
                  : [];
              applyProfilesUpdate(
                currentProfiles.filter((item) => item.id !== profile),
                profile,
              );
            }
          },
        },
      );
    },
    refreshProfiles(options?: RequestOptions) {
      return runFencedProfileOp(
        context,
        (scope, opts) => scope.request(profilesCall, opts),
        {
          options,
          onCredentialRejected: deps.onCredentialRejected,
          onSuccess: (updated) => {
            applyProfilesUpdate(updated);
          },
        },
      );
    },
    listProfilesDirectory(options?: RequestOptions) {
      return runFencedProfileOp(
        context,
        (scope, opts) => scope.request(profilesDirectoryCall, opts),
        {
          options,
          onCredentialRejected: deps.onCredentialRejected,
        },
      );
    },
    readProfileBootstrap(
      profile: ProfileId,
      options?: RequestOptions,
    ): Promise<ProfileOpResult<ProfileSnapshot>> {
      return runFencedProfileOp(
        context,
        async (_adminScope, opts) => {
          const { connection, credential } = deps.getState();
          if (
            !connection ||
            credential === undefined ||
            typeof connection.openBootstrapClient !== "function"
          ) {
            throw new Error("Bootstrap client unavailable.");
          }
          const stop = new AbortController();
          const onOuterAbort = () => stop.abort();
          opts?.signal?.addEventListener("abort", onOuterAbort, { once: true });
          const client = connection.openBootstrapClient();
          let captured: ProfileSnapshot | undefined;
          try {
            const scope = client.setScope({ credential, profile });
            try {
              for await (const event of scope.patches({
                ...opts,
                signal: stop.signal,
              })) {
                if (event.kind === "bootstrap") {
                  captured = profileSnapshotFromBootstrap(event);
                  stop.abort();
                  break;
                }
              }
            } catch (error) {
              if (!captured) throw error;
            }
            if (!captured) {
              throw new Error(
                "The Profile stream ended before sending a Bootstrap snapshot.",
              );
            }
            return captured;
          } finally {
            opts?.signal?.removeEventListener("abort", onOuterAbort);
            stop.abort();
            client.signOut();
          }
        },
        {
          options,
          onCredentialRejected: deps.onCredentialRejected,
        },
      );
    },
  };
}
