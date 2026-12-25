import { isAbsolute } from "node:path";
import type {
  AttachmentOpenInput,
  AttachmentRevealInput,
  DesktopShellActionResult,
  ManagedServerBridgeResult,
  ManagedServerInstallInput,
  ProvisioningInitInput,
  ProvisioningInitResult,
  ProvisioningResetInput,
  ProvisioningResetResult,
  SnapshotRevealInput,
} from "./bridge.ts";
import {
  fileBrowser,
  MAX_DESKTOP_PATH_BYTES,
  MAX_EXTERNAL_URL_BYTES,
  SNAPSHOT_ID_PATTERN,
} from "./desktop-shell-paths.ts";
import { MAX_ACCOUNT_PASSWORD_BYTES } from "./macos-password.ts";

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
