import type { WebContents } from "electron";
import { channels, type HttpExchange, type HttpReply } from "./bridge.ts";
import {
  type ClipboardImagePayload,
  validateMermaidCopy,
  validateTaskIdCopy,
} from "./clipboard-native.ts";
import {
  DESKTOP_STATE_VERSION,
  type DesktopStateStore,
  MAX_QUICK_ADD_DRAFT_BYTES,
  parseDesktopState,
  serializeProfileSnapshot,
} from "./desktop-state.ts";
import {
  validateEditorDraftInput,
  validateEditorDraftTaskId,
} from "./desktop-state-drafts.ts";
import {
  type DiagnosticsWindowBridgeHost,
  validateDesktopAppearance,
} from "./diagnostics-window.ts";
import type { desktopTransport } from "./endpoint.ts";
import type { SettingsWindowBridgeHost } from "./settings-window.ts";
import {
  type TrayComposerBridgeHost,
  validateTrayHandoffInput,
} from "./tray-composer.ts";

const FORBIDDEN_PROFILE_IDS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export interface NativeBridgeHost {
  readonly stateStore?: DesktopStateStore;
  readonly clipboard?: {
    copyTaskId(value: unknown): string;
    copyMermaid(value: unknown): string;
    copyText(value: unknown): string;
  };
  readonly readClipboardImage?: () =>
    | ClipboardImagePayload
    | null
    | Promise<ClipboardImagePayload | null>;
  readonly fileChooser?: {
    chooseFiles(options?: {
      readonly title?: string;
      readonly buttonLabel?: string;
    }): Promise<readonly string[]>;
  };
  readonly settingsWindow?: SettingsWindowBridgeHost;
  readonly trayComposer?: TrayComposerBridgeHost & {
    toggle?(): Promise<void>;
  };
}

/** Validates a Profile id sent across the native state IPC boundary. */
export function validateNativeProfileId(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > 200 ||
    value.includes("\0") ||
    FORBIDDEN_PROFILE_IDS.has(value)
  ) {
    throw new Error("Todo bridge received an invalid Profile id.");
  }
  return value;
}

/** Validates Quick Add draft text before persisting it in desktop state. */
export function validateQuickAddDraftInput(value: unknown): string {
  if (typeof value !== "string" || value.includes("\0")) {
    throw new Error("Todo bridge received an invalid Quick Add draft.");
  }
  if (Buffer.byteLength(value, "utf8") > MAX_QUICK_ADD_DRAFT_BYTES) {
    throw new Error("Todo Quick Add draft exceeded maximum size.");
  }
  return value;
}

/** Validates optional title/button labels for the native open-file dialog. */
export function validateFileChooserOptions(value: unknown): {
  readonly title?: string;
  readonly buttonLabel?: string;
} {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Todo file chooser options must be an object.");
  }
  const record = value as Record<string, unknown>;
  const title = validateOptionalLabel(record.title, 200, "title");
  const buttonLabel = validateOptionalLabel(
    record.buttonLabel,
    64,
    "buttonLabel",
  );
  return {
    ...(title === undefined ? {} : { title }),
    ...(buttonLabel === undefined ? {} : { buttonLabel }),
  };
}

function validateOptionalLabel(
  value: unknown,
  maxLen: number,
  field: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    value.length === 0 ||
    value.length > maxLen
  ) {
    throw new Error(`Todo file chooser received invalid ${field}.`);
  }
  return value;
}

