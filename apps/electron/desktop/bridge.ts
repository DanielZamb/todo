import type { ManagedServerReport, RouteReport } from "@todo/client-core";

export const channels = {
  endpoint: "todo:endpoint",
  initialize: "todo:provisioning:init",
  resetPassphrase: "todo:provisioning:reset-passphrase",
  readCredential: "todo:credential:read",
  storeCredential: "todo:credential:store",
  clearCredential: "todo:credential:clear",
  rejectCredential: "todo:credential:reject",
  copyText: "todo:clipboard:copy",
  setCompact: "todo:window:compact",
  httpOpen: "todo:http:open",
  httpRead: "todo:http:read",
  httpCancel: "todo:http:cancel",
  serverStatus: "todo:server:status",
  serverInstall: "todo:server:install",
  serverUpdate: "todo:server:update",
  serverRepair: "todo:server:repair",
  serverRestart: "todo:server:restart",
  serverUninstall: "todo:server:uninstall",
  notificationStatus: "todo:notification:status",
  notificationSetEnabled: "todo:notification:set-enabled",
  notificationShowReminder: "todo:notification:show-reminder",
  notificationShowTest: "todo:notification:show-test",
  notificationClear: "todo:notification:clear",
  notificationFocus: "todo:notification:focus",
  notificationOpened: "todo:notification:opened",
  notificationStatusChanged: "todo:notification:status-changed",
  openAttachment: "todo:desktop:open-attachment",
  revealAttachment: "todo:desktop:reveal-attachment",
  revealSnapshot: "todo:desktop:reveal-snapshot",
  diagnosticsOpen: "todo:diagnostics:open",
  diagnosticsAppearanceSet: "todo:diagnostics:appearance-set",
  diagnosticsAppearanceChanged: "todo:diagnostics:appearance-changed",
  diagnosticsAuthCleared: "todo:diagnostics:auth-cleared",
  stateGetInitialSnapshot: "todo:state:get-initial-snapshot",
  stateSaveSnapshot: "todo:state:save-snapshot",
  stateGetQuickAddDraft: "todo:state:get-quick-add-draft",
  stateSetQuickAddDraft: "todo:state:set-quick-add-draft",
  stateClearProfile: "todo:state:clear-profile",
  stateGetLastProfileId: "todo:state:get-last-profile-id",
  stateSetLastProfileId: "todo:state:set-last-profile-id",
  stateSetEditorDraft: "todo:state:set-editor-draft",
  stateClearEditorDraft: "todo:state:clear-editor-draft",
  stateGetDraftSummaries: "todo:state:get-draft-summaries",
  clipboardCopyTaskId: "todo:clipboard:copy-task-id",
  clipboardCopyMermaid: "todo:clipboard:copy-mermaid",
  clipboardReadImage: "todo:clipboard:read-image",
  fileChooserChooseFiles: "todo:file-chooser:choose-files",
  menuQuickAdd: "todo:menu:quick-add",
  menuToggleCompact: "todo:menu:toggle-compact",
  menuToggleAppearance: "todo:menu:toggle-appearance",
  settingsOpen: "todo:settings:open",
  settingsClose: "todo:settings:close",
  settingsAppearanceSet: "todo:settings:appearance-set",
  settingsAppearanceChanged: "todo:settings:appearance-changed",
  settingsAuthCleared: "todo:settings:auth-cleared",
  trayOpen: "todo:tray:open",
  trayClose: "todo:tray:close",
  trayToggle: "todo:tray:toggle",
  trayHandoffToMain: "todo:tray:handoff-to-main",
  trayOpenMainForSignIn: "todo:tray:open-main-for-sign-in",
  trayAppearanceSet: "todo:tray:appearance-set",
  trayAppearanceChanged: "todo:tray:appearance-changed",
  trayAuthCleared: "todo:tray:auth-cleared",
  trayMainSelectTask: "todo:tray:main-select-task",
  remoteStatus: "todo:remote:status",
  remoteChange: "todo:remote:change",
  remoteCheck: "todo:remote:check",
  remoteStatusChanged: "todo:remote:status-changed",
  remoteSelectionChanged: "todo:remote:selection-changed",
} as const;

export const maxRequestBytes = 29 * 1024 * 1024;
export const maxChunkBytes = 64 * 1024;
export const compactWidth = 393;
export const wideWindowWidth = 680;

export type HeaderPair = [name: string, value: string];

