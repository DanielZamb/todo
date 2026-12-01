import type { WebContents } from "electron";
import { type assetPolicy, isDevToolsUrl } from "./asset-policy.ts";

export type { assetPolicy } from "./asset-policy.ts";

export const DESKTOP_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' http://127.0.0.1:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

type Decision = {
  readonly kind: "allowed" | "blocked";
  readonly resource: string;
};

const installedSessions = new WeakSet<object>();

export function installBrowserPolicy(
  contents: WebContents,
  policy: ReturnType<typeof assetPolicy>,
  observe: (decision: Decision) => void,
) {
  const { session } = contents;
  function decide(resource: string, allowed: boolean, deny: () => void) {
    if (!allowed) deny();
    observe({ kind: allowed ? "allowed" : "blocked", resource });
  }

  if (!installedSessions.has(session)) {
    installedSessions.add(session);
    session.webRequest.onBeforeRequest((details, callback) => {
      const allowed = policy.allowRequest(details.url, details.resourceType);
      callback({ cancel: !allowed });
      observe({
        kind: allowed ? "allowed" : "blocked",
        resource: details.resourceType,
      });
    });
    session.webRequest.onHeadersReceived?.((details, callback) => {
      if (details.resourceType !== "mainFrame" || isDevToolsUrl(details.url)) {
        callback({});
        return;
      }
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [DESKTOP_CONTENT_SECURITY_POLICY],
        },
      });
    });
    session.on("will-download", (event) =>
      decide("download", false, () => event.preventDefault()),
    );
    session.setPermissionCheckHandler(() => false);
    session.setPermissionRequestHandler((_page, _permission, reply) =>
      reply(false),
    );
  }
  contents.on("will-frame-navigate", (event) => {
    decide("navigation", event.isMainFrame && policy.entryPage(event.url), () =>
      event.preventDefault(),
    );
  });
  contents.on("will-redirect", (event) => {
    decide("redirect", event.isMainFrame && policy.entryPage(event.url), () =>
      event.preventDefault(),
    );
  });
  contents.on("will-attach-webview", (event) =>
    decide("webview", false, () => event.preventDefault()),
  );
  contents.setWindowOpenHandler(() => {
    observe({ kind: "blocked", resource: "popup" });
    return { action: "deny" };
  });
}
