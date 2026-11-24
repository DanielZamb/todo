import {
  ClientFailure,
  createClient,
  HttpRefusal,
  type IntentOutcome,
  type RequestOptions,
  type SpanObserver,
  type SyncedProfileScope,
  type TodoHttpApi,
} from "@todo/client-core";
import type { QuickAddInput } from "@todo/contract";
import type { DesktopBridge, DesktopEndpoint } from "../../desktop/bridge.ts";
import { createDesktopHttpHost } from "../../desktop/http-host.ts";

export function connectDesktop(
  bridge: DesktopBridge,
  endpoint: DesktopEndpoint,
  observe?: SpanObserver,
) {
  const options = {
    baseUrl: endpoint.origin,
    http: createDesktopHttpHost(bridge, endpoint, observe),
    ...(observe === undefined ? {} : { observe }),
  };
  const authority = createClient(options);
  const data = createClient(options);
  return {
    endpoint,
    authority,
    data,
    close() {
      data.signOut();
      authority.signOut();
    },
  };
}

export const profilesCall = (api: TodoHttpApi) =>
  api.reads.profiles({ query: {} });

export type HistoryTask = NonNullable<
  Extract<IntentOutcome, { kind: "unknown" }>["recovery"]["task"]
>;

export const readHistory = (
  scope: SyncedProfileScope,
  task: HistoryTask,
  options?: RequestOptions,
) =>
  scope.request(
    (api, profile) => api.reads.history({ params: { profile, task } }),
    options,
  );

export const readQuickAdd = (
  scope: SyncedProfileScope,
  payload: QuickAddInput,
  options?: RequestOptions,
) =>
  scope.request(
    (api, profile) => api.reads.quickAdd({ params: { profile }, payload }),
    options,
  );

export async function endDesktopSession(
  bridge: DesktopBridge,
  endpoint: DesktopEndpoint | undefined,
  credential: string,
  options: RequestOptions & { signal: AbortSignal },
  observe?: SpanObserver,
) {
  const verified = endpoint ?? (await bridge.endpoint());
  options.signal.throwIfAborted();
  const connection = connectDesktop(bridge, verified, observe);
  try {
    await connection.authority
      .setScope({ credential, profile: null })
      .request((api) => api.credentials.signOut(), options);
  } finally {
    connection.close();
  }
}

export function rejectedCredential(error: unknown) {
  return (
    (error instanceof HttpRefusal && error.status === 401) ||
    (error instanceof ClientFailure && error.code === "auth_required")
  );
}

export function sessionError(error: unknown) {
  if (rejectedCredential(error)) return "The credential was rejected.";
  if (error instanceof HttpRefusal && error.status === 429)
    return "Sign-in is temporarily locked. Try again later.";
  if (error instanceof ClientFailure && error.code === "incompatible_contract")
    return "The Todo server uses an incompatible contract.";
  return "Could not complete the request. Check the Todo server and try again.";
}