export type DesktopEndpoint = {
  /** The remote host behind the endpoint. Absent for the server on this computer. */
  readonly host?: string;
  readonly origin: string;
  readonly pin: string;
  readonly databaseIdentity?: string;
};

export type HttpExchange = {
  readonly id: string;
  readonly pin: string;
};

export type HttpRequest = HttpExchange & {
  readonly method: string;
  readonly path: string;
  readonly headers: HeaderPair[];
  readonly body: Uint8Array<ArrayBuffer> | null;
  readonly inline?: boolean;
};

export type HttpReply =
  | {
      /** Nothing was sent. The message says why, when a remote host is in use. */
      readonly kind: "refused";
      readonly message?: string;
    }
  | { readonly kind: "failed" }
  | {
      readonly kind: "response";
      readonly status: number;
      readonly statusText: string;
      readonly headers: HeaderPair[];
      readonly streaming: boolean;
      readonly body?: Uint8Array<ArrayBuffer>;
    };

export type ProvisioningInitInput = {
  readonly profile: string;
  readonly passphrase?: string;
};

export type ProvisioningInitErrorCode =
  | "invalid_profile"
  | "invalid_passphrase"
  | "invalid_request"
  | "auth_rejected"
  | "server_required"
  | "failed";

export type ProvisioningInitResult =
  | {
      readonly ok: true;
      readonly profileName: string;
      readonly ownerInitialized: boolean;
    }
  | {
      readonly ok: false;
      readonly code: ProvisioningInitErrorCode;
      readonly message: string;
    };

export type ManagedServerBridgeErrorCode =
  | "real_home_refused"
  | "managed_server_refused"
  | "managed_server_failed"
  | "invalid_args";

export type ManagedServerInstallInput = {
  readonly database: string;
  readonly port: number;
};

export type ManagedServerBridgeResult =
  | { readonly ok: true; readonly report: ManagedServerReport }
  | {
      readonly ok: false;
      readonly code: ManagedServerBridgeErrorCode;
      readonly message: string;
    };

export interface ManagedServerBridge {
  status(): Promise<ManagedServerBridgeResult>;
  install(input: ManagedServerInstallInput): Promise<ManagedServerBridgeResult>;
  update(): Promise<ManagedServerBridgeResult>;
  repair(): Promise<ManagedServerBridgeResult>;
  restart(): Promise<ManagedServerBridgeResult>;
  uninstall(): Promise<ManagedServerBridgeResult>;
}

export type ProvisioningResetInput = {
  readonly accountPassword: string;
  readonly newPassphrase: string;
};

export type ProvisioningResetErrorCode =
  | "invalid_request"
  | "invalid_passphrase"
  | "auth_failed"
  | "owner_missing"
  | "busy"
  | "server_required"
  | "write_outcome_unknown"
  | "failed";

export type ProvisioningResetResult =
  | {
      readonly ok: true;
      readonly sessionsRevoked: number;
    }
  | {
      readonly ok: false;
      readonly code: ProvisioningResetErrorCode;
      readonly message: string;
    };

export type NotificationPermissionState = "granted" | "denied" | "unsupported";

export type NotificationStatus = {
  readonly enabled: boolean;
  readonly supported: boolean;
  readonly permission: NotificationPermissionState;
  readonly failureGuidance?: string;
};

export type ReminderNotificationInput = {
  readonly seq: number;
  readonly generation: string;
  readonly profileId: string;
  readonly profileName: string;
  readonly taskId: string;
  readonly title: string;
  readonly dueAt: string;
};

export type NotificationShowResult =
  | { readonly kind: "shown"; readonly id: string }
  | { readonly kind: "duplicate" }
  | { readonly kind: "disabled" }
  | { readonly kind: "unsupported"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export type NotificationOpenEvent = {
  readonly id: string;
  readonly kind: "reminder" | "test";
  readonly profileId?: string;
  readonly taskId?: string;
  readonly seq?: number;
  readonly title: string;
};

export function formatReminderNotificationBody(
  profileName: string,
  profileId: string,
) {
  const label = profileName.trim() || profileId;
  return `Due now · ${label}`;
}

export interface DesktopNotificationsBridge {
  status(): Promise<NotificationStatus>;
  setEnabled(enabled: boolean): Promise<NotificationStatus>;
  showReminder(
    input: ReminderNotificationInput,
  ): Promise<NotificationShowResult>;
  showTest(input?: {
    readonly profileName?: string;
  }): Promise<NotificationShowResult>;
  clear(generation?: string): Promise<void>;
  focus(): Promise<void>;
  onOpened(listener: (event: NotificationOpenEvent) => void): () => void;
  onStatusChanged(listener: (status: NotificationStatus) => void): () => void;
}

export type DesktopShellActionErrorCode =
  | "invalid_path"
  | "invalid_url"
  | "outside_root"
  | "symlink_refused"
  | "executable_refused"
  | "not_found"
  | "unavailable"
  | "failed";

export type DesktopShellActionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: DesktopShellActionErrorCode;
      readonly message: string;
    };