/** Installs Diagnostics and Wave 7 native IPC handlers and subscriptions. */
export function installDiagnosticsAndNativeBridge({
  contents,
  handle,
  canSend,
  diagnostics,
  native,
  localFiles = () => true,
}: {
  contents: Pick<WebContents, "id" | "send">;
  handle: <T>(
    channel: string,
    fn: (...args: unknown[]) => T | Promise<T>,
  ) => void;
  canSend: () => boolean;
  diagnostics?: DiagnosticsWindowBridgeHost | undefined;
  native?: NativeBridgeHost | undefined;
  /** Whether the paths on this computer are also those of the server in use. */
  localFiles?: () => boolean;
}): () => void {
  const cleanups: Array<() => void> = [];

  if (diagnostics) {
    handle(channels.diagnosticsOpen, () => diagnostics.open());
    handle(channels.diagnosticsAppearanceSet, (value) =>
      diagnostics.setAppearance(validateDesktopAppearance(value), contents.id),
    );
    handle(channels.diagnosticsAuthCleared, () =>
      diagnostics.notifyAuthCleared(contents.id),
    );
    cleanups.push(
      diagnostics.subscribeAppearance((appearance, sourceId) => {
        if (sourceId !== contents.id && canSend()) {
          contents.send(channels.diagnosticsAppearanceChanged, appearance);
        }
      }),
      diagnostics.subscribeAuthCleared((sourceId) => {
        if (sourceId !== contents.id && canSend()) {
          contents.send(channels.diagnosticsAuthCleared);
        }
      }),
    );
  }

  if (native && "stateStore" in native) {
    // Each host has a store of its own, so the one in use is asked for at every call, and not before: it can be refused.
    const state = () => native.stateStore as DesktopStateStore;
    handle(channels.stateGetInitialSnapshot, (profileId) => {
      const validId = validateNativeProfileId(profileId);
      const snapshot = state().getInitialSnapshot(validId);
      return snapshot ? serializeProfileSnapshot(snapshot) : null;
    });
    handle(channels.stateSaveSnapshot, (value) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("Todo state snapshot payload must be an object.");
      }
      const record = value as Record<string, unknown>;
      const validId = validateNativeProfileId(record.profileId);
      const parsed = parseDesktopState({
        version: DESKTOP_STATE_VERSION,
        profiles: { [validId]: { cursorState: record.cursorState } },
      });
      const validCursor = parsed.profiles[validId]?.cursorState;
      if (!validCursor) {
        throw new Error("Todo state snapshot payload was invalid.");
      }
      state().setProfileCursorState(validId, validCursor);
    });
    handle(channels.stateGetQuickAddDraft, (profileId) =>
      state().getQuickAddDraft(validateNativeProfileId(profileId)),
    );
    handle(channels.stateSetQuickAddDraft, (value) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("Todo Quick Add draft payload must be an object.");
      }
      const record = value as Record<string, unknown>;
      state().setQuickAddDraft(
        validateNativeProfileId(record.profileId),
        validateQuickAddDraftInput(record.draft),
      );
    });
    handle(channels.stateClearProfile, (profileId) => {
      state().clearProfile(validateNativeProfileId(profileId));
    });
    handle(
      channels.stateGetLastProfileId,
      () => state().getLastProfileId() ?? null,
    );
    handle(channels.stateSetLastProfileId, (value) => {
      state().setLastProfileId(
        value === null ? null : validateNativeProfileId(value),
      );
    });
    handle(channels.stateSetEditorDraft, (value) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("Todo editor draft payload must be an object.");
      }
      const record = value as Record<string, unknown>;
      state().setEditorDraft(
        validateNativeProfileId(record.profileId),
        validateEditorDraftInput(record.draft),
      );
    });
    handle(channels.stateClearEditorDraft, (value) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("Todo editor draft clear payload must be an object.");
      }
      const record = value as Record<string, unknown>;
      state().clearEditorDraft(
        validateNativeProfileId(record.profileId),
        validateEditorDraftTaskId(record.taskId),
      );
    });
    handle(channels.stateGetDraftSummaries, () => state().getDraftSummaries());
  }

  const clipboardHandler = native?.clipboard;
  if (clipboardHandler) {
    handle(channels.clipboardCopyTaskId, (taskId) => {
      clipboardHandler.copyTaskId(validateTaskIdCopy(taskId));
    });
    handle(channels.clipboardCopyMermaid, (mermaid) => {
      clipboardHandler.copyMermaid(validateMermaidCopy(mermaid));
    });
  }

  const readImage = native?.readClipboardImage;
  if (readImage) {
    handle(channels.clipboardReadImage, () => readImage());
  }

  const fileChooser = native?.fileChooser;
  if (fileChooser) {
    handle(channels.fileChooserChooseFiles, (options) => {
      if (!localFiles())
        throw new Error("Todo attaches paths of the server's computer only.");
      return fileChooser.chooseFiles(validateFileChooserOptions(options));
    });
  }

  const settings = native?.settingsWindow;
  if (settings) {
    handle(channels.settingsOpen, () => settings.open());
    handle(channels.settingsClose, () => settings.close());
    handle(channels.settingsAppearanceSet, (value) =>
      settings.setAppearance(validateDesktopAppearance(value), contents.id),
    );
    handle(channels.settingsAuthCleared, () =>
      settings.notifyAuthCleared(contents.id),
    );
    cleanups.push(
      settings.subscribeAppearance((appearance, sourceId) => {
        if (sourceId !== contents.id && canSend()) {
          contents.send(channels.settingsAppearanceChanged, appearance);
        }
      }),
      settings.subscribeAuthCleared((sourceId) => {
        if (sourceId !== contents.id && canSend()) {
          contents.send(channels.settingsAuthCleared);
        }
      }),
    );
  }

  const tray = native?.trayComposer;
  if (tray) {
    handle(channels.trayOpen, () => tray.open());
    handle(channels.trayClose, () => tray.close());
    if (tray.toggle) {
      handle(channels.trayToggle, () => tray.toggle?.());
    }
    handle(channels.trayHandoffToMain, (value) => {
      const target = validateTrayHandoffInput(value);
      return tray.handoffToMain(target.taskId, target.profileId);
    });
    handle(channels.trayOpenMainForSignIn, () => tray.openMainForSignIn());
    handle(channels.trayAppearanceSet, (value) =>
      tray.setAppearance(validateDesktopAppearance(value), contents.id),
    );
    handle(channels.trayAuthCleared, () => tray.notifyAuthCleared(contents.id));
    cleanups.push(
      tray.subscribeAppearance((appearance, sourceId) => {
        if (sourceId !== contents.id && canSend()) {
          contents.send(channels.trayAppearanceChanged, appearance);
        }
      }),
      tray.subscribeAuthCleared((sourceId) => {
        if (sourceId !== contents.id && canSend()) {
          contents.send(channels.trayAuthCleared);
        }
      }),
    );
  }

  return () => {
    for (const cleanup of cleanups) cleanup();
    cleanups.length = 0;
  };
}

