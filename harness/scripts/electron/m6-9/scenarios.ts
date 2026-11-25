import { decodeScenario, type Scenario } from "../../../src/scenario.ts";
import { rewriteElectronBoundary } from "../rewrite-task-boundary.ts";

export type M69AreaId =
  | "attachments"
  | "batch-import"
  | "snapshots"
  | "profiles-discovery-transfer"
  | "auth-tokens-reset"
  | "notifications"
  | "diagnostics-profiler";

export type M69Wave2Area = {
  readonly id: M69AreaId;
  readonly scenarioId: string;
  readonly title: string;
  readonly ledgerRows: readonly string[];
};

export type M69ScenarioParams = {
  readonly passphrase?: string | undefined;
  readonly primaryTaskTitle?: string | undefined;
  readonly secondaryProfileName?: string | undefined;
  readonly attachmentFileName?: string | undefined;
  readonly attachmentMdName?: string | undefined;
  readonly attachmentUpperMdName?: string | undefined;
  readonly tokenName?: string | undefined;
};

export const M69_WAVE2_AREAS: readonly M69Wave2Area[] = [
  {
    id: "attachments",
    scenarioId: "m69-attachments",
    title:
      "Attachments upload, link, label, batch attach, and md.obsidian opener",
    ledgerRows: [
      "electron.attachments.batch",
      "electron.attachments.files",
      "electron.attachments.jira",
      "electron.attachments.label",
      "electron.attachments.link",
      "electron.attachments.navigation",
      "electron.attachments.paste-image",
      "electron.attachments.remove",
      "electron.native.attachment-open",
      "electron.native.clipboard-paste",
      "electron.native.file-chooser",
    ],
  },
  {
    id: "batch-import",
    scenarioId: "m69-batch-import",
    title:
      "Inline Batch Edit panel and Import Tasks dialog preview, apply, and reload",
    ledgerRows: [
      "electron.batch.edit",
      "electron.batch.edit-reload",
      "electron.import.apply",
      "electron.import.choose",
      "electron.import.close-missing",
      "electron.import.preview",
      "electron.import.refusal-recovery",
      "electron.import.report-keyboard",
    ],
  },
  {
    id: "profiles-discovery-transfer",
    scenarioId: "m69-profiles-discovery-transfer",
    title:
      "Profiles menu, Profiles and Projects load, discovery lookup, Delete/Purge, Move/Copy, and Revert",
    ledgerRows: [
      "electron.dependency.delete",
      "electron.discovery.copy-show",
      "electron.discovery.directory",
      "electron.discovery.lookup",
      "electron.discovery.not-found-recovery",
      "electron.discovery.retry-dismiss",
      "electron.editor.copy",
      "electron.editor.move",
      "electron.editor.revert",
      "electron.editor.transfer-result",
      "electron.list.row-actions",
      "electron.profiles.delete-disabled",
      "electron.profiles.delete-empty",
      "electron.profiles.delete-with-tasks",
      "electron.profiles.external-deletion",
      "electron.profiles.menu",
      "electron.profiles.switch",
    ],
  },
  {
    id: "snapshots",
    scenarioId: "m69-snapshots",
    title:
      "Settings Snapshots list, create, preview, restore, prune, and Finder reveal",
    ledgerRows: [
      "electron.snapshots.create",
      "electron.snapshots.list",
      "electron.snapshots.preview",
      "electron.snapshots.restore",
      "electron.native.snapshot-reveal",
    ],
  },
  {
    id: "auth-tokens-reset",
    scenarioId: "m69-auth-tokens-reset",
    title:
      "Owner sign in, Access Token issuance with masked Reveal switch, revoke, and passphrase reset",
    ledgerRows: [],
  },
  {
    id: "notifications",
    scenarioId: "m69-notifications",
    title:
      "Desktop reminder notification permission switch, test reminder, live alert, and click focus",
    ledgerRows: [
      "electron.native.notification-click",
      "electron.native.notification-failure",
      "electron.native.notification-restore",
      "electron.native.notification-show",
    ],
  },
  {
    id: "diagnostics-profiler",
    scenarioId: "m69-diagnostics-profiler",
    title:
      "Dedicated Diagnostics & Profiler BrowserWindow tabs, telemetry charts, and Recordings dry-run ingest",
    ledgerRows: [
      "electron.diagnostics.activity",
      "electron.diagnostics.auth",
      "electron.diagnostics.clients",
      "electron.diagnostics.errors",
      "electron.diagnostics.latency",
      "electron.diagnostics.live-pause",
      "electron.diagnostics.operations",
      "electron.diagnostics.profile",
      "electron.diagnostics.profiles",
      "electron.diagnostics.refresh-backoff",
      "electron.diagnostics.scheduler",
      "electron.diagnostics.sessions",
      "electron.diagnostics.storage",
      "electron.diagnostics.window",
      "electron.native.menu-diagnostics",
    ],
  },
];