export type AttachmentOpenInput =
  | { readonly kind: "link"; readonly url: string }
  | { readonly kind: "file" | "image"; readonly path: string };

export type AttachmentRevealInput = {
  readonly kind: "file" | "image";
  readonly path: string;
};

export type SnapshotRevealInput = {
  readonly id: string;
  readonly path?: string;
};

export interface DesktopShellBridge {
  openAttachment(input: AttachmentOpenInput): Promise<DesktopShellActionResult>;
  revealAttachment(
    input: AttachmentRevealInput,
  ): Promise<DesktopShellActionResult>;
  revealSnapshot(input: SnapshotRevealInput): Promise<DesktopShellActionResult>;
}

export type DesktopAppearance = "light" | "dark";

export interface DesktopDiagnosticsBridge {
  openWindow(): Promise<void>;
  setAppearance(appearance: DesktopAppearance): Promise<void>;
  onAppearanceChanged(
    listener: (appearance: DesktopAppearance) => void,
  ): () => void;
  notifyAuthCleared(): Promise<void>;
  onAuthCleared(listener: () => void): () => void;
}

export interface DesktopPersistedMaterializedView {
  readonly profile_id: string;
  readonly cursor: string;
  readonly through: { readonly generation: string; readonly seq: number };
  readonly view_clock: {
    readonly now: string;
    readonly day: string;
    readonly time_zone: string;
  };
  readonly tasks: readonly unknown[];
  readonly dependencies: readonly unknown[];
  readonly graph: readonly unknown[];
  readonly catalog: unknown;
  readonly series: readonly unknown[];
}

export interface DesktopPersistedCursorState {
  readonly cursor: string;
  readonly generation: string;
  readonly through: { readonly generation: string; readonly seq: number };
  readonly viewClock: {
    readonly now: string;
    readonly day: string;
    readonly time_zone: string;
  };
  readonly materializedView?: DesktopPersistedMaterializedView;
}

export interface DesktopEditorDraft {
  readonly taskId: string;
  readonly title: string;
  readonly updatedAt: string;
}

export interface DesktopProfileDraftSummary {
  readonly profileId: string;
  readonly hasQuickAddDraft: boolean;
  readonly quickAddPreview?: string;
  readonly editorDraftCount: number;
  readonly editorDrafts: readonly DesktopEditorDraft[];
}

export interface DesktopStateBridge {
  getInitialSnapshot(
    profileId: string,
  ): Promise<DesktopPersistedMaterializedView | null>;
  saveSnapshot(
    profileId: string,
    cursorState: DesktopPersistedCursorState,
  ): Promise<void>;
  getQuickAddDraft(profileId: string): Promise<string>;
  setQuickAddDraft(profileId: string, draft: string): Promise<void>;
  clearProfile(profileId: string): Promise<void>;
  getLastProfileId?(): Promise<string | null>;
  setLastProfileId?(profileId: string | null): Promise<void>;
  setEditorDraft?(profileId: string, draft: DesktopEditorDraft): Promise<void>;
  clearEditorDraft?(profileId: string, taskId: string): Promise<void>;
  getDraftSummaries?(): Promise<readonly DesktopProfileDraftSummary[]>;
}

export interface DesktopClipboardImage {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  readonly fileName: string;
}

export interface DesktopClipboardBridge {
  copyTaskId(taskId: string): Promise<void>;
  copyMermaid(mermaid: string): Promise<void>;
  readImage(): Promise<DesktopClipboardImage | null>;
}

export interface DesktopFileChooserBridge {
  chooseFiles(options?: {
    readonly title?: string;
    readonly buttonLabel?: string;
  }): Promise<readonly string[]>;
}

