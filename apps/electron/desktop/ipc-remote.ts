import type { WebContents } from "electron";
import {
  channels,
  type RemoteHostsChange,
  type RemoteHostsResult,
} from "./bridge.ts";
import type { DesktopHosts } from "./remote-hosts.ts";

export function validateRemoteHostsChange(
  value: unknown,
):
  | { readonly ok: true; readonly change: RemoteHostsChange }
  | Extract<RemoteHostsResult, { readonly ok: false }> {
  const refused = {
    ok: false,
    message: "Invalid remote host request.",
  } as const;
  if (typeof value !== "object" || value === null) return refused;
  const { kind, name, routes } = value as Record<string, unknown>;
  if (kind === "reload") return { ok: true, change: { kind } };
  if (kind === "select" && name === null)
    return { ok: true, change: { kind, name } };
  if (typeof name !== "string" || name.length > 200) return refused;
  if (kind === "select" || kind === "remove")
    return { ok: true, change: { kind, name } };
  if (
    (kind === "add" || kind === "routes") &&
    Array.isArray(routes) &&
    routes.length <= 32 &&
    routes.every((route) => typeof route === "string" && route.length <= 2048)
  )
    return { ok: true, change: { kind, name, routes } };
  return refused;
}

/** What a window stores for the host whose credential it read. It can sign out of a host that does not answer. */
export const credentialWrites: ReadonlySet<string> = new Set([
  channels.storeCredential,
  channels.clearCredential,
  channels.rejectCredential,
]);

/** What a window stores for the host it is connected to. */
export const hostWrites: ReadonlySet<string> = new Set([
  channels.stateSaveSnapshot,
  channels.stateSetQuickAddDraft,
  channels.stateClearProfile,
  channels.stateSetLastProfileId,
  channels.stateSetEditorDraft,
  channels.stateClearEditorDraft,
]);

/** Lets a window see and change the remote hosts, and tells it about both. */
export function installRemoteBridge({
  contents,
  handle,
  canSend,
  hosts,
}: {
  contents: Pick<WebContents, "send">;
  handle: (channel: string, operation: (value: unknown) => unknown) => void;
  canSend: () => boolean;
  hosts: DesktopHosts;
}): () => void {
  handle(channels.remoteStatus, () => hosts.status());
  handle(channels.remoteChange, (value) => {
    const validated = validateRemoteHostsChange(value);
    return validated.ok ? hosts.change(validated.change) : validated;
  });
  handle(channels.remoteCheck, () => hosts.check());
  const unsubscribe = [
    hosts.subscribe((status) => {
      if (canSend()) contents.send(channels.remoteStatusChanged, status);
    }),
    hosts.subscribeSelection(() => {
      if (canSend()) contents.send(channels.remoteSelectionChanged);
    }),
  ];
  return () => {
    for (const stop of unsubscribe) stop();
  };
}