type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

type StepSpec = {
  readonly id: string;
  readonly input: JsonValue;
  readonly expectValue: JsonValue;
};

const step = ({ id, input, expectValue }: StepSpec) => ({
  id,
  surface: "electron" as const,
  input,
  expect: [{ path: "", value: expectValue }],
});

const readStep = (
  id: string,
  role: string,
  name: string,
  value: JsonValue = null,
) =>
  step({
    id,
    input: { kind: "read", role, name },
    expectValue: { kind: "read", role, name, value },
  });

const clickStep = (id: string, role: string, name: string) =>
  step({
    id,
    input: { kind: "click", role, name },
    expectValue: { kind: "click", role, name },
  });

const fillStep = (id: string, role: string, name: string, text: string) =>
  step({
    id,
    input: { kind: "fill", role, name, text },
    expectValue: { kind: "fill", role, name },
  });

function defaults(params?: M69ScenarioParams) {
  return {
    passphrase: params?.passphrase ?? "m69-Electron-scratch-only-passphrase",
    primaryTaskTitle: params?.primaryTaskTitle ?? "M69 Wave 2 Anchor Task",
    secondaryProfileName: params?.secondaryProfileName ?? "Work Scratch",
    attachmentFileName: params?.attachmentFileName ?? "spec.pdf",
    attachmentMdName: params?.attachmentMdName ?? "plan.md",
    attachmentUpperMdName: params?.attachmentUpperMdName ?? "SUMMARY.MD",
    tokenName: params?.tokenName ?? "m69-automation-bot",
  };
}

const switchWindowStep = (id: string, target: "main" | "diagnostics") =>
  step({
    id,
    input: { kind: "switch-window", target },
    expectValue: { kind: "switch-window", target },
  });

const clickNthStep = (id: string, role: string, name: string, index: number) =>
  step({
    id,
    input: { kind: "click-nth", role, name, index },
    expectValue: { kind: "click-nth", role, name, index },
  });

const waitAbsentStep = (id: string, role: string, name: string) =>
  step({
    id,
    input: { kind: "wait-absent", role, name },
    expectValue: { kind: "wait-absent", role, name },
  });

