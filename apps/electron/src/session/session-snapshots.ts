import {
  ClientFailure,
  HttpRefusal,
  type IntentOutcome,
  type ProfileSnapshot,
  type ProfileSync,
  type RequestOptions,
  type SyncedProfileScope,
  type TodoHttpApi,
} from "@todo/client-core";
import type {
  SnapshotList as SnapshotListSchema,
  SnapshotPruneReport as SnapshotPruneReportSchema,
  SnapshotRestoreReport as SnapshotRestoreReportSchema,
} from "@todo/contract";
import type { ShellInteraction } from "../shell/interaction.ts";
import {
  type connectDesktop,
  profilesCall,
  rejectedCredential,
  sessionError,
} from "./connection.ts";

export type SnapshotList = (typeof SnapshotListSchema)["Type"];
export type SnapshotPruneReport = (typeof SnapshotPruneReportSchema)["Type"];
export type SnapshotRestoreReport =
  (typeof SnapshotRestoreReportSchema)["Type"];

export type ProfileId = ProfileSnapshot["profile_id"];
export type Profile = Pick<
  ProfileSnapshot["catalog"]["profile"],
  "id" | "name"
>;
export type SignInMethod = "passphrase" | "token";
export type CredentialProgress = "Signing in…" | "Signing out…";
export type Recovery = Extract<IntentOutcome, { kind: "unknown" }>;
export type HistoryTask = NonNullable<Recovery["recovery"]["task"]>;

export type SnapshotIdParam = Parameters<
  TodoHttpApi["snapshots"]["show"]
>[0]["params"]["snapshot"];
export type SnapshotManifest = SnapshotList["snapshots"][number];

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

export function visibleRecoveryFor(
  recovery:
    | {
        readonly result: Recovery;
        readonly profile: ProfileId;
        readonly databaseIdentity: string | undefined;
      }
    | undefined,
  snapshot: ProfileSnapshot,
  databaseIdentity: string | undefined,
): Recovery | undefined {
  if (!recovery) return undefined;
  return recovery.profile === snapshot.profile_id &&
    recovery.databaseIdentity !== undefined &&
    recovery.databaseIdentity === databaseIdentity
    ? recovery.result
    : ({
        ...recovery.result,
        recovery: { kind: "history" },
      } satisfies Recovery);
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

export type SnapshotOpResult<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "not_found"; readonly message: string }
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
export type SnapshotRequestScope = Pick<AdminScope, "request">;

export type SnapshotOpContext = {
  readonly view: View;
  readonly scope: SnapshotRequestScope | undefined;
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

export function classifySnapshotFailure(
  error: unknown,
  signal?: AbortSignal,
): {
  readonly authRejected: boolean;
  readonly result: SnapshotOpResult<never>;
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

export async function runFencedSnapshotOp<T>(
  getContext: () => SnapshotOpContext,
  invoke: (scope: SnapshotRequestScope, options?: RequestOptions) => Promise<T>,
  {
    allowReset = false,
    options,
    onCredentialRejected,
    onLiveRestore,
  }: {
    readonly allowReset?: boolean;
    readonly options?: RequestOptions | undefined;
    readonly onCredentialRejected?: () => Promise<void> | void;
    readonly onLiveRestore?: (value: T) => Promise<void> | void;
  } = {},
): Promise<SnapshotOpResult<T>> {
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
      message: "Offline (read only): reconnect to manage Snapshots.",
    };
  }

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
    const classified = classifySnapshotFailure(error, options?.signal);
    if (classified.authRejected) {
      if (stillSameScope) await onCredentialRejected?.();
      return { kind: "stale_scope" };
    }
    if (classified.result.kind === "aborted") return { kind: "aborted" };
    if (!stillSameScope) return { kind: "stale_scope" };
    return classified.result;
  }

  const after = getContext();
  if (options?.signal?.aborted) return { kind: "aborted" };
  if (
    after.accessVersion !== before.accessVersion ||
    after.connection !== before.connection ||
    after.credential !== before.credential ||
    after.view.kind === "signedOut" ||
    after.view.signingOut
  ) {
    return { kind: "stale_scope" };
  }
  if (
    !allowReset &&
    (after.view.kind !== "profile" || after.view.reconnecting)
  ) {
    return { kind: "stale_scope" };
  }
  if (allowReset) {
    await onLiveRestore?.(value);
  }
  return { kind: "ok", value };
}