export interface DesktopMenuBridge {
  onQuickAdd(listener: () => void): () => void;
  onToggleCompact(listener: () => void): () => void;
  onToggleAppearance(listener: () => void): () => void;
}

export interface DesktopSettingsBridge {
  openWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  setAppearance(appearance: DesktopAppearance): Promise<void>;
  onAppearanceChanged(
    listener: (appearance: DesktopAppearance) => void,
  ): () => void;
  notifyAuthCleared(): Promise<void>;
  onAuthCleared(listener: () => void): () => void;
}

export interface DesktopTrayHandoffTarget {
  readonly taskId: string;
  readonly profileId?: string;
}

export interface DesktopTrayBridge {
  openWindow?(): Promise<void>;
  closeWindow(): Promise<void>;
  toggleWindow?(): Promise<void>;
  handoffToMain(taskId: string, profileId?: string): Promise<void>;
  openMainForSignIn(): Promise<void>;
  setAppearance?(appearance: DesktopAppearance): Promise<void>;
  onAppearanceChanged(
    listener: (appearance: DesktopAppearance) => void,
  ): () => void;
  notifyAuthCleared?(): Promise<void>;
  onAuthCleared(listener: () => void): () => void;
  onMainSelectTask?(
    listener: (target: DesktopTrayHandoffTarget) => void,
  ): () => void;
}

/** The hosts the app can talk to besides this computer, and how each route to them is doing. */
export type RemoteHostsStatus = {
  /** The remote host in use, or null for the server on this computer. */
  readonly selected: string | null;
  /** Why the stored list cannot be used. */
  readonly problem?: string;
  /** The list names the host to use and cannot be read, so the app is connected to none until somebody decides. */
  readonly stopped?: true;
  readonly remotes: readonly {
    readonly name: string;
    /** First is preferred. Only the host in use has its routes checked. */
    readonly routes: readonly RouteReport[];
  }[];
};

export type RemoteHostsChange =
  | {
      readonly kind: "add" | "routes";
      readonly name: string;
      readonly routes: readonly string[];
    }
  | { readonly kind: "remove"; readonly name: string }
  | { readonly kind: "select"; readonly name: string | null }
  /** Reads the stored list again, after somebody repaired it. */
  | { readonly kind: "reload" };

export type RemoteHostsResult =
  | { readonly ok: true; readonly status: RemoteHostsStatus }
  | { readonly ok: false; readonly message: string };

export interface DesktopRemoteBridge {
  status(): Promise<RemoteHostsStatus>;
  change(change: RemoteHostsChange): Promise<RemoteHostsResult>;
  /** Asks every route of the host in use now. */
  check(): Promise<RemoteHostsStatus>;
  onStatusChanged(listener: (status: RemoteHostsStatus) => void): () => void;
  /** The app talks to another host from now on, so the Session must start again. */
  onSelectionChanged(listener: () => void): () => void;
}

export interface DesktopBridge {
  endpoint(): Promise<DesktopEndpoint>;
  provisioning?: {
    initialize(input: ProvisioningInitInput): Promise<ProvisioningInitResult>;
    resetPassphrase?(
      input: ProvisioningResetInput,
    ): Promise<ProvisioningResetResult>;
  };
  managedServer?: ManagedServerBridge;
  desktop?: DesktopShellBridge;
  diagnostics?: DesktopDiagnosticsBridge;
  state?: DesktopStateBridge;
  clipboard?: DesktopClipboardBridge;
  fileChooser?: DesktopFileChooserBridge;
  menu?: DesktopMenuBridge;
  settings?: DesktopSettingsBridge;
  tray?: DesktopTrayBridge;
  credential: {
    read(): Promise<string | null>;
    store(value: string): Promise<void>;
    /** Signs this computer out: the credential, the saved Tasks and the drafts go. */
    clear(): Promise<void>;
    /** Forgets a credential that the host refused, and keeps the drafts. */
    reject?(): Promise<void>;
  };
  copyText(value: string): Promise<void>;
  setCompact(compact: boolean): Promise<void>;
  http: {
    open(request: HttpRequest): Promise<HttpReply>;
    read(exchange: HttpExchange): Promise<Uint8Array<ArrayBuffer> | null>;
    cancel(exchange: HttpExchange): Promise<void>;
  };
  notifications?: DesktopNotificationsBridge;
  remote?: DesktopRemoteBridge;
}

declare global {
  interface Window {
    todo: DesktopBridge;
  }
}