function makeAttachmentsScenario(params?: M69ScenarioParams): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m69-attachments",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("sign-in-heading", "heading", "Sign in to Todo"),
      fillStep("enter-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-sign-in", "button", "Sign in"),
      clickStep("choose-default-profile", "button", "Default"),
      clickStep("select-task", "button", `Open ${cfg.primaryTaskTitle}`),
      readStep("editor-region", "region", "Edit task"),
      clickStep("add-link-open", "button", "Add link or file…"),
      fillStep(
        "add-link-url",
        "textbox",
        "URL",
        "https://example.com/notes.md",
      ),
      clickStep("add-link-submit", "button", "Attach"),
      readStep("add-link-attached", "tab", "Attachments 2"),
      step({
        id: "verify-md-open-obsidian",
        input: {
          kind: "assert-desktop-shell",
          action: "open-file",
          extension: ".md",
          name: cfg.attachmentMdName,
          obsidianInstalled: true,
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "open-file",
          target: "md.obsidian",
          ok: true,
        },
      }),
      step({
        id: "verify-upper-md-open-obsidian",
        input: {
          kind: "assert-desktop-shell",
          action: "open-file",
          extension: ".MD",
          name: cfg.attachmentUpperMdName,
          obsidianInstalled: true,
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "open-file",
          target: "md.obsidian",
          ok: true,
        },
      }),
      step({
        id: "verify-non-md-system-default",
        input: {
          kind: "assert-desktop-shell",
          action: "open-file",
          extension: ".pdf",
          name: cfg.attachmentFileName,
          obsidianInstalled: true,
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "open-file",
          target: "system-default",
          ok: true,
        },
      }),
      step({
        id: "verify-md-absent-fallback",
        input: {
          kind: "assert-desktop-shell",
          action: "open-file",
          extension: ".md",
          name: cfg.attachmentMdName,
          obsidianInstalled: false,
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "open-file",
          target: "system-default",
          ok: true,
        },
      }),
      step({
        id: "verify-md-link-opens-external",
        input: {
          kind: "assert-desktop-shell",
          action: "open-link",
          url: "https://example.com/notes.md",
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "open-link",
          target: "external-browser",
          ok: true,
        },
      }),
      step({
        id: "verify-md-reveal-finder",
        input: {
          kind: "assert-desktop-shell",
          action: "reveal-file",
          extension: ".md",
          name: cfg.attachmentMdName,
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "reveal-file",
          target: "finder",
          ok: true,
        },
      }),
      step({
        id: "verify-unsafe-refused-before-lookup",
        input: {
          kind: "assert-desktop-shell",
          action: "refuse-unsafe",
          extension: ".md",
          name: "outside.md",
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "refuse-unsafe",
          target: "none",
          ok: false,
        },
      }),
      clickStep("open-batch-attach", "button", "Batch attach…"),
      readStep("batch-attach-dialog", "dialog", "Batch attach"),
      fillStep(
        "batch-attach-target",
        "textbox",
        "URL",
        "https://example.com/batch.md",
      ),
      clickStep("batch-attach-add", "button", "Add to batch"),
      readStep("batch-attach-preview", "button", "Preview"),
      clickStep("batch-attach-close", "button", "Close Batch attach"),
      clickStep("attachments-back", "button", "Back to tasks"),
    ],
  });
}

function makeBatchImportScenario(): Scenario {
  return decodeScenario({
    id: "m69-batch-import",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("workspace-heading", "heading", "All tasks"),
      clickStep("open-more-actions", "button", "More actions"),
      clickStep("open-batch-edit", "menuitem", "Edit Tasks…"),
      clickStep("batch-select-all", "button", "Select all"),
      readStep("batch-panel-heading", "heading", "Edit Tasks"),
      clickStep("batch-choose-priority", "radio", "P1"),
      clickStep("batch-preview", "button", "Preview"),
      readStep(
        "batch-preview-ready",
        "checkbox",
        "M69 Wave 2 Anchor Task P2 E3 v3 Ready (v3)",
      ),
      clickStep("batch-apply", "button", "Apply"),
      clickStep("batch-done", "button", "Done"),
      clickStep("open-more-for-import", "button", "More actions"),
      clickStep("open-import-tasks", "menuitem", "Import…"),
      readStep("import-dialog", "dialog", "Import Tasks"),
      clickStep("import-open-paste", "button", "Paste or edit JSON"),
      fillStep(
        "import-json-input",
        "textbox",
        "Import JSON items",
        '[{"external_id":"m69-import-1","title":"M69 Imported Task","priority":"P2"}]',
      ),
      clickStep("import-preview", "button", "Preview"),
      readStep("import-preview-ready", "heading", "Preview import"),
      clickStep("import-apply", "button", "Import"),
      readStep("import-results-ready", "heading", "Import results"),
      clickStep("import-done", "button", "Done"),
      step({
        id: "capture-batch-import-layout",
        input: {
          kind: "capture-layout",
          area: "batch-import",
          viewport: "wide",
        },
        expectValue: {
          kind: "capture-layout",
          area: "batch-import",
          viewport: "wide",
        },
      }),
    ],
  });
}

