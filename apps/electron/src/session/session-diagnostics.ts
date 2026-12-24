import {
  ClientFailure,
  HttpRefusal,
  type RequestOptions,
} from "@todo/client-core";
import type { AuthRejectionPage } from "@todo/contract";
import type { DiagnosticsSnapshot } from "@todo/profiler";
import {
  type DesktopConnection,
  rejectedCredential,
  sessionError,
} from "./connection.ts";

type AdminScope = ReturnType<DesktopConnection["admin"]["setScope"]>;

export type AdminScopeState = {
  readonly connection: DesktopConnection;
  readonly credential: string;
  readonly scope: AdminScope;
};

export type DiagnosticsAccess = {
  readonly accessVersion: number;
  readonly connection: DesktopConnection | undefined;
  readonly credential: string | undefined;
  readonly signingOut: boolean;
  readonly reconnecting: boolean;
};

type OwnerReadFailure =
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "unauthorized"; readonly message: string }
  | { readonly kind: "unavailable"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "stale" };

export type OwnerReadResult<A> =
  | { readonly kind: "ok"; readonly value: A }
  | OwnerReadFailure;

export type DiagnosticsReadResult =
  | { readonly kind: "ok"; readonly snapshot: DiagnosticsSnapshot }
  | OwnerReadFailure;

export function createAdminScopeStore() {
  let state: AdminScopeState | undefined;

  return {
    current: () => state,
    acquire(connection: DesktopConnection, credential: string): AdminScope {
      if (
        state &&
        state.connection === connection &&
        state.credential === credential
      )
        return state.scope;
      state?.connection.admin?.signOut?.();
      const scope = connection.admin.setScope({ credential, profile: null });
      state = { connection, credential, scope };
      return scope;
    },
    matches(
      connection: DesktopConnection,
      credential: string,
      scope: AdminScope,
    ) {
      return (
        state !== undefined &&
        state.connection === connection &&
        state.credential === credential &&
        state.scope === scope
      );
    },
    clear() {
      const previous = state;
      state = undefined;
      previous?.connection.admin?.signOut?.();
    },
  };
}

export type AdminScopeStore = ReturnType<typeof createAdminScopeStore>;

function diagnosticsErrorMessage(error: unknown) {
  if (error instanceof ClientFailure && error.code === "server_required")
    return "Could not reach the Todo server. Diagnostics is paused until connection returns.";
  return sessionError(error);
}

export async function selectReplacementProfile<
  P extends string,
  List extends readonly { readonly id: P }[],
>({
  connection,
  credential,
  previousProfile,
  signal,
  onCommitted,
}: {
  connection: DesktopConnection;
  credential: string;
  previousProfile: P;
  signal: AbortSignal;
  onCommitted: (updated: List, hasReplacement: boolean) => void;
}): Promise<P | null> {
  const directory = connection.authority.setScope({
    credential,
    profile: null,
  });
  const updated = (await directory.request(
    (api) => api.reads.profiles({ query: {} }),
    { signal },
  )) as unknown as List;
  signal.throwIfAborted();
  const replacement = updated.find(({ id }) => id !== previousProfile);
  directory.commit(() => onCommitted(updated, Boolean(replacement)));
  return replacement?.id ?? null;
}

export type DiagnosticsReaderContext = {
  readonly adminScope: AdminScopeStore;
  readonly readAccess: () => DiagnosticsAccess;
  readonly onRejectedCredential: () => Promise<void>;
};

export function createDiagnosticsReader(context: DiagnosticsReaderContext) {
  return (detail = false, options?: RequestOptions) =>
    readDesktopDiagnostics(context, detail, options);
}

export async function readDesktopDiagnostics(
  context: DiagnosticsReaderContext,
  detail = false,
  options?: RequestOptions,
): Promise<DiagnosticsReadResult> {
  const answer = await readAsOwner(
    context,
    (scope, opts) =>
      scope.request(
        (api) =>
          api.diagnostics.read({ query: detail ? { detail: "true" } : {} }),
        opts,
      ),
    options,
  );
  return answer.kind === "ok"
    ? { kind: "ok", snapshot: answer.value.body }
    : answer;
}

/** The refused sign-ins and access attempts the Diagnostics window lists (M9 c0fb11a1). */
export function createAuthRejectionsReader(context: DiagnosticsReaderContext) {
  return async (
    query: { readonly before?: number } = {},
    options?: RequestOptions,
  ): Promise<OwnerReadResult<AuthRejectionPage>> => {
    const answer = await readAsOwner(
      context,
      (scope, opts) =>
        scope.request((api) => api.diagnostics.authRejections({ query }), opts),
      options,
    );
    return answer.kind === "ok"
      ? { kind: "ok", value: answer.value.body }
      : answer;
  };
}

async function readAsOwner<A>(
  context: DiagnosticsReaderContext,
  call: (scope: AdminScope, options?: RequestOptions) => Promise<A>,
  options?: RequestOptions,
): Promise<OwnerReadResult<A>> {
  if (options?.signal?.aborted) return { kind: "stale" };
  const start = context.readAccess();
  if (start.signingOut)
    return {
      kind: "unavailable",
      message: "Diagnostics is paused while signing out.",
    };
  if (start.reconnecting)
    return {
      kind: "unavailable",
      message: "Diagnostics is paused while reconnecting.",
    };
  if (!start.connection || !start.credential)
    return {
      kind: "unavailable",
      message: "Diagnostics is unavailable while signed out.",
    };

  const version = start.accessVersion;
  const conn = start.connection;
  const cred = start.credential;
  const scope = context.adminScope.acquire(conn, cred);

  const isCurrent = () => {
    if (options?.signal?.aborted) return false;
    const now = context.readAccess();
    return (
      now.accessVersion === version &&
      now.connection === conn &&
      now.credential === cred &&
      !now.signingOut &&
      !now.reconnecting &&
      context.adminScope.matches(conn, cred, scope)
    );
  };

  try {
    const value = await call(scope, options);
    if (!isCurrent()) return { kind: "stale" };
    let committed = false;
    scope.commit(() => {
      committed = true;
    });
    if (!committed) return { kind: "stale" };
    return { kind: "ok", value };
  } catch (error) {
    if (!isCurrent()) return { kind: "stale" };
    if (rejectedCredential(error)) {
      await context.onRejectedCredential();
      return { kind: "unauthorized", message: sessionError(error) };
    }
    if (error instanceof HttpRefusal && error.status === 403)
      return {
        kind: "forbidden",
        message: "Diagnostics requires an Owner session.",
      };
    return { kind: "error", message: diagnosticsErrorMessage(error) };
  }
}
