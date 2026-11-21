import type { WebContents } from "electron";
import type { assetPolicy } from "./asset-policy.ts";

export type { assetPolicy } from "./asset-policy.ts";

type Decision = {
  readonly kind: "allowed" | "blocked";
  readonly resource: string;
};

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

  session.webRequest.onBeforeRequest((details, callback) => {
    const allowed = policy.allowRequest(details.url, details.resourceType);
    callback({ cancel: !allowed });
    observe({
      kind: allowed ? "allowed" : "blocked",
      resource: details.resourceType,
    });
  });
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
  session.on("will-download", (event) =>
    decide("download", false, () => event.preventDefault()),
  );
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_page, _permission, reply) =>
    reply(false),
  );
}