/** Installs owned HTTP/SSE exchange IPC handlers and returns a frame-close canceller. */
export function installHttpBridge({
  pipe,
  handle,
  outdated,
}: {
  pipe: ReturnType<typeof desktopTransport>["http"];
  handle: (channel: string, operation: (value: unknown) => unknown) => void;
  /** Whether the window still holds the credential of a host that is no longer in use. */
  outdated: () => boolean;
}): () => void {
  const ownedExchanges = new Map<string, HttpExchange>();
  handle(channels.httpOpen, async (value) => {
    if (outdated())
      return {
        kind: "refused",
        message:
          "Todo uses another host now, so this window sent nothing. Close the window and open it again.",
      } satisfies HttpReply;
    const exchange =
      typeof value === "object" &&
      value !== null &&
      "id" in value &&
      "pin" in value &&
      typeof value.id === "string" &&
      typeof value.pin === "string"
        ? { id: value.id, pin: value.pin }
        : undefined;
    if (exchange) ownedExchanges.set(exchange.id, exchange);
    try {
      const reply = await pipe.open(value);
      if (exchange && (reply.kind !== "response" || !reply.streaming)) {
        ownedExchanges.delete(exchange.id);
      }
      return reply;
    } catch (error) {
      if (exchange) ownedExchanges.delete(exchange.id);
      throw error;
    }
  });
  handle(channels.httpRead, async (value) => {
    const id =
      typeof value === "object" &&
      value !== null &&
      "id" in value &&
      typeof value.id === "string"
        ? value.id
        : undefined;
    try {
      const chunk = await pipe.read(value);
      if (id && chunk === null) ownedExchanges.delete(id);
      return chunk;
    } catch (error) {
      if (id) ownedExchanges.delete(id);
      throw error;
    }
  });
  handle(channels.httpCancel, (value) => {
    if (
      typeof value === "object" &&
      value !== null &&
      "id" in value &&
      typeof value.id === "string"
    ) {
      ownedExchanges.delete(value.id);
    }
    return pipe.cancel(value);
  });
  return () => {
    for (const exchange of ownedExchanges.values()) pipe.cancel(exchange);
    ownedExchanges.clear();
  };
}
