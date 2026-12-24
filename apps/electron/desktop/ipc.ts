import { isAbsolute } from "node:path";
import type { WebContents } from "electron";
import {
  type AttachmentOpenInput,
  type AttachmentRevealInput,
  channels,
  type DesktopShellActionResult,
  type DesktopShellBridge,
  type ManagedServerBridge,
  type ManagedServerBridgeResult,
  type ManagedServerInstallInput,
  type ProvisioningInitInput,
  type ProvisioningInitResult,
  type ProvisioningResetInput,
  type ProvisioningResetResult,
  type SnapshotRevealInput,
} from "./bridge.ts";
import { type assetPolicy, installBrowserPolicy } from "./browser-policy.ts";
import { validateClipboardCopyText } from "./clipboard-native.ts";
import type { Credentials } from "./credentials.ts";
import {
  fileBrowser,
  MAX_DESKTOP_PATH_BYTES,
  MAX_EXTERNAL_URL_BYTES,
  SNAPSHOT_ID_PATTERN,
} from "./desktop-shell-paths.ts";
import type { DiagnosticsWindowBridgeHost } from "./diagnostics-window.ts";
import type { DesktopTransport } from "./endpoint.ts";
import {
  installDiagnosticsAndNativeBridge,
  installHttpBridge,
  type NativeBridgeHost,
} from "./ipc-native.ts";
import { hostWrites, installRemoteBridge } from "./ipc-remote.ts";
import { MAX_ACCOUNT_PASSWORD_BYTES } from "./macos-password.ts";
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

export function validateManagedServerInstallInput(
  value: unknown,
):
  | { readonly ok: true; readonly input: ManagedServerInstallInput }
  | Extract<ManagedServerBridgeResult, { readonly ok: false }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      code: "invalid_args",
      message: "Invalid managed server install request.",
    };
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.database !== "string" ||
    record.database.length === 0 ||
    record.database.includes("\0") ||
    Buffer.byteLength(record.database) > 4096 ||
    !isAbsolute(record.database)
  ) {
    return {
      ok: false,
      code: "invalid_args",
      message: "Choose an absolute database path.",
    };
  }
  if (
    typeof record.port !== "number" ||
    !Number.isInteger(record.port) ||
    record.port < 0 ||
    record.port > 65535 ||
    record.port === 4310 ||
    record.port === 14310
  ) {
    return {
      ok: false,
      code: "invalid_args",
      message: "Choose a port from 0 to 65535, other than 4310 and 14310.",
    };
  }
  return {
    ok: true,
    input: { database: record.database, port: record.port },
  };
}

const unavailableServer: ManagedServerBridgeResult = {
  ok: false,
  code: "managed_server_failed",
  message: "Managed server controls are unavailable.",
};

export function validateInitializeInput(
  value: unknown,
):
  | { readonly ok: true; readonly input: ProvisioningInitInput }
  | Extract<ProvisioningInitResult, { readonly ok: false }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      code: "invalid_request",
      message: "Invalid provisioning request.",
    };
  }
  const record = value as Record<string, unknown>;
  if (typeof record.profile !== "string") {
    return {
      ok: false,
      code: "invalid_profile",
      message: "Enter a Profile name.",
    };
  }
  const profile = record.profile.trim();
  if (profile.length === 0 || profile.length > 200) {
    return {
      ok: false,
      code: "invalid_profile",
      message:
        profile.length === 0
          ? "Enter a Profile name."
          : "Profile names must be at most 200 characters.",
    };
  }
  if (record.passphrase !== undefined) {
    if (typeof record.passphrase !== "string") {
      return {
        ok: false,
        code: "invalid_passphrase",
        message: "Owner passphrase must be text.",
      };
    }
    if (record.passphrase.length < 12 || record.passphrase.length > 1024) {
      return {
        ok: false,
        code: "invalid_passphrase",
        message: "Owner passphrase must be between 12 and 1,024 characters.",
      };
    }
    return {
      ok: true,
      input: { profile, passphrase: record.passphrase },
    };
  }
  return { ok: true, input: { profile } };
}

export function validateResetPassphraseInput(
  value: unknown,
):
  | { readonly ok: true; readonly input: ProvisioningResetInput }
  | Extract<ProvisioningResetResult, { readonly ok: false }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      code: "invalid_request",
      message: "Invalid passphrase reset request.",
    };
  }
  const record = value as Record<string, unknown>;
  if (typeof record.accountPassword !== "string") {
    return {
      ok: false,
      code: "invalid_request",
      message: "Enter your macOS login password.",
    };
  }
  if (
    record.accountPassword.length === 0 ||
    record.accountPassword.includes("\n") ||
    record.accountPassword.includes("\0") ||
    Buffer.byteLength(record.accountPassword, "utf8") >
      MAX_ACCOUNT_PASSWORD_BYTES
  ) {
    return {
      ok: false,
      code: "invalid_request",
      message: "Enter a valid macOS login password.",
    };
  }
  if (typeof record.newPassphrase !== "string") {
    return {
      ok: false,
      code: "invalid_passphrase",
      message: "Owner passphrase must be text.",
    };
  }
  if (
    record.newPassphrase.includes("\0") ||
    record.newPassphrase.length < 12 ||
    record.newPassphrase.length > 1024
  ) {
    return {
      ok: false,
      code: "invalid_passphrase",
      message: "Owner passphrase must be between 12 and 1,024 characters.",
    };
  }
  return {
    ok: true,
    input: {
      accountPassword: record.accountPassword,
      newPassphrase: record.newPassphrase,
    },
  };
}

