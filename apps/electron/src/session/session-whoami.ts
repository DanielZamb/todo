import {
  ClientFailure,
  HttpRefusal,
  type RequestOptions,
  type TodoHttpApi,
} from "@todo/client-core";
import type { CredentialInfo as CredentialInfoSchema } from "@todo/contract";
import {
  type connectDesktop,
  rejectedCredential,
  sessionError,
} from "./connection.ts";
import type { AdminScopeStore } from "./session-diagnostics.ts";
import type { AdminScope } from "./session-tokens.ts";
import type { View } from "./session-types.ts";

export type CredentialInfo = (typeof CredentialInfoSchema)["Type"];

export type WhoamiResult =
  | { readonly kind: "ok"; readonly credential: CredentialInfo }
  | { readonly kind: "offline"; readonly message: string }
  | {
      readonly kind: "refused";
      readonly status: number;
      readonly message: string;
    }
  | { readonly kind: "stale_scope" }
  | { readonly kind: "aborted" }
  | { readonly kind: "failed"; readonly message: string };

export type WhoamiScope = Pick<AdminScope, "request" | "commit">;

export type WhoamiContext = {
  readonly view: View;
  readonly scope: WhoamiScope | undefined;
  readonly credential: string | undefined;
  readonly connection: ReturnType<typeof connectDesktop> | undefined;
  readonly accessVersion: number;
  readonly matchesScope: (
    connection: ReturnType<typeof connectDesktop>,
    credential: string,
    scope: WhoamiScope,
  ) => boolean;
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

export function classifyWhoamiFailure(
  error: unknown,
  signal?: AbortSignal,
): {
  readonly authRejected: boolean;
  readonly result: Exclude<WhoamiResult, { readonly kind: "ok" }>;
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
      return { authRejected: true, result: { kind: "stale_scope" } };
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

export const whoamiCall = (api: TodoHttpApi) => api.credentials.whoami();

export async function runFencedWhoami(
  getContext: () => WhoamiContext,
  invoke: (
    scope: WhoamiScope,
    options?: RequestOptions,
  ) => Promise<CredentialInfo>,
  {
    options,
    onCredentialRejected,
  }: {
    readonly options?: RequestOptions | undefined;
    readonly onCredentialRejected?: () => Promise<void> | void;
  } = {},
): Promise<WhoamiResult> {
  if (options?.signal?.aborted) return { kind: "aborted" };
  const before = getContext();
  if (
    before.view.kind !== "profile" ||
    before.view.reconnecting ||
    before.view.signingOut ||
    !before.connection ||
    before.credential === undefined ||
    !before.scope
  ) {
    return { kind: "stale_scope" };
  }
  if (before.view.connectionError || !before.view.canWrite) {
    return {
      kind: "offline",
      message: "Offline: reconnect to inspect session and credential status.",
    };
  }

  let info: CredentialInfo;
  try {
    info = await invoke(before.scope, options);
  } catch (error) {
    const after = getContext();
    const stillSameScope =
      after.accessVersion === before.accessVersion &&
      after.connection === before.connection &&
      after.credential === before.credential &&
      after.view.kind !== "signedOut" &&
      !after.view.signingOut;
    const classified = classifyWhoamiFailure(error, options?.signal);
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
    after.view.signingOut ||
    !after.matchesScope(before.connection, before.credential, before.scope)
  ) {
    return { kind: "stale_scope" };
  }
  let committed = false;
  before.scope.commit(() => {
    committed = true;
  });
  if (!committed) return { kind: "stale_scope" };
  return { kind: "ok", credential: info };
}

export function createWhoamiBridge(deps: {
  readonly getState: () => {
    readonly view: View;
    readonly connection: ReturnType<typeof connectDesktop> | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
  };
  readonly adminScope: AdminScopeStore;
  readonly onCredentialRejected: () => Promise<void> | void;
}) {
  function resolveScope(): WhoamiScope | undefined {
    const { connection, credential } = deps.getState();
    if (!connection || credential === undefined) {
      deps.adminScope.clear();
      return undefined;
    }
    return deps.adminScope.acquire(connection, credential);
  }

  function context(): WhoamiContext {
    const { view, connection, credential, accessVersion } = deps.getState();
    return {
      view,
      scope: resolveScope(),
      credential,
      connection,
      accessVersion,
      matchesScope: (conn, cred, scope) =>
        deps.adminScope.matches(conn, cred, scope as AdminScope),
    };
  }

  return {
    readWhoami(options?: RequestOptions) {
      return runFencedWhoami(
        context,
        async (scope, opts) => {
          const reply = await scope.request(whoamiCall, opts);
          return reply.body;
        },
        { options, onCredentialRejected: deps.onCredentialRejected },
      );
    },
  };
}
