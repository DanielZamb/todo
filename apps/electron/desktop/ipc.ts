import type { WebContents } from "electron";
import {
  channels,
  type ProvisioningInitInput,
  type ProvisioningInitResult,
  type ProvisioningResetInput,
  type ProvisioningResetResult,
} from "./bridge.ts";
import { type assetPolicy, installBrowserPolicy } from "./browser-policy.ts";
import type { Credentials } from "./credentials.ts";
import type { desktopTransport } from "./endpoint.ts";
import { MAX_ACCOUNT_PASSWORD_BYTES } from "./macos-password.ts";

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

export function installBridge({
  contents,
  policy,
  transport,
  credentials,
  copyText,
  setCompact,
  observe,
}: {
  contents: WebContents;
  policy: ReturnType<typeof assetPolicy>;
  transport: ReturnType<typeof desktopTransport>;
  credentials: Credentials;
  copyText(value: string): void;
  setCompact(compact: boolean): void;
  observe: Parameters<typeof installBrowserPolicy>[2];
}) {
  const pipe = transport.http;
  let frame = new AbortController();
  function closeFrame() {
    frame.abort();
    pipe.close();
  }

  contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    closeFrame();
    frame = new AbortController();
  });
  contents.once("destroyed", closeFrame);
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
  handle(channels.resetPassphrase, async (value) => {
    const validated = validateResetPassphraseInput(value);
    if (!validated.ok) return validated;
    const result = await transport.resetPassphrase(
      validated.input,
      frame.signal,
    );
    if (result.ok) {
      try {
        credentials.clear();
      } catch {}
    }
    return result;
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
  installBrowserPolicy(contents, policy, observe);
}