const unavailableDesktopShell: DesktopShellActionResult = {
  ok: false,
  code: "unavailable",
  message: "Desktop file actions are unavailable.",
};

export function validateAttachmentOpenInput(
  value: unknown,
):
  | { readonly ok: true; readonly input: AttachmentOpenInput }
  | Extract<DesktopShellActionResult, { readonly ok: false }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      code: "invalid_path",
      message: "Invalid Attachment open request.",
    };
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "link") {
    if (
      typeof record.url !== "string" ||
      record.url.length === 0 ||
      record.url.includes("\0") ||
      Buffer.byteLength(record.url, "utf8") > MAX_EXTERNAL_URL_BYTES
    ) {
      return {
        ok: false,
        code: "invalid_url",
        message: "Enter a valid HTTP or HTTPS link.",
      };
    }
    return { ok: true, input: { kind: "link", url: record.url } };
  }
  if (record.kind !== "file" && record.kind !== "image") {
    return {
      ok: false,
      code: "invalid_path",
      message: "Invalid Attachment kind.",
    };
  }
  if (
    typeof record.path !== "string" ||
    record.path.length === 0 ||
    record.path.includes("\0") ||
    Buffer.byteLength(record.path, "utf8") > MAX_DESKTOP_PATH_BYTES
  ) {
    return {
      ok: false,
      code: "invalid_path",
      message: "Choose a valid Attachment file path.",
    };
  }
  return { ok: true, input: { kind: record.kind, path: record.path } };
}

export function validateAttachmentRevealInput(
  value: unknown,
):
  | { readonly ok: true; readonly input: AttachmentRevealInput }
  | Extract<DesktopShellActionResult, { readonly ok: false }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      code: "invalid_path",
      message: "Invalid Attachment reveal request.",
    };
  }
  const record = value as Record<string, unknown>;
  if (record.kind !== "file" && record.kind !== "image") {
    return {
      ok: false,
      code: "invalid_path",
      message: `Only local file Attachments can be revealed in ${fileBrowser}.`,
    };
  }
  if (
    typeof record.path !== "string" ||
    record.path.length === 0 ||
    record.path.includes("\0") ||
    Buffer.byteLength(record.path, "utf8") > MAX_DESKTOP_PATH_BYTES
  ) {
    return {
      ok: false,
      code: "invalid_path",
      message: "Choose a valid Attachment file path.",
    };
  }
  return { ok: true, input: { kind: record.kind, path: record.path } };
}

export function validateSnapshotRevealInput(
  value: unknown,
):
  | { readonly ok: true; readonly input: SnapshotRevealInput }
  | Extract<DesktopShellActionResult, { readonly ok: false }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      code: "invalid_path",
      message: "Invalid Snapshot reveal request.",
    };
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !SNAPSHOT_ID_PATTERN.test(record.id)) {
    return {
      ok: false,
      code: "invalid_path",
      message: "Snapshot id must be a UUID.",
    };
  }
  if (record.path !== undefined) {
    if (
      typeof record.path !== "string" ||
      record.path.length === 0 ||
      record.path.includes("\0") ||
      Buffer.byteLength(record.path, "utf8") > MAX_DESKTOP_PATH_BYTES
    ) {
      return {
        ok: false,
        code: "invalid_path",
        message: "Invalid Snapshot path.",
      };
    }
    return {
      ok: true,
      input: { id: record.id, path: record.path },
    };
  }
  return { ok: true, input: { id: record.id } };
}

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
  const hostInUse = () => hosts?.key() ?? null;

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
      if (
        hostWrites.has(channel) &&
        connectedTo !== undefined &&
        connectedTo !== hostInUse()
      )
        return undefined;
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
    return transport.initialize(validated.input, frame.signal);
  });
  handle(channels.resetPassphrase, async (value) => {
    const validated = validateResetPassphraseInput(value);
    if (!validated.ok) return validated;
    const result = await transport.resetPassphrase(
      validated.input,
      frame.signal,
    );
    if (result.ok) {
      try {
        clearCredentialsAndNotify();
      } catch {}
    }
    return result;
  });
  handle(channels.readCredential, () => credentials.read());
  handle(channels.storeCredential, (value) =>
    credentials.store(textInput(value, 16 * 1024, false)),
  );
  handle(channels.clearCredential, clearCredentialsAndNotify);
  handle(channels.copyText, (value) =>
    copyText(validateClipboardCopyText(textInput(value, 1024 * 1024, true))),
  );
  handle(channels.setCompact, (value) => {
    if (typeof value !== "boolean")
      throw new Error("Todo bridge received an invalid window mode.");
    setCompact(value);
  });
  cancelOwnedExchanges = installHttpBridge({ pipe, handle });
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
