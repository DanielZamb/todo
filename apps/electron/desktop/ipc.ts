import type { WebContents } from "electron";
import {
  channels,
  type ProvisioningInitInput,
  type ProvisioningInitResult,
} from "./bridge.ts";
import { type assetPolicy, installBrowserPolicy } from "./browser-policy.ts";
import type { Credentials } from "./credentials.ts";
import type { desktopTransport } from "./endpoint.ts";
import {
  type NotificationController,
  validateClearGenerationInput,
  validateReminderNotificationInput,
  validateTestNotificationInput,
} from "./notifications.ts";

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

export function installBridge({
  contents,
  policy,
  transport,
  credentials,
  copyText,
  setCompact,
  notifications,
  observe,
}: {
  contents: WebContents;
  policy: ReturnType<typeof assetPolicy>;
  transport: ReturnType<typeof desktopTransport>;
  credentials: Credentials;
  copyText(value: string): void;
  setCompact(compact: boolean): void;
  notifications?: NotificationController;
  observe: Parameters<typeof installBrowserPolicy>[2];
}) {
  const pipe = transport.http;
  let frame = new AbortController();
  function closeFrame() {
    frame.abort();
    pipe.close();
    notifications?.clear();
  }

  let unsubOpened: (() => void) | undefined;
  let unsubStatus: (() => void) | undefined;

  contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    closeFrame();
    frame = new AbortController();
  });
  contents.once("destroyed", () => {
    closeFrame();
    unsubOpened?.();
    unsubStatus?.();
    notifications?.dispose();
  });
  contents.on("render-process-gone", closeFrame);

  function handle(channel: string, operation: (value: unknown) => unknown) {
    contents.ipc.handle(channel, async (event, value: unknown) => {
      if (
        !isTrustedAppFrame(contents, event, policy.entryPage) ||
        frame.signal.aborted
      )
        throw new Error("Todo bridge refused an untrusted frame.");
      try {
        return await operation(value);
      } catch {
        throw new Error("Todo bridge operation failed.");
      }
    });
  }

  handle(channels.endpoint, () => transport.discover(frame.signal));
  handle(channels.initialize, async (value) => {
    const validated = validateInitializeInput(value);
    if (!validated.ok) return validated;
    return transport.initialize(validated.input, frame.signal);
  });
  handle(channels.readCredential, () => credentials.read());
  handle(channels.storeCredential, (value) =>
    credentials.store(textInput(value, 16 * 1024, false)),
  );
  handle(channels.clearCredential, () => credentials.clear());
  handle(channels.copyText, (value) =>
    copyText(textInput(value, 1024 * 1024, true)),
  );
  handle(channels.setCompact, (value) => {
    if (typeof value !== "boolean")
      throw new Error("Todo bridge received an invalid window mode.");
    setCompact(value);
  });
  handle(channels.httpOpen, pipe.open);
  handle(channels.httpRead, pipe.read);
  handle(channels.httpCancel, pipe.cancel);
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

    const canSend = () =>
      !contents.isDestroyed() &&
      !frame.signal.aborted &&
      Boolean(contents.mainFrame) &&
      policy.entryPage(contents.mainFrame.url);

    unsubOpened = notifications.subscribeOpened((event) => {
      if (canSend()) contents.send(channels.notificationOpened, event);
    });
    unsubStatus = notifications.subscribeStatusChanged((status) => {
      if (canSend()) contents.send(channels.notificationStatusChanged, status);
    });
  }
  installBrowserPolicy(contents, policy, observe);
}