function makeSnapshotsScenario(): Scenario {
  return decodeScenario({
    id: "m69-snapshots",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      clickStep("open-settings", "button", "Settings"),
      readStep("snapshots-heading", "heading", "Snapshots"),
      clickNthStep("snapshot-restore-preview", "button", "Restore…", 1),
      readStep(
        "snapshot-restore-dialog",
        "alertdialog",
        "Restore database from Snapshot?",
      ),
      readStep("snapshot-restore-impact", "table", "Restore task count impact"),
      clickStep("snapshot-restore-cancel", "button", "Cancel"),
      clickStep("snapshot-create", "button", "Create Snapshot"),
      readStep("snapshot-created-detail", "region", "Snapshot details"),
      clickNthStep("snapshot-refresh", "button", "Refresh", 1),
      clickStep("snapshot-prune-open", "button", "Prune…"),
      readStep("snapshot-prune-dialog", "dialog", "Prune Snapshots"),
      waitAbsentStep(
        "snapshot-prune-settled",
        "StaticText",
        "Checking retention policy…",
      ),
      clickStep("snapshot-prune-cancel", "button", "Cancel"),
      step({
        id: "snapshot-reveal-finder",
        input: {
          kind: "assert-desktop-shell",
          action: "reveal-snapshot",
        },
        expectValue: {
          kind: "assert-desktop-shell",
          action: "reveal-snapshot",
          target: "finder",
          ok: true,
        },
      }),
    ],
  });
}

function makeProfilesDiscoveryTransferScenario(
  params?: M69ScenarioParams,
): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m69-profiles-discovery-transfer",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      clickStep("open-profile-menu", "button", "Profile: Default"),
      clickStep("open-profiles-projects", "menuitem", "Profiles and Projects"),
      readStep("profiles-projects-dialog", "dialog", "Profiles and Projects"),
      clickStep(
        "close-profiles-projects",
        "button",
        "Close Profiles and Projects",
      ),
      clickStep("reopen-profile-menu", "button", "Profile: Default"),
      clickStep("open-discovery", "menuitem", "Find Task across Profiles…"),
      readStep("discovery-dialog", "dialog", "Find Task across Profiles"),
      fillStep("discovery-prefix", "textbox", "Task id prefix", "00000000"),
      clickStep("discovery-find", "button", "Find Task"),
      readStep(
        "discovery-settled",
        "StaticText",
        "No matching Tasks found across accessible Profiles.",
      ),
      clickStep("discovery-close", "button", "Close"),
      clickStep(
        "select-transfer-task",
        "button",
        `Open ${cfg.primaryTaskTitle}`,
      ),
      clickStep("task-actions-open", "button", "Task actions"),
      clickStep("open-move-dialog", "menuitem", "Move to Profile…"),
      readStep("transfer-dialog", "dialog", "Move Task to Profile"),
      readStep("transfer-preview-ready", "term", "Attachments"),
      clickStep("transfer-cancel", "button", "Cancel"),
      clickStep("task-actions-for-delete", "button", "Task actions"),
      clickStep("open-delete-dialog", "menuitem", "Delete task…"),
      readStep("delete-task-dialog", "alertdialog", "Delete task?"),
      readStep(
        "delete-preview-ready",
        "StaticText",
        "No Dependency edges are attached to this Task.",
      ),
      clickStep("delete-task-confirm", "button", "Delete task"),
      readStep("deleted-heading", "heading", "Task deleted"),
      clickStep("delete-done", "button", "Done"),
    ],
  });
}

