import {
  ClientFailure,
  HttpRefusal,
  type RequestOptions,
  type TodoHttpApi,
} from "@todo/client-core";
import type {
  CredentialInfo as CredentialInfoSchema,
  IssuedCredential as IssuedCredentialSchema,
  TokenOptions as TokenOptionsSchema,
} from "@todo/contract";
import {
  type connectDesktop,
  rejectedCredential,
  sessionError,
} from "./connection.ts";
import type { AdminScopeStore } from "./session-diagnostics.ts";
import type { View } from "./session-types.ts";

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
  SignInMethod,
  View,
} from "./session-types.ts";
export { readHistory, visibleRecoveryFor } from "./session-types.ts";

export type CredentialInfo = (typeof CredentialInfoSchema)["Type"];
export type AccessScope = CredentialInfo["scope"];
export type IssuedCredential = (typeof IssuedCredentialSchema)["Type"];
export type TokenOptions = (typeof TokenOptionsSchema)["Type"];

export type TokenOpResult<T> =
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
export type TokenRequestScope = Pick<AdminScope, "request">;

export type TokenOpContext = {
  readonly view: View;
  readonly scope: TokenRequestScope | undefined;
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

export function classifyTokenFailure(
  error: unknown,
  signal?: AbortSignal,
): {
  readonly authRejected: boolean;
  readonly result: TokenOpResult<never>;
} {
  if (
    signal?.aborted ||
    (error instanceof ClientFailure && error.code === "cancelled") ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return { authRejected: false, result: { kind: "aborted" } };
  }
  if (error instanceof HttpRefusal) {
    const message = refusalMessage(error);
    if (error.status === 401) {
      // Owner token mutations return 401 "invalid_request" for bad inputs (duplicate name, past expiry, unknown profile/name).
      if (message === "invalid_request") {
        return {
          authRejected: false,
          result: { kind: "refused", status: 401, message },
        };
      }
      return { authRejected: true, result: { kind: "stale_scope" } };
    }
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
  if (rejectedCredential(error)) {
    return { authRejected: true, result: { kind: "stale_scope" } };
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

export async function runFencedTokenOp<T>(
  getContext: () => TokenOpContext,
  invoke: (scope: TokenRequestScope, options?: RequestOptions) => Promise<T>,
  {
    options,
    onCredentialRejected,
  }: {
    readonly options?: RequestOptions | undefined;
    readonly onCredentialRejected?: () => Promise<void> | void;
  } = {},
): Promise<TokenOpResult<T>> {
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
      message: "Offline (read only): reconnect to manage Access Tokens.",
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
    const classified = classifyTokenFailure(error, options?.signal);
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
    after.view.kind !== "profile" ||
    after.view.reconnecting ||
    after.view.signingOut
  ) {
    return { kind: "stale_scope" };
  }
  return { kind: "ok", value };
}

export const listTokensCall = (api: TodoHttpApi) =>
  api.credentials.listTokens();

export const issueTokenCall = (payload: TokenOptions) => (api: TodoHttpApi) =>
  api.credentials.issueToken({ payload });

export const revokeTokenCall = (name: string) => (api: TodoHttpApi) =>
  api.credentials.revokeToken({ params: { name } });

export function createTokenBridge(deps: {
  readonly getState: () => {
    readonly view: View;
    readonly connection: ReturnType<typeof connectDesktop> | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
  };
  readonly adminScope: AdminScopeStore;
  readonly onCredentialRejected: () => Promise<void> | void;
}) {
  function resolveScope() {
    const { connection, credential } = deps.getState();
    if (!connection || credential === undefined) {
      deps.adminScope.clear();
      return undefined;
    }
    return deps.adminScope.acquire(connection, credential);
  }

  function context(): TokenOpContext {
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
    listTokens(options?: RequestOptions) {
      return runFencedTokenOp(
        context,
        (scope, opts) => scope.request(listTokensCall, opts),
        { options, onCredentialRejected: deps.onCredentialRejected },
      );
    },
    issueToken(payload: TokenOptions, options?: RequestOptions) {
      return runFencedTokenOp(
        context,
        (scope, opts) => scope.request(issueTokenCall(payload), opts),
        { options, onCredentialRejected: deps.onCredentialRejected },
      );
    },
    revokeToken(name: string, options?: RequestOptions) {
      return runFencedTokenOp(
        context,
        (scope, opts) => scope.request(revokeTokenCall(name), opts),
        { options, onCredentialRejected: deps.onCredentialRejected },
      );
    },
  };
}
