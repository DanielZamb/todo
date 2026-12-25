import {
  ClientFailure,
  createClient,
  HttpRefusal,
  type RequestOptions,
  type SpanObserver,
  type SyncedProfileScope,
  type TodoHttpApi,
} from "@todo/client-core";
import type { QuickAddInput } from "@todo/contract";
import type { DesktopBridge, DesktopEndpoint } from "../../desktop/bridge.ts";
import { createDesktopHttpHost } from "../../desktop/http-host.ts";
import type { HistoryTask } from "./session-types.ts";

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
  const admin = createClient(options);
  return {
    endpoint,
    authority,
    data,
    admin,
    close() {
      admin.signOut();
      data.signOut();
      authority.signOut();
    },
    openBootstrapClient() {
      return createClient(options);
    },
  };
}

export type DesktopConnection = ReturnType<typeof connectDesktop>;

/** Signs in with the Owner passphrase and returns the credential of the new Session. */
export async function issueCredential(
  { authority }: DesktopConnection,
  passphrase: string,
  options: RequestOptions,
) {
  const issued = await authority
    .setScope({ credential: null, profile: null })
    .request((api) => api.signIn.signIn({ payload: { passphrase } }), options);
  return issued.credential;
}

export const profilesCall = (api: TodoHttpApi) =>
  api.reads.profiles({ query: {} });

export const profilesDirectoryCall = (api: TodoHttpApi) =>
  api.reads.profiles({ query: { include_projects: "true" } });

export function readHistory(
  scope: SyncedProfileScope,
  task: HistoryTask,
  options?: RequestOptions,
) {
  return scope.request(
    (api, profile) =>
      api.reads.historyWithActors({ params: { profile, task } }),
    options,
  );
}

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
  // Only a remote host gives a reason of its own, such as why it will not take the passphrase.
  if (
    error instanceof ClientFailure &&
    error.code === "server_required" &&
    error.message.startsWith("Signing in ")
  )
    return error.message;
  return "Could not complete the request. Check the Todo server and try again.";
}