function makeAuthTokensResetScenario(params?: M69ScenarioParams): Scenario {
  const cfg = defaults(params);
  return decodeScenario({
    id: "m69-auth-tokens-reset",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      clickStep("sign-out-menu", "button", "Profile: Default"),
      clickStep("sign-out-item", "menuitem", "Sign out"),
      readStep("sign-in-heading", "heading", "Sign in to Todo"),
      clickStep("open-reset-passphrase", "button", "Reset passphrase…"),
      readStep("reset-passphrase-dialog", "dialog", "Reset Owner passphrase"),
      clickStep("cancel-reset-passphrase", "button", "Cancel"),
      fillStep("enter-passphrase", "textbox", "Passphrase", cfg.passphrase),
      clickStep("submit-sign-in", "button", "Sign in"),
      clickStep("choose-default-profile", "button", "Default"),
      clickStep("open-settings", "button", "Settings"),
      readStep("tokens-heading", "heading", "Access Tokens"),
      clickStep("open-issue-token", "button", "Issue token…"),
      readStep("issue-token-dialog", "dialog", "Issue Access Token"),
      fillStep("token-name-input", "textbox", "Name", cfg.tokenName),
      clickStep("issue-token-submit", "button", "Issue token"),
      readStep("reveal-switch", "switch", "Reveal token"),
      step({
        id: "assert-token-masked-by-default",
        input: { kind: "assert-no-secret-leak", prefix: "tok_" },
        expectValue: {
          kind: "assert-no-secret-leak",
          prefix: "tok_",
          leaked: false,
        },
      }),
      clickStep("copy-token-secret", "button", "Copy secret"),
      clickStep("dismiss-token-reveal", "button", "Done"),
      clickStep("revoke-token-open", "button", "Revoke"),
      readStep("revoke-token-dialog", "alertdialog", "Revoke Access Token?"),
      clickStep("revoke-token-confirm", "button", "Revoke token"),
      readStep("revoke-token-settled", "button", "Revoked"),
    ],
  });
}

function makeNotificationsScenario(): Scenario {
  return decodeScenario({
    id: "m69-notifications",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("notifications-heading", "heading", "Notifications"),
      readStep(
        "notifications-switch",
        "switch",
        "Desktop reminder notifications",
      ),
      clickStep(
        "notifications-toggle",
        "switch",
        "Desktop reminder notifications",
      ),
      clickStep("notifications-test", "button", "Send test notification"),
      readStep("notifications-recent", "heading", "Recent reminders"),
      step({
        id: "capture-notifications-compact",
        input: {
          kind: "capture-layout",
          area: "notifications",
          viewport: "compact",
        },
        expectValue: {
          kind: "capture-layout",
          area: "notifications",
          viewport: "compact",
        },
      }),
    ],
  });
}

function makeDiagnosticsProfilerScenario(): Scenario {
  return decodeScenario({
    id: "m69-diagnostics-profiler",
    boundary: rewriteElectronBoundary,
    normalize: [],
    steps: [
      readStep("diagnostics-heading", "heading", "Diagnostics"),
      clickStep("open-diagnostics", "button", "Open Diagnostics"),
      switchWindowStep("switch-to-diagnostics", "diagnostics"),
      readStep("diagnostics-window", "main", "Diagnostics & Profiler"),
      readStep("diagnostics-tabs", "tablist", "Diagnostics sections"),
      readStep(
        "diagnostics-latency-chart",
        "region",
        "Rolling latency telemetry",
      ),
      clickStep("select-operations-tab", "tab", "Operations & Streams"),
      readStep(
        "diagnostics-load-chart",
        "region",
        "System operation load telemetry",
      ),
      clickStep("select-recordings-tab", "tab", "Recordings"),
      clickStep("refresh-recordings", "button", "Refresh runs"),
      readStep("dry-run-ingest", "button", "Validate (dry run)"),
      switchWindowStep("switch-back-main", "main"),
    ],
  });
}

export function buildM69Scenario(
  areaId: M69AreaId,
  params?: M69ScenarioParams,
): Scenario {
  switch (areaId) {
    case "attachments":
      return makeAttachmentsScenario(params);
    case "batch-import":
      return makeBatchImportScenario();
    case "snapshots":
      return makeSnapshotsScenario();
    case "profiles-discovery-transfer":
      return makeProfilesDiscoveryTransferScenario(params);
    case "auth-tokens-reset":
      return makeAuthTokensResetScenario(params);
    case "notifications":
      return makeNotificationsScenario();
    case "diagnostics-profiler":
      return makeDiagnosticsProfilerScenario();
  }
}

export function buildAllM69Scenarios(
  params?: M69ScenarioParams,
): ReadonlyMap<M69AreaId, Scenario> {
  const scenarios = new Map<M69AreaId, Scenario>();
  for (const area of M69_WAVE2_AREAS) {
    scenarios.set(area.id, buildM69Scenario(area.id, params));
  }
  return scenarios;
}
