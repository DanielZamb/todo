import type { WebContents } from "electron";
import {
  channels,
  type DesktopShellActionResult,
  type DesktopShellBridge,
  type ManagedServerBridge,
  type ManagedServerBridgeResult,
} from "./bridge.ts";
import { type assetPolicy, installBrowserPolicy } from "./browser-policy.ts";
import { validateClipboardCopyText } from "./clipboard-native.ts";
import type { Credentials } from "./credentials.ts";
import type { DiagnosticsWindowBridgeHost } from "./diagnostics-window.ts";
import type { DesktopTransport } from "./endpoint.ts";
import {
  validateAttachmentOpenInput,
  validateAttachmentRevealInput,
  validateInitializeInput,
  validateManagedServerInstallInput,
  validateResetPassphraseInput,
  validateSnapshotRevealInput,
} from "./ipc-inputs.ts";
import {
  installDiagnosticsAndNativeBridge,
  installHttpBridge,
  type NativeBridgeHost,
} from "./ipc-native.ts";
import {
  credentialWrites,
  hostWrites,
  installRemoteBridge,
} from "./ipc-remote.ts";
import {
  type NotificationController,
  validateClearGenerationInput,
  validateReminderNotificationInput,
  validateTestNotificationInput,
} from "./notifications.ts";
import type { DesktopHosts } from "./remote-hosts.ts";

export function isTrustedAppFrame(
  expected: { mainFrame: { url: string } },
  {
    sender,
    senderFrame,
  }: { sender: unknown; senderFrame: { url: string } | null },
  entryPage: (url: string) => boolean,
) {
  return (
    sender === expected &&
    senderFrame !== null &&
    senderFrame === expected.mainFrame &&
    entryPage(senderFrame.url)
  );
}

function textInput(value: unknown, limit: number, allowEmpty: boolean) {
  if (
    typeof value !== "string" ||
    (!allowEmpty && value.length === 0) ||
    Buffer.byteLength(value) > limit
  )
    throw new Error("Todo bridge received invalid text.");
  return value;
}

const unavailableServer: ManagedServerBridgeResult = {
  ok: false,
  code: "managed_server_failed",
  message: "Managed server controls are unavailable.",
};

const unavailableDesktopShell: DesktopShellActionResult = {
  ok: false,
  code: "unavailable",
  message: "Desktop file actions are unavailable.",
};