export const listSnapshotsCall = (api: TodoHttpApi) => api.snapshots.list();

export const createSnapshotCall = (reason: string) => (api: TodoHttpApi) =>
  api.snapshots.create({ payload: { reason } });

export const showSnapshotCall =
  (snapshot: SnapshotIdParam) => (api: TodoHttpApi) =>
    api.snapshots.show({ params: { snapshot } });

export const restoreSnapshotCall =
  (snapshot: SnapshotIdParam, dryRun: boolean) => (api: TodoHttpApi) =>
    api.snapshots.restore({
      params: { snapshot },
      payload: { dry_run: dryRun },
    });

export const pruneSnapshotsCall = (dryRun: boolean) => (api: TodoHttpApi) =>
  api.snapshots.prune({ payload: { dry_run: dryRun } });

export type AdminScopeState =
  | {
      readonly connection: ReturnType<typeof connectDesktop>;
      readonly credential: string;
      readonly scope: AdminScope;
    }
  | undefined;

export function createSnapshotBridge(deps: {
  readonly getState: () => {
    readonly view: View;
    readonly connection: ReturnType<typeof connectDesktop> | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
    readonly adminScope: AdminScopeState;
  };
  readonly setAdminScope: (next: AdminScopeState) => void;
  readonly onCredentialRejected: () => Promise<void> | void;
  readonly onProfilesUpdated: (profiles: readonly Profile[]) => void;
}) {
  function resolveScope() {
    const { connection, credential, adminScope } = deps.getState();
    if (!connection || credential === undefined) {
      deps.setAdminScope(undefined);
      return undefined;
    }
    if (
      adminScope?.connection === connection &&
      adminScope.credential === credential
    ) {
      return adminScope.scope;
    }
    const scope = connection.admin.setScope({ credential, profile: null });
    deps.setAdminScope({ connection, credential, scope });
    return scope;
  }

  function context(): SnapshotOpContext {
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
    listSnapshots(options?: RequestOptions) {
      return runFencedSnapshotOp(
        context,
        (scope, opts) => scope.request(listSnapshotsCall, opts),
        {
          options,
          onCredentialRejected: deps.onCredentialRejected,
        },
      );
    },
    createSnapshot(reason: string, options?: RequestOptions) {
      return runFencedSnapshotOp(
        context,
        (scope, opts) => scope.request(createSnapshotCall(reason), opts),
        {
          options,
          onCredentialRejected: deps.onCredentialRejected,
        },
      );
    },
    showSnapshot(snapshot: SnapshotIdParam, options?: RequestOptions) {
      return runFencedSnapshotOp(
        context,
        (scope, opts) => scope.request(showSnapshotCall(snapshot), opts),
        {
          options,
          onCredentialRejected: deps.onCredentialRejected,
        },
      );
    },
    restoreSnapshot(
      snapshot: SnapshotIdParam,
      dryRun: boolean,
      options?: RequestOptions,
    ) {
      const before = deps.getState();
      return runFencedSnapshotOp(
        context,
        (scope, opts) =>
          scope.request(restoreSnapshotCall(snapshot, dryRun), opts),
        {
          allowReset: !dryRun,
          options,
          onCredentialRejected: deps.onCredentialRejected,
          onLiveRestore: async () => {
            try {
              const scope = resolveScope();
              if (!scope) return;
              const updated = await scope.request(profilesCall, options);
              const after = deps.getState();
              if (
                options?.signal?.aborted ||
                after.connection !== before.connection ||
                after.credential !== before.credential ||
                after.accessVersion !== before.accessVersion
              ) {
                return;
              }
              deps.onProfilesUpdated(updated);
            } catch {
              // SSE reset bootstrap reconciles the view if directory refresh races.
            }
          },
        },
      );
    },
    pruneSnapshots(dryRun: boolean, options?: RequestOptions) {
      return runFencedSnapshotOp(
        context,
        (scope, opts) => scope.request(pruneSnapshotsCall(dryRun), opts),
        {
          options,
          onCredentialRejected: deps.onCredentialRejected,
        },
      );
    },
  };
}
