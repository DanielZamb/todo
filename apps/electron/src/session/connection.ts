import {
  ClientFailure,
  createClient,
  HttpRefusal,
  type RequestOptions,
  type SpanObserver,
  type TodoHttpApi,
} from "@todo/client-core";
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
  };
}

export type DesktopConnection = ReturnType<typeof connectDesktop>;

export const profilesCall = (api: TodoHttpApi) =>
  api.reads.profiles({ query: {} });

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