export function installBridge({
  contents,
  policy,
  transport,
  credentials,
  copyText,
  setCompact,
  notifications,
  observe,
  managedServer,
  desktopShell,
  diagnostics,
  native,
  hosts,
  ownsTransport = true,
}: {
  contents: WebContents;
  policy: ReturnType<typeof assetPolicy>;
  transport: DesktopTransport;
  credentials: Credentials;
  copyText(value: string): void;
  setCompact(compact: boolean): void;
  notifications?: NotificationController;
  observe: Parameters<typeof installBrowserPolicy>[2];
  managedServer?: ManagedServerBridge;
  desktopShell?: DesktopShellBridge;
  diagnostics?: DiagnosticsWindowBridgeHost | undefined;
  native?: NativeBridgeHost | undefined;
  hosts?: DesktopHosts | undefined;
  ownsTransport?: boolean | undefined;
}) {
  const pipe = transport.http;
  let cancelOwnedExchanges: (() => void) | undefined;
  let frame = new AbortController();
  function closeFrame() {
    frame.abort();
    cancelOwnedExchanges?.();
    if (ownsTransport) notifications?.clear();
  }
  function clearCredentialsAndNotify() {
    credentials.clear();
    native?.stateStore?.clearAll();
    notifyAuthCleared();
  }
  /** The host refused the credential. Nobody signed out, so what was written and not sent stays. */
  function rejectCredentialAndNotify() {
    credentials.clear();
    native?.stateStore?.clearSnapshots();
    notifyAuthCleared();
  }
  function notifyAuthCleared() {
    if (diagnostics) diagnostics.notifyAuthCleared(contents.id);
    else {
      native?.settingsWindow?.notifyAuthCleared(contents.id);
      native?.trayComposer?.notifyAuthCleared(contents.id);
    }
  }

  let unsubOpened: (() => void) | undefined;
  let unsubStatus: (() => void) | undefined;
  let disposeNative: (() => void) | undefined;
  let disposeHosts: (() => void) | undefined;
  /** The host whose endpoint this window has. After another choice it is out of date until the window asks again. */
  let connectedTo: string | null | undefined;
  /** The host whose credential this window read last. */
  let credentialOf: string | null | undefined;
  /** The key of the host, null for this computer, or undefined while the app waits to be told. */
  const hostInUse = () =>
    hosts?.stopped() ? undefined : (hosts?.key() ?? null);
  /** Whether what a window stores was meant for a host that is no longer in use. */
  function late(channel: string) {
    const credential = credentialWrites.has(channel);
    if (!credential && !hostWrites.has(channel)) return false;
    const now = hostInUse();
    const meant =
      credential && credentialOf !== undefined ? credentialOf : connectedTo;
    return now === undefined || (meant !== undefined && meant !== now);
  }

  contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    closeFrame();
    frame = new AbortController();
  });
  contents.once("destroyed", () => {
    closeFrame();
    if (ownsTransport) pipe.close();
    unsubOpened?.();
    unsubStatus?.();
    disposeNative?.();
    disposeHosts?.();
    if (ownsTransport) notifications?.dispose();
  });
  contents.on("render-process-gone", closeFrame);

  function handle(channel: string, operation: (value: unknown) => unknown) {
    contents.ipc.handle(channel, async (event, value: unknown) => {
      if (
        !isTrustedAppFrame(contents, event, policy.entryPage) ||
        frame.signal.aborted
      )
        throw new Error("Todo bridge refused an untrusted frame.");
      // The credential or a draft of one host must never be stored for another.
      if (late(channel)) return undefined;
      try {
        return await operation(value);
      } catch {
        throw new Error("Todo bridge operation failed.");
      }
    });
  }

  handle(channels.endpoint, async () => {
    const host = hostInUse();
    const endpoint = await transport.discover(frame.signal);
    if (host !== hostInUse()) throw new Error("Todo uses another host now.");
    connectedTo = host;
    return endpoint;
  });
  handle(channels.initialize, async (value) => {
    const validated = validateInitializeInput(value);
    if (!validated.ok) return validated;
    const host = hostInUse();
    const result = await transport.initialize(validated.input, frame.signal);
    // The window signs in next, and the new passphrase must not go to another host.
    if (result.ok && host !== hostInUse())
      return {
        ok: false,
        code: "failed",
        message:
          "The passphrase is set on this computer, but Todo uses another host now. Choose this computer in Settings to sign in.",
      };
    return result;
  });
  handle(channels.resetPassphrase, async (value) => {
    const validated = validateResetPassphraseInput(value);
    if (!validated.ok) return validated;
    const host = hostInUse();
    const result = await transport.resetPassphrase(
      validated.input,
      frame.signal,
    );
    // Another host chosen in the meantime keeps its credential and its drafts.
    if (result.ok && host === hostInUse()) {
      try {
        clearCredentialsAndNotify();
      } catch {}
    }
    return result;
  });
  handle(channels.readCredential, () => {
    credentialOf = hostInUse();
    return credentialOf === undefined ? null : credentials.read();
  });
  handle(channels.storeCredential, (value) =>
    credentials.store(textInput(value, 16 * 1024, false)),
  );
  handle(channels.clearCredential, clearCredentialsAndNotify);
  handle(channels.rejectCredential, rejectCredentialAndNotify);
  handle(channels.copyText, (value) =>
    copyText(validateClipboardCopyText(textInput(value, 1024 * 1024, true))),
  );
  handle(channels.setCompact, (value) => {
    if (typeof value !== "boolean")
      throw new Error("Todo bridge received an invalid window mode.");
    setCompact(value);
  });
  cancelOwnedExchanges = installHttpBridge({
    pipe,
    handle,
    // An endpoint is easy to ask for again, and the credential of the old host must not follow it to the new one. A
    // window that knows of the change reads the credential of the new host first.
    outdated: () => credentialOf !== undefined && credentialOf !== hostInUse(),
  });
  handle(channels.serverStatus, () =>
    managedServer ? managedServer.status() : unavailableServer,
  );
  handle(channels.serverInstall, (value) => {
    const validated = validateManagedServerInstallInput(value);
    if (!validated.ok) return validated;
    return managedServer
      ? managedServer.install(validated.input)
      : unavailableServer;
  });
  handle(channels.serverUpdate, () =>
    managedServer ? managedServer.update() : unavailableServer,
  );
  handle(channels.serverRepair, () =>
    managedServer ? managedServer.repair() : unavailableServer,
  );
  handle(channels.serverRestart, () =>
    managedServer ? managedServer.restart() : unavailableServer,
  );
  handle(channels.serverUninstall, () =>
    managedServer ? managedServer.uninstall() : unavailableServer,
  );
  const canSend = () =>
    !contents.isDestroyed() &&
    !frame.signal.aborted &&
    Boolean(contents.mainFrame) &&
    policy.entryPage(contents.mainFrame.url);

  if (notifications) {
    handle(channels.notificationStatus, () => notifications.getStatus());
    handle(channels.notificationSetEnabled, (value) => {
      if (typeof value !== "boolean")
        throw new Error("Todo notification toggle must be a boolean.");
      return notifications.setEnabled(value);
    });
    handle(channels.notificationShowReminder, (value) =>
      notifications.showReminder(validateReminderNotificationInput(value)),
    );
    handle(channels.notificationShowTest, (value) =>
      notifications.showTest(validateTestNotificationInput(value)),
    );
    handle(channels.notificationClear, (value) =>
      notifications.clear(validateClearGenerationInput(value)),
    );
    handle(channels.notificationFocus, () => notifications.focus());

    if (ownsTransport) {
      unsubOpened = notifications.subscribeOpened((event) => {
        if (canSend()) contents.send(channels.notificationOpened, event);
      });
    }
    unsubStatus = notifications.subscribeStatusChanged((status) => {
      if (canSend()) contents.send(channels.notificationStatusChanged, status);
    });
  }
  if (hosts)
    disposeHosts = installRemoteBridge({ contents, handle, canSend, hosts });
  disposeNative = installDiagnosticsAndNativeBridge({
    contents,
    handle,
    canSend,
    diagnostics,
    native,
    // A path here would name nothing, or another file, on the computer with the server.
    localFiles: () => hostInUse() === null,
  });
  handle(channels.openAttachment, (value) => {
    const validated = validateAttachmentOpenInput(value);
    if (!validated.ok) return validated;
    return desktopShell
      ? desktopShell.openAttachment(validated.input)
      : unavailableDesktopShell;
  });
  handle(channels.revealAttachment, (value) => {
    const validated = validateAttachmentRevealInput(value);
    if (!validated.ok) return validated;
    return desktopShell
      ? desktopShell.revealAttachment(validated.input)
      : unavailableDesktopShell;
  });
  handle(channels.revealSnapshot, (value) => {
    const validated = validateSnapshotRevealInput(value);
    if (!validated.ok) return validated;
    return desktopShell
      ? desktopShell.revealSnapshot(validated.input)
      : unavailableDesktopShell;
  });
  installBrowserPolicy(contents, policy, observe);
}
